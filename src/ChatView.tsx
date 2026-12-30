import { t, tr, percent as showPercent } from "./i18n";
import { use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { open } from "@tauri-apps/plugin-dialog";
import { useChat, type Chat } from "./chat";
import { AgentsContext, agentNames } from "./agents";
import { knownHelpers } from "./catalog";
import { helpers, latestTurn } from "./conversation";
import { LiveContext } from "./Live";
import { FolderContext } from "./FileName";
import { asksToGoBack, ownDraft, promptsOf, recallStep, withCleared } from "./promptHistory";
import { fitText, HANDS_OFF_MS, placeOf, roomFor, staysAtEnd, wantsUp } from "./following";
import { ArrowUpIcon, PaperclipIcon, StopIcon } from "./icons";
import { Messages } from "./Messages";
import { changeSettings, isSend, useSettings } from "./settings";
import { compactNumber, dayClock, EFFORT_LABELS } from "./model";
import { useCommands } from "./Commands";
import { PermissionCard } from "./PermissionCard";
import { splitPictures, useFileDrop, usePictures, withFiles, withPictures } from "./pictures";
import { PictureStrip } from "./PictureStrip";
import { Plan } from "./Plan";
import { Rewind } from "./Rewind";
import { Ring } from "./Ring";
import { GrownContext, RunsContext } from "./RunOutput";
import { ElsewhereContext, Working } from "./Working";

const PAGE = 150;
/** Two presses of Escape within this go back in the conversation. */
const TWICE_MS = 800;

export const MODES = [
  { value: "auto", label: tr("Otomatik") },
  { value: "acceptEdits", label: tr("Düzenlemeleri kabul et") },
  { value: "plan", label: tr("Önce plan yap") },
  { value: "default", label: tr("Her adımda sor") },
];

type Props = { chat: Chat; focused: boolean };
/** `arrangement` names the layout of the cards; a new one shows the latest messages. */
type ViewProps = Props & {
  arrangement?: string;
  /** Which card it is; one that is moved keeps what it shows. */
  slot?: number;
};

export function ChatView({ chat, focused, arrangement, slot }: ViewProps) {
  const state = useChat(chat);
  const { items } = state;
  const elsewhere = use(ElsewhereContext).includes(chat.id ?? "") && !chat.isOurs;
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const column = useRef<HTMLDivElement>(null);
  /** Where the view was at the last look, to tell which way the user scrolls. */
  const seen = useRef({ top: 0, rest: 0, height: 0 });
  /** The output of the command that was just started, until the user scrolls. */
  const held = useRef<HTMLElement | null>(null);
  /** Runs while the user may be scrolling up; the view is not moved until it ends. */
  const handsOff = useRef<number | undefined>(undefined);
  /** While a button is down, which may be on the scroll bar. */
  const pressed = useRef(false);
  const [shown, setShown] = useState(PAGE);
  const working = (state.busy || elsewhere) && state.permissions.length === 0;
  const named = JSON.stringify(agentNames(items));
  // The same object as long as the names are the same, so that rows need not be drawn again.
  const agents = useMemo(() => JSON.parse(named) as Record<string, string>, [named]);
  const live = useMemo(
    () => (state.busy || elsewhere ? { session: chat.id, tasks: state.tasks } : null),
    [state.busy, elsewhere, chat.id, state.tasks],
  );
  const first = Math.max(0, items.length - shown);

  const look = useCallback((element: HTMLElement) => {
    const now = placeOf(element);
    if (now.top !== seen.current.top) held.current = null;
    const byUser = pressed.current || handsOff.current !== undefined;
    following.current = staysAtEnd(following.current, seen.current, now, byUser);
    seen.current = now;
    // The browser would move the view with what changes above, against the end that is followed.
    element.style.overflowAnchor = following.current ? "none" : "";
  }, []);
  const toEnd = useCallback((element: HTMLElement) => {
    following.current = true;
    element.style.overflowAnchor = "none";
    element.scrollTop = element.scrollHeight;
    seen.current = placeOf(element);
  }, []);
  const follow = useCallback(
    (element: HTMLElement) => {
      // The user may have scrolled without the event being here yet.
      look(element);
      if (!following.current || handsOff.current !== undefined) return;
      toEnd(element);
    },
    [look, toEnd],
  );

  const letGo = () => {
    window.clearTimeout(handsOff.current);
    handsOff.current = window.setTimeout(() => {
      // What moved until now was the user's.
      if (scroller.current) look(scroller.current);
      handsOff.current = undefined;
      // Goes on when nothing moved, such as when a box inside took the wheel.
      if (scroller.current) follow(scroller.current);
    }, HANDS_OFF_MS);
  };
  useEffect(() => () => window.clearTimeout(handsOff.current), []);
  useEffect(() => {
    const release = () => {
      if (pressed.current && scroller.current) look(scroller.current);
      pressed.current = false;
    };
    const types = ["pointerup", "pointercancel"];
    for (const type of types) window.addEventListener(type, release);
    return () => {
      for (const type of types) window.removeEventListener(type, release);
    };
  }, [look]);

  /**
   * Moves no further than it takes to see the output, so that the button that
   * was clicked stays under the pointer while there is room.
   */
  const keepInView = useCallback(
    (output: HTMLElement, isNew: boolean) => {
      const element = scroller.current;
      if (!element) return;
      look(element);
      if (isNew) held.current = output;
      if (!isNew && handsOff.current !== undefined) return;
      if (!following.current && held.current !== output) return;
      const view = element.getBoundingClientRect();
      const { top, bottom } = output.getBoundingClientRect();
      // The composer lies over the padding at the end.
      const end = view.bottom - parseFloat(getComputedStyle(element).paddingBottom);
      element.scrollTop += roomFor({ top: top - view.top, bottom: bottom - view.top }, end - view.top);
      seen.current = placeOf(element);
    },
    [look],
  );

  // A card that is put elsewhere on the page starts at its top. Before the others look at it.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = seen.current.top;
  }, [slot]);

  // Stays at the end while new text arrives, unless the user scrolled up.
  useLayoutEffect(() => {
    if (scroller.current) follow(scroller.current);
  }, [follow, items, state.draft, state.permissions, state.busy, elsewhere]);

  useEffect(() => {
    const element = scroller.current;
    if (!element || !column.current) return;
    // A resized card changes line breaks and with them the height.
    const resized = new ResizeObserver(() => follow(element));
    resized.observe(element);
    // Something that folds moves the view, but opening it must not jump to the end.
    const folded = new ResizeObserver(() => look(element));
    folded.observe(column.current);
    return () => {
      resized.disconnect();
      folded.disconnect();
    };
  }, [follow, look]);

  useLayoutEffect(() => {
    if (scroller.current) toEnd(scroller.current);
  }, [arrangement, toEnd]);

  return (
    <div className="chat">
      <div
        className="messages"
        tabIndex={0}
        aria-label={t("Sohbet")}
        ref={scroller}
        onScroll={({ currentTarget }) => look(currentTarget)}
        onPointerDown={({ button, ctrlKey }) => (pressed.current = button === 0 && !ctrlKey)}
        onWheel={(event) => wantsUp(event) && letGo()}
        onKeyDown={(event) => wantsUp(event) && letGo()}
      >
        <div className="messages-column" ref={column}>
          {first > 0 && (
            <button className="link" onClick={() => setShown(shown + PAGE)}>
              {t("Önceki mesajları göster")}
            </button>
          )}
          {state.loading && <p className="note info">{t("Sohbet yükleniyor…")}</p>}
          <FolderContext value={chat.folder}>
          <RunsContext value={chat.runs}>
          <GrownContext value={keepInView}>
          <AgentsContext value={agents}>
          <LiveContext value={live}>
          <Messages
            items={items}
            from={first}
            to={items.length}
            openFrom={latestTurn(state)}
          />
          {state.permissions.map((permission) => (
            <PermissionCard
              key={permission.requestId}
              permission={permission}
              onAnswer={(response) => chat.answer(permission, response)}
            />
          ))}
          </LiveContext>
          </AgentsContext>
          </GrownContext>
          </RunsContext>
          </FolderContext>
          {state.waitsElsewhere && (
            <div className="permission">
              <strong>{t("Bu sohbet şu an başka bir yerde çalışıyor")}</strong>
              <small>{t("Mesajın oradaki yanıt bitince gönderilecek.")}</small>
              <div className="permission-actions">
                <button onClick={() => chat.sendNow()}>{t("Şimdi gönder")}</button>
                <button onClick={() => chat.cancelWaiting()}>{t("Vazgeç")}</button>
              </div>
            </div>
          )}
          {state.limit && !working && <LimitCard chat={chat} until={state.limit.until} />}
          {state.needsAccountSwitch && (
            <div className="permission">
              <strong>{t("Bu sohbet başka bir hesapta başladı")}</strong>
              <small>{t("Sürdürürsen sohbetin geçmişi şu anki hesapla gönderilir.")}</small>
              <div className="permission-actions">
                <button className="primary" onClick={() => void chat.continueWithThisAccount()}>
                  {t("Bu hesapla sürdür")}
                </button>
              </div>
            </div>
          )}
          {working && <Working state={state} />}
        </div>
      </div>
      <ChatComposer
        chat={chat}
        focused={focused}
        onSend={(text) => {
          // From here on, only what the user scrolls next counts.
          window.clearTimeout(handsOff.current);
          handsOff.current = undefined;
          pressed.current = false;
          if (scroller.current) toEnd(scroller.current);
          chat.send(text);
        }}
      />
    </div>
  );
}

/** Below a turn that a limit ended. */
function LimitCard({ chat, until }: { chat: Chat; until: number | null }) {
  const { goOn } = useSettings();
  return (
    <div className="permission">
      <strong>{t("Limit doldu")}</strong>
      <small>
        {until ? t("Limit {0} sıfırlanır.", dayClock(until)) : t("Sıfırlanma zamanı bildirilmedi.")}
      </small>
      <label className="check">
        <input
          type="checkbox"
          checked={goOn}
          onChange={({ target }) => changeSettings({ goOn: target.checked })}
        />
        {t("Limit açılınca ya da hesap değişince kendiliğinden devam et")}
      </label>
      <div className="permission-actions">
        <button onClick={chat.goOn}>{t("Şimdi devam et")}</button>
      </div>
    </div>
  );
}

/** How full the conversation is, up to the point where it is summarised. */
function ContextMeter({ tokens, compactAt }: { tokens: number | null; compactAt: number | null }) {
  if (tokens === null) return null;
  if (compactAt === null) {
    return (
      <span className="context" title={t("Bağlam: {0} token", tokens)}>
        {compactNumber(tokens)}
      </span>
    );
  }
  const percent = Math.min(100, Math.round((tokens / compactAt) * 100));
  const detail = t("{0} / {1} token", tokens, compactAt);
  return (
    <span
      className="context"
      title={t("Bağlam: {0}. Dolunca sohbet kendiliğinden özetlenir.", detail)}
      role="meter"
      aria-label={t("Bağlam doluluğu")}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <Ring percent={percent} high={percent >= 80} />{showPercent(percent)}
    </span>
  );
}

function ChatComposer({ chat, focused, onSend }: Props & { onSend: (text: string) => void }) {
  const state = useChat(chat);
  const input = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState(chat.draft);
  const pictures = usePictures(chat.pictureDraft);
  const [rewinding, setRewinding] = useState(false);
  const escapedAt = useRef(0);

  useEffect(() => {
    if (focused) input.current?.focus({ preventScroll: true });
  }, [focused]);

  useLayoutEffect(() => {
    if (input.current) fitText(input.current, 180);
  }, [text]);

  // The conversation ends above the composer, however tall it grows.
  useEffect(() => {
    const element = form.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      element.parentElement?.style.setProperty("--composer", `${element.offsetHeight}px`),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const change = (next: string) => {
    setText(next);
    chat.draft = next;
    void chat.prepare();
  };
  const model = state.models.find(({ id, value }) => id === state.model || value === state.model);
  const efforts = (model ?? state.models[0])?.efforts ?? [];
  const offers = useMemo(() => {
    const own = helpers(state.facts);
    const back = { name: "rewind", aliases: ["undo"], description: t("Sohbette geri dön"), hint: "" };
    return [back, ...state.commands.filter(({ name }) => name !== back.name), ...(own.length > 0 ? own : knownHelpers())];
  }, [state.commands, state.facts]);
  const commands = useCommands(text, offers, change);
  const ready = !pictures.reading && (text.trim() !== "" || pictures.paths.length > 0);
  const send = () => {
    const message = text.trim();
    if (!ready) return;
    change("");
    if (asksToGoBack(message) && pictures.paths.length === 0) {
      setRewinding(true);
      return;
    }
    chat.cleared = null;
    onSend(withPictures(message, pictures.take()));
  };
  const asked = () => withCleared(promptsOf(chat.getSnapshot().items), chat.cleared);
  /** Empties the composer; the arrow up brings the text back. */
  const clear = () => {
    chat.cleared = ownDraft(asked(), chat.recall, text) || text;
    chat.recall = null;
    change("");
  };
  /** Whether the key was for going through earlier messages. */
  const goBack = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
    const field = event.currentTarget;
    const step = recallStep(asked(), chat.recall, text, event.key, field);
    if (!step) return false;
    event.preventDefault();
    chat.recall = step.recall;
    // Before the caret is put at its end.
    flushSync(() => change(step.text));
    field.setSelectionRange(step.text.length, step.text.length);
    return true;
  };
  /** Puts a message that waits back into the composer, before what is written there. */
  const editQueued = async (key: string) => {
    // Without the message the prompts are others, so the draft is looked up in those of before.
    const prompts = asked();
    const message = await chat.takeBack(key);
    if (message !== null) putBack(message, prompts);
  };
  const putBack = (message: string, prompts: string[]) => {
    const { text: taken, paths } = splitPictures(message);
    chat.pictureDraft.put(paths);
    const draft = ownDraft(prompts, chat.recall, chat.draft);
    chat.recall = null;
    flushSync(() => change([taken, draft].filter((part) => part.trim()).join("\n")));
    input.current?.focus();
    input.current?.setSelectionRange(taken.length, taken.length);
  };
  /** Whether the key was for the last message in line; an empty composer takes it back. */
  const takeLast = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const last = state.queued.at(-1);
    if (event.key !== "ArrowUp" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
    if (!last || text !== "") return false;
    event.preventDefault();
    // A key that is held down would take back the others as well.
    if (!event.repeat) void editQueued(last.key);
    return true;
  };
  /** After what is written by now, which may be more than when they were chosen. */
  const addFiles = (paths: string[]) => change(withFiles(chat.draft, paths));
  const over = useFileDrop(form, chat.pictureDraft, addFiles);
  const attach = async () => {
    const paths = await open({ multiple: true });
    if (!paths) return;
    chat.pictureDraft.choose(paths);
    input.current?.focus();
  };

  return (
    <form
      ref={form}
      className={`chat-composer glass${state.busy || text || pictures.paths.length > 0 ? "" : " idle"}${over ? " target" : ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Plan items={state.items} busy={state.busy} />
      {state.queued.length > 0 && (
        <ul className="queued" aria-label={t("Sıradaki mesajlar")}>
          {state.queued.map(({ key, text: message }) => {
            const said = splitPictures(message).text || t("Görsel");
            return (
              <li key={key}>
                <button type="button" className="ellipsis" title={`${t("Düzenle")} (↑)\n${said}`} onClick={() => void editQueued(key)}>
                  {t("Sırada: {0}", said)}
                </button>
                <button
                  type="button"
                  className="remove"
                  title={t("Sıradan çıkar")}
                  aria-label={`${t("Sıradan çıkar")}: ${said}`}
                  onClick={() => void chat.takeBack(key)}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {commands.list}
      {commands.badge}
      {rewinding && (
        <Rewind
          chat={chat}
          onClose={() => setRewinding(false)}
          onRewound={(message) => putBack(message, asked())}
        />
      )}
      <PictureStrip from={pictures} />
      <textarea
        ref={input}
        rows={1}
        value={text}
        placeholder={state.busy ? t("Sıraya bir mesaj ekle") : t("Mesaj yaz, komutlar için /")}
        aria-label={t("Mesaj")}
        onChange={({ target }) => change(target.value)}
        onPaste={pictures.onPaste}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          // A command that is shown again must not open the list, which takes the arrows too.
          if (chat.recall && goBack(event)) return;
          if (commands.onKeyDown(event)) return;
          if (takeLast(event)) return;
          if (goBack(event)) return;
          if (isSend(event)) {
            event.preventDefault();
            send();
          } else if (event.key === "Escape" && state.busy) {
            chat.interrupt();
          } else if (event.key === "Escape" && !event.repeat && (text !== "" || pictures.paths.length === 0)) {
            const twice = event.timeStamp - escapedAt.current < TWICE_MS;
            escapedAt.current = twice ? 0 : event.timeStamp;
            if (twice) {
              event.preventDefault();
              if (text === "") setRewinding(true);
              else clear();
            }
          }
        }}
      />
      <div className="composer-bar">
        <button
          type="button"
          className="round"
          title={t("Dosya ekle")}
          aria-label={t("Dosya ekle")}
          onClick={() => void attach()}
        >
          <PaperclipIcon />
        </button>
        <div className="choices">
          <select
            aria-label={t("İzin modu")}
            title={t("İzin modu")}
            value={state.permissionMode ?? ""}
            onChange={({ target }) => chat.setPermissionMode(target.value)}
          >
            {!MODES.some(({ value }) => value === state.permissionMode) && (
              <option value={state.permissionMode ?? ""}>{state.permissionMode}</option>
            )}
            {MODES.map(({ value, label }) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Model")}
            title={t("Model")}
            value={model?.value ?? ""}
            onChange={({ target }) => chat.setModel(target.value)}
          >
            {!model && <option value="">{state.model ?? t("Model")}</option>}
            {state.models.map(({ value, name }) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
          {efforts.length > 0 && (
            <select
              aria-label={t("Effort")}
              title={t("Effort: yanıt için harcanan düşünme")}
              value={state.effort ?? ""}
              onChange={({ target }) => chat.setEffort(target.value)}
            >
              {!state.effort && <option value="">{t("Effort")}</option>}
              {efforts.map((level) => (
                <option key={level} value={level}>
                  {t(EFFORT_LABELS[level] ?? level)}
                </option>
              ))}
            </select>
          )}
        </div>
        <span className="grow" />
        <button
          type="button"
          className="context-button"
          aria-label={t("Oturum ayrıntıları")}
          onClick={chat.showDetails}
        >
          <ContextMeter tokens={state.contextTokens} compactAt={state.compactAt} />
        </button>
        {state.busy && (
          <button
            type="button"
            className="round"
            title={t("Durdur (Esc)")}
            aria-label={t("Durdur")}
            onClick={() => chat.interrupt()}
          >
            <StopIcon />
          </button>
        )}
        {(!state.busy || ready) && (
          <button
            className="round primary"
            aria-label={t("Gönder")}
            title={t("Gönder")}
            disabled={!ready}
          >
            <ArrowUpIcon />
          </button>
        )}
      </div>
    </form>
  );
}

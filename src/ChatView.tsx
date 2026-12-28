import { t, tr, percent as showPercent } from "./i18n";
import { use, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useChat, type Chat } from "./chat";
import { AgentsContext, agentNames } from "./agents";
import { knownHelpers } from "./catalog";
import { helpers, latestTurn } from "./conversation";
import { LiveContext } from "./Live";
import { FolderContext } from "./FileName";
import { ArrowUpIcon, PaperclipIcon, StopIcon } from "./icons";
import { ShellContext } from "./Markdown";
import { Messages } from "./Messages";
import { changeSettings, isSend, useSettings } from "./settings";
import { compactNumber, dayClock, EFFORT_LABELS } from "./model";
import { useCommands } from "./Commands";
import { PermissionCard } from "./PermissionCard";
import { mention, usePictures, withPictures } from "./pictures";
import { PictureStrip } from "./PictureStrip";
import { Plan } from "./Plan";
import { Ring } from "./Ring";
import { ElsewhereContext, Working } from "./Working";

const PAGE = 150;
const NEAR_END_PX = 80;

export const MODES = [
  { value: "auto", label: tr("Otomatik") },
  { value: "acceptEdits", label: tr("Düzenlemeleri kabul et") },
  { value: "plan", label: tr("Önce plan yap") },
  { value: "default", label: tr("Her adımda sor") },
];

type Props = { chat: Chat; focused: boolean };
/** `arrangement` names the layout of the cards; a new one shows the latest messages. */
type ViewProps = Props & { arrangement?: string };

export function ChatView({ chat, focused, arrangement }: ViewProps) {
  const state = useChat(chat);
  const { items } = state;
  const elsewhere = use(ElsewhereContext).includes(chat.id ?? "") && !chat.isOurs;
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  /** Size at the last look, to tell scrolling from a change of layout. */
  const seenSize = useRef("");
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

  // Stays at the end while new text arrives, unless the user scrolled up.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [items, state.permissions, state.busy, elsewhere]);

  // A resized card changes line breaks and with them the height.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight;
      seenSize.current = sizeOf(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = scroller.current;
    following.current = true;
    if (element) element.scrollTop = element.scrollHeight;
  }, [arrangement]);

  return (
    <div className="chat">
      <div
        className="messages"
        tabIndex={0}
        aria-label={t("Sohbet")}
        ref={scroller}
        onScroll={({ currentTarget: element }) => {
          // The browser moves the view itself when the layout changes.
          const size = sizeOf(element);
          if (size !== seenSize.current) {
            seenSize.current = size;
            return;
          }
          const rest = element.scrollHeight - element.scrollTop - element.clientHeight;
          following.current = rest < NEAR_END_PX;
        }}
      >
        <div className="messages-column">
          {first > 0 && (
            <button className="link" onClick={() => setShown(shown + PAGE)}>
              {t("Önceki mesajları göster")}
            </button>
          )}
          {state.loading && <p className="note info">{t("Sohbet yükleniyor…")}</p>}
          <FolderContext value={chat.folder}>
          <ShellContext value={chat.runInShell}>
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
          </ShellContext>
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
          following.current = true;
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

const sizeOf = (element: HTMLElement) =>
  `${element.clientWidth}x${element.clientHeight}x${element.scrollHeight}`;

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

  useEffect(() => {
    if (focused) input.current?.focus({ preventScroll: true });
  }, [focused]);

  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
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
    return [...state.commands, ...(own.length > 0 ? own : knownHelpers())];
  }, [state.commands, state.facts]);
  const commands = useCommands(text, offers, change);
  const ready = !pictures.reading && (text.trim() !== "" || pictures.paths.length > 0);
  const send = () => {
    const message = text.trim();
    if (!ready) return;
    change("");
    onSend(withPictures(message, pictures.take()));
  };
  const attach = async () => {
    const paths = await open({ multiple: true });
    if (!paths) return;
    const mentions = paths.map(mention).join(" ");
    change(`${text}${text && !/\s$/.test(text) ? " " : ""}${mentions} `);
    input.current?.focus();
  };

  return (
    <form
      ref={form}
      className={`chat-composer glass${state.busy || text || pictures.paths.length > 0 ? "" : " idle"}`}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Plan items={state.items} busy={state.busy} />
      {state.queued.length > 0 && (
        <p className="queued ellipsis" title={state.queued.join("\n")}>
          {state.queued.length > 1
            ? t("Sırada {0}: {1}", state.queued.length, state.queued[0])
            : t("Sırada: {0}", state.queued[0])}
        </p>
      )}
      {commands.list}
      {commands.badge}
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
          if (commands.onKeyDown(event)) return;
          if (isSend(event)) {
            event.preventDefault();
            send();
          } else if (event.key === "Escape" && state.busy) {
            chat.interrupt();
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

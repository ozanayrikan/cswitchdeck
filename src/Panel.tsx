import { explain, locale, t, tr } from "./i18n";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useStore } from "./store";
import * as api from "./api";
import { openPage, reloadPage, placePage, runInPage, usePage } from "./browser";
import { useChat, type Chat } from "./chat";
import type { Task } from "./conversation";
import { ArrowUpIcon, RefreshIcon, StopIcon } from "./icons";
import { compactNumber, elapsed } from "./model";
import { SessionTab } from "./SessionTab";
import { plainOutput, readAgentLog } from "./taskLog";

export type PanelTab = "tasks" | "session" | "terminal" | "browser";
const TABS: [PanelTab, string][] = [
  ["tasks", tr("İşler")],
  ["session", tr("Oturum")],
  ["terminal", tr("Terminal")],
  ["browser", tr("Tarayıcı")],
];
const POLL_MS = 1500;
const PLACE_MS = 80;
export const PANEL_WIDTH = { min: 320, usual: 440 };

const STATES: Record<Task["state"], { dot: string; label: string }> = {
  running: { dot: "working", label: tr("Çalışıyor") },
  done: { dot: "ready", label: tr("Bitti") },
  failed: { dot: "failed", label: tr("Hata verdi") },
  stopped: { dot: "", label: tr("Durduruldu") },
};

function TaskOutput({ task }: { task: Task }) {
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLPreElement>(null);
  const { output, state, agent } = task;
  useEffect(() => {
    if (!output) return;
    let gone = false;
    const read = () =>
      api.readTail(output).then(
        (tail) => {
          if (gone) return;
          setText(agent ? readAgentLog(tail) : plainOutput(tail));
          setProblem(null);
        },
        (reason) => gone || setProblem(explain(reason)),
      );
    void read();
    const timer = state === "running" ? setInterval(() => void read(), POLL_MS) : undefined;
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [output, state, agent]);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  return (
    <>
      {task.detail && <p className="task-detail">{task.detail}</p>}
      {problem ? (
        <p className="note error">{problem}</p>
      ) : (
        <pre ref={box}>{text || (state === "running" ? t("Henüz çıktı yok.") : t("Çıktı yok."))}</pre>
      )}
    </>
  );
}

function TaskRow({ task, now, onStop }: { task: Task; now: number; onStop: () => void }) {
  const [open, setOpen] = useState(false);
  const { dot, label } = STATES[task.state];
  return (
    <div className="task">
      <div className="task-head">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={`dot ${dot}`} />
          <span className="task-text">
            <span className="ellipsis">{task.title}</span>
            {task.state === "running" && task.step && (
              <small className="ellipsis">{task.step}</small>
            )}
            <small>
              {[
                task.agent ? t("Alt ajan") : task.foreground ? t("Komut") : t("Arka planda komut"),
                t(label).toLocaleLowerCase(locale()),
                elapsed(task.startedAt, task.endedAt ?? now),
                task.tools !== null && t("{0} işlem", task.tools),
                task.tokens !== null && t("{0} token", compactNumber(task.tokens)),
              ]
                .filter(Boolean)
                .join(", ")}
            </small>
          </span>
        </button>
        {task.state === "running" && (
          <button className="round" aria-label={t("{0}: durdur", task.title)} title={t("Durdur")} onClick={onStop}>
            <StopIcon />
          </button>
        )}
      </div>
      {open && <TaskOutput task={task} />}
    </div>
  );
}

function Tasks({ chat }: { chat: Chat }) {
  const { tasks } = useChat(chat);
  const [now, setNow] = useState(Date.now);
  const running = tasks.some(({ state }) => state === "running");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (tasks.length === 0) {
    return (
      <p className="panel-empty">
        {t("Bu sohbetin arka planda çalıştırdığı komutlar ve alt ajanlar burada görünür.")}
      </p>
    );
  }
  return (
    <div className="tasks">
      {tasks.toReversed().map((task) => (
        <TaskRow key={task.id} task={task} now={now} onStop={() => chat.stopTask(task.id)} />
      ))}
    </div>
  );
}

function TerminalTab({ chat }: { chat: Chat }) {
  const place = useRef<HTMLDivElement>(null);
  const { opened } = useStore(chat.runs);
  useEffect(
    () => (place.current ? chat.shell.attach(place.current) : undefined),
    // The chat has another shell for each command that is opened.
    [chat, opened],
  );
  return (
    <>
      {opened && (
        <div className="terminal-head">
          <code className="ellipsis" title={opened.command}>
            {opened.command}
          </code>
          <button onClick={chat.runs.leave}>{t("Kendi terminaline dön")}</button>
        </div>
      )}
      <div className="terminal" ref={place} />
    </>
  );
}

/** Whether something of ours lies over the place. */
function covered(place: HTMLElement, { left, top, width, height }: DOMRect) {
  return [0.05, 0.5, 0.95].some((x) =>
    [0.05, 0.5, 0.95].some((y) => {
      const front = document.elementFromPoint(left + width * x, top + height * y);
      return front !== null && !place.contains(front);
    }),
  );
}

/**
 * The page is a view of the system above ours, so it is moved along with the
 * place kept for it, and hidden while anything else is to be seen there.
 */
function PagePlace({ id, onProblem }: { id: string; onProblem: (reason: unknown) => void }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let last = "";
    const put = (bounds: api.Bounds | null) => {
      const next = JSON.stringify(bounds);
      if (next === last) return;
      last = next;
      placePage(id, bounds).catch(onProblem);
    };
    const follow = () => {
      const element = place.current;
      const box = element?.getBoundingClientRect();
      if (!element || !box || box.width < 1 || box.height < 1 || covered(element, box)) {
        return put(null);
      }
      put({ x: box.x, y: box.y, width: box.width, height: box.height });
    };
    follow();
    const timer = setInterval(follow, PLACE_MS);
    return () => {
      clearInterval(timer);
      placePage(id, null).catch(onProblem);
    };
  }, [id, onProblem]);
  return <div className="page-place" ref={place} />;
}

function BrowserTab({ chat }: { chat: Chat }) {
  const { browserId } = chat;
  const page = usePage(browserId);
  const ready = page?.exists === true;
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showProblem] = useState(() => (reason: unknown) =>
    setProblem(explain(reason)),
  );
  const go = (event: FormEvent) => {
    event.preventDefault();
    if (!typed?.trim()) return;
    setProblem(null);
    setTyped(null);
    openPage(browserId, typed).catch(showProblem);
  };
  const run = (script: string) => runInPage(browserId, script).catch(showProblem);
  return (
    <div className="browser">
      <form className="browser-bar" onSubmit={go}>
        <button type="button" className="round" aria-label={t("Geri")} title={t("Geri")} disabled={!ready} onClick={() => void run("history.back()")}>
          <span className="turn-left">
            <ArrowUpIcon />
          </span>
        </button>
        <button type="button" className="round" aria-label={t("Yenile")} title={t("Yenile")} disabled={!ready} onClick={() => void reloadPage(browserId).catch(showProblem)}>
          <RefreshIcon />
        </button>
        <input
          aria-label={t("Adres")}
          placeholder={t("Adres ya da arama")}
          spellCheck={false}
          autoCapitalize="off"
          value={typed ?? page?.url ?? ""}
          onFocus={({ target }) => target.select()}
          onChange={({ target }) => setTyped(target.value)}
          onBlur={() => typed === "" && setTyped(null)}
        />
      </form>
      <div className={page?.loading ? "browser-load on" : "browser-load"} />
      {problem && <p className="note error">{problem}</p>}
      {page && ready ? (
        <PagePlace id={browserId} onProblem={showProblem} />
      ) : (
        <p className="panel-empty">
          {page ? t("Sayfa yükleniyor…") : t("Bir adres yaz ya da sohbette bir sayfayı açıp incelemesini iste.")}
        </p>
      )}
    </div>
  );
}

type Props = {
  chat: Chat;
  tab: PanelTab;
  width: number;
  onTab: (tab: PanelTab) => void;
  onWidth: (width: number) => void;
};

export function Panel({ chat, tab, width, onTab, onWidth }: Props) {
  const running = useChat(chat).tasks.filter(({ state }) => state === "running").length;
  const drag = useRef<{ x: number; width: number } | null>(null);
  const resize = (next: number) =>
    onWidth(Math.round(Math.max(PANEL_WIDTH.min, Math.min(next, window.innerWidth * 0.6))));
  return (
    <section className="panel glass" aria-label={t("Yan panel")} style={{ width }}>
      <div
        className="panel-border"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t("Panel genişliği")}
        aria-valuenow={width}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, width };
        }}
        onPointerMove={({ clientX }) => {
          if (drag.current) resize(drag.current.width + drag.current.x - clientX);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={({ key }) => {
          if (key === "ArrowLeft") resize(width + 20);
          if (key === "ArrowRight") resize(width - 20);
        }}
      />
      <div className="segments" role="group" aria-label={t("Panel içeriği")}>
        {TABS.map(([name, label]) => (
          <button key={name} aria-pressed={tab === name} onClick={() => onTab(name)}>
            {t(label)}
            {name === "tasks" && running > 0 && ` ${running}`}
          </button>
        ))}
      </div>
      {tab === "tasks" && <Tasks chat={chat} />}
      {tab === "session" && <SessionTab chat={chat} />}
      {tab === "terminal" && <TerminalTab key={chat.browserId} chat={chat} />}
      {tab === "browser" && <BrowserTab key={chat.browserId} chat={chat} />}
    </section>
  );
}

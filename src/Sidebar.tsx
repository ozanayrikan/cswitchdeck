import { locale, t, tr } from "./i18n";
import { use, useMemo, useState, type ReactNode } from "react";
import { Accounts, type AutoSwitch } from "./Accounts";
import {
  filterProjects,
  timeAgo,
  type Account,
  type Looks,
  type Project,
  type ProjectLook,
  type Session,
} from "./model";
import { readDrag, startDrag } from "./drag";
import { BellIcon, ChevronIcon, PlusIcon, SearchIcon, SidebarIcon } from "./icons";
import { ProjectEditor } from "./ProjectEditor";
import { KindsContext, ProjectIcon } from "./ProjectIcon";
import { useStoredList } from "./storage";
import { useSlide } from "./useSlide";
import { mostUrgent, projectMark, type Signal, type Signals } from "./tab";

const VISIBLE_SESSIONS = 6;

const MARKS: Record<Signal, { label: string; look: ReactNode }> = {
  attention: {
    label: tr("Seni bekliyor"),
    look: (
      <span className="mark-bell">
        <BellIcon off={false} />
      </span>
    ),
  },
  working: { label: tr("Çalışıyor"), look: <span className="spinner" /> },
  news: { label: tr("Yeni yanıt"), look: <span className="dot ready" /> },
};

/** Its last answer is so new that the user may be looking for it. */
const FRESH_MS = 5 * 60_000;
function Ago({ at, now }: { at: number; now: number }) {
  const fresh = now - at < FRESH_MS;
  return (
    <time className={fresh ? "fresh" : undefined} title={fresh ? t("Az önce yanıt geldi") : undefined}>
      {fresh && <span className="dot ready" />}
      {timeAgo(at, now)}
    </time>
  );
}

/** One mark in the place of the time; `count` when it stands for several sessions. */
function Mark({ signal, count = 1 }: { signal: Signal; count?: number }) {
  const { look } = MARKS[signal];
  const label = t(MARKS[signal].label);
  const text = count > 1 ? t("{0} sohbet: {1}", count, label.toLocaleLowerCase(locale())) : label;
  return (
    <span className="marks" role="img" aria-label={text} title={text}>
      {count > 1 && <small>{count}</small>}
      {look}
    </span>
  );
}

type Props = {
  /** What is open in front. */
  current: { session: string | null; project: string } | null;
  looks: Looks;
  onLook: (path: string, change: Partial<ProjectLook>) => void;
  onResetLook: (path: string) => void;
  onRemove: (project: Project) => void;
  onMoveSession: (id: string, project: string) => void;
  hidden: boolean;
  onHide: () => void;
  signals: Signals;
  /** Puts a project right before or after another one. */
  onMove: (path: string, target: string, after: boolean) => void;
  projects: Project[];
  accounts: Account[];
  settingsOpen: boolean;
  onSettings: () => void;
  now: number;
  home: boolean;
  onNew: (project?: string) => void;
  onResume: (session: Session) => void;
  onSearch: () => void;
  onAddProject: () => void;
  autoSwitch: AutoSwitch;
  onSwitch: (number: number) => void;
};

export function Sidebar(props: Props) {
  const { projects, now, signals } = props;
  const kinds = use(KindsContext);
  const [editing, setEditing] = useState<{ path: string; at: { x: number; y: number } } | null>(
    null,
  );
  const edited = projects.find(({ path }) => path === editing?.path);
  /** Project being dragged, and the number of projects above the gap it would go in. */
  const [moving, setMoving] = useState<{ path: string; gap: number | null } | null>(null);
  /** Session being dragged, and the project it is over. */
  const [carried, setCarried] = useState<{ id: string; from: string; over: string | null } | null>(
    null,
  );
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useStoredList("shiftdeck.pinned");
  const [collapsed, setCollapsed] = useStoredList("shiftdeck.collapsed");
  const [expanded, setExpanded] = useState<string[]>([]);

  const toggled = (items: string[], item: string) =>
    items.includes(item) ? items.filter((other) => other !== item) : [...items, item];

  /** Closed only while searching; the lasting choice stays as it was. */
  const [closedHits, setClosedHits] = useState<string[]>([]);

  const searching = query.trim() !== "";
  const shownProjects = useMemo(() => filterProjects(projects, query), [projects, query]);
  const closed = searching ? closedHits : collapsed;
  const setClosed = (apply: (items: string[]) => string[]) =>
    searching ? setClosedHits(apply) : setCollapsed(apply);
  const anyOpen = shownProjects.some(({ path }) => !closed.includes(path));
  const list = useSlide<HTMLDivElement>(projects.map(({ path }) => path).join("\n"));
  const pinnedSessions = projects
    .flatMap((project) => project.sessions)
    .filter((session) => pinned.includes(session.id));

  /** Lights up the gap where the dragged project would land, if it would move. */
  const gapClass = (index: number) => {
    if (!moving || moving.gap === null) return undefined;
    const from = shownProjects.findIndex(({ path }) => path === moving.path);
    if (moving.gap === from || moving.gap === from + 1) return undefined;
    if (moving.gap === index) return "gap-before";
    const last = index === shownProjects.length - 1;
    return last && moving.gap === shownProjects.length ? "gap-after" : undefined;
  };

  const row = (session: Session) => {
    const title = session.title ?? session.id.slice(0, 8);
    const isPinned = pinned.includes(session.id);
    const signal = mostUrgent(signals.sessions.get(session.id));
    return (
      <div
        className={props.current?.session === session.id ? "session current" : "session"}
        key={session.id}
      >
        <button
          className="session-open"
          title={session.missing ? t("{0}\nKlasör silinmiş: {1}", title, session.cwd) : title}
          disabled={session.missing}
          draggable={!session.missing}
          onDragStart={(event) => {
            startDrag(event, { kind: "session", id: session.id });
            setCarried({ id: session.id, from: session.project, over: null });
          }}
          onDragEnd={() => setCarried(null)}
          onClick={() => props.onResume(session)}
        >
          <span className="ellipsis">{title}</span>
          {signal ? <Mark signal={signal} /> : <Ago at={session.modifiedMs} now={now} />}
        </button>
        <button
          className="session-pin"
          aria-pressed={isPinned}
          aria-label={`${title}: ${isPinned ? t("sabitlemeyi kaldır") : t("sabitle")}`}
          title={isPinned ? t("Sabitlemeyi kaldır") : t("Sabitle")}
          onClick={() => setPinned((items) => toggled(items, session.id))}
        >
          {isPinned ? "★" : "☆"}
        </button>
      </div>
    );
  };

  return (
    <aside className="glass" inert={props.hidden}>
      <div className="titlebar" data-tauri-drag-region>
        <button
          className="round"
          aria-label={t("Kenar çubuğunu kapat")}
          title={t("Kenar çubuğunu kapat (Ctrl+B)")}
          onClick={props.onHide}
        >
          <SidebarIcon />
        </button>
      </div>
      <nav>
        <button className={props.home ? "nav active" : "nav"} onClick={() => props.onNew()}>
          <PlusIcon />{" "}{t("Yeni")}
        </button>
        <button className="nav" onClick={props.onSearch}>
          <SearchIcon />{" "}{t("Sohbetlerde ara")}{" "}<kbd>Ctrl+Shift+F</kbd>
        </button>
        <input
          type="search"
          placeholder={t("Başlıklarda ara")}
          aria-label={t("Oturum ve proje ara")}
          value={query}
          onChange={({ target }) => {
            setQuery(target.value);
            setClosedHits([]);
          }}
        />
      </nav>

      <div
        className="lists"
        ref={list}
        onDragLeave={(event) => {
          const to = event.relatedTarget;
          if (to instanceof Node && event.currentTarget.contains(to)) return;
          if (carried) setCarried({ ...carried, over: null });
        }}
      >
        {!searching && pinnedSessions.length > 0 && (
          <section>
            <h2>{t("Sabitlenmiş")}</h2>
            {pinnedSessions.map(row)}
          </section>
        )}
        {shownProjects.length > 0 && (
          <div className="lists-head">
            <span>{t("Projeler")}</span>
            <button
              onClick={() => {
                if (!anyOpen) setExpanded([]);
                setClosed(() => (anyOpen ? shownProjects.map(({ path }) => path) : []));
              }}
            >
              {anyOpen ? t("Hepsini kapat") : t("Hepsini aç")}
            </button>
          </div>
        )}
        {shownProjects.map((project, index) => {
          const open = !closed.includes(project.path);
          const [latest] = project.sessions;
          const mark = projectMark(signals, project.path, project.sessions, open);
          const all = searching || expanded.includes(project.path);
          const hidden = project.sessions.filter(
            ({ id }, i) => i >= VISIBLE_SESSIONS && !signals.sessions.has(id),
          ).length;
          return (
            <section
              key={project.path}
              data-slide={project.path}
              className={[
                open && "open",
                props.current?.project === project.path && "current",
                gapClass(index),
                carried?.over === project.path && carried.from !== project.path && "drop-into",
              ]
                .filter(Boolean)
                .join(" ")}
              onDragOver={(event) => {
                if (carried && carried.from !== project.path) event.preventDefault();
                if (carried && carried.over !== project.path) {
                  setCarried({ ...carried, over: project.path });
                }
                if (!moving) return;
                event.preventDefault();
                const { top, height } = event.currentTarget.getBoundingClientRect();
                const gap = index + (event.clientY > top + height / 2 ? 1 : 0);
                if (moving.gap !== gap) setMoving({ ...moving, gap });
              }}
              onDrop={(event) => {
                const dragged = readDrag(event);
                if (dragged?.kind === "session") {
                  event.preventDefault();
                  setCarried(null);
                  if (carried?.from !== project.path) props.onMoveSession(dragged.id, project.path);
                  return;
                }
                if (dragged?.kind !== "project" || !moving) return;
                event.preventDefault();
                props.onMove(dragged.id, project.path, moving.gap === index + 1);
                setMoving(null);
              }}
            >
              <h2
                draggable={!searching}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setEditing({ path: project.path, at: { x: event.clientX, y: event.clientY } });
                }}
                onDragStart={(event) => {
                  startDrag(event, { kind: "project", id: project.path });
                  setMoving({ path: project.path, gap: null });
                }}
                onDragEnd={() => setMoving(null)}
              >
                <button
                  className="project-toggle"
                  title={t("{0}\nSırasını değiştirmek için sürükle ya da Alt+↑/↓\nAdını, ikonunu, klasörünü değiştirmek ya da silmek için sağ tıkla", project.path)}
                  aria-expanded={open}
                  onKeyDown={(event) => {
                    if (searching || !event.altKey) return;
                    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
                    const target = step && shownProjects[index + step];
                    if (!target) return;
                    event.preventDefault();
                    props.onMove(project.path, target.path, step > 0);
                  }}
                  onClick={() => {
                    // Opens with the short list again. Not done while closing,
                    // where the list would jump before it folds.
                    if (!open) setExpanded(expanded.filter((path) => path !== project.path));
                    setClosed((items) => toggled(items, project.path));
                  }}
                >
                  <span className="project-lead">
                    <ProjectIcon path={project.path} />
                    <span className={open ? "chevron open" : "chevron"} aria-hidden>
                      <ChevronIcon />
                    </span>
                  </span>
                  <span className="ellipsis">{project.name}</span>
                  {mark ? (
                    <Mark {...mark} />
                  ) : (
                    !open && latest && <Ago at={latest.modifiedMs} now={now} />
                  )}
                </button>
                <button
                  className="project-new"
                  title={t("Bu projede yeni oturum")}
                  aria-label={t("{0}: yeni oturum", project.name)}
                  onClick={() => props.onNew(project.path)}
                >
                  <PlusIcon />
                </button>
              </h2>
              {/* Stays in the page while closed, so that closing can be animated too. */}
              <div className={open ? "fold open" : "fold"} inert={!open}>
                <div>
                  {project.sessions
                    // One that needs a look is never hidden behind "daha".
                    .filter(({ id }, i) => all || i < VISIBLE_SESSIONS || signals.sessions.has(id))
                    .map(row)}
                  {!searching && hidden > 0 && (
                    <button
                      className="link more"
                      onClick={() => setExpanded(toggled(expanded, project.path))}
                    >
                      {all ? t("Daha az göster") : t("{0} oturum daha", hidden)}
                    </button>
                  )}
                </div>
              </div>
            </section>
          );
        })}
        {searching && shownProjects.length === 0 && <p className="hint">{t("Eşleşen oturum yok.")}</p>}
        <button className="link more" onClick={props.onAddProject}>
          {t("Klasör ekle")}
        </button>
      </div>

      {editing && edited && (
        <ProjectEditor
          key={editing.path}
          project={edited}
          look={props.looks[editing.path] ?? {}}
          kind={kinds[editing.path] ?? "folder"}
          at={editing.at}
          onChange={(change) => props.onLook(editing.path, change)}
          onReset={() => props.onResetLook(editing.path)}
          onRemove={() => {
            setEditing(null);
            props.onRemove(edited);
          }}
          onClose={() => setEditing(null)}
        />
      )}
      <Accounts
        accounts={props.accounts}
        autoSwitch={props.autoSwitch}
        now={now}
        settingsOpen={props.settingsOpen}
        onSettings={props.onSettings}
        onSwitch={props.onSwitch}
      />
    </aside>
  );
}

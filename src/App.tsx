import { explain, t, useLanguage } from "./i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open } from "@tauri-apps/plugin-dialog";
import * as api from "./api";
import { Board } from "./Board";
import { openScratch, withScratch } from "./scratch";
import { PictureDraft, splitPictures } from "./pictures";
import { Branch } from "./Branch";
import { Chat, useChat } from "./chat";
import { startSettings } from "./catalog";
import { ChatView } from "./ChatView";
import { Home, type Missing } from "./Home";
import { SettingsView, type SectionId } from "./SettingsView";
import { getSettings, useSettings } from "./settings";
import { BellIcon, PanelIcon, SidebarIcon } from "./icons";
import { createLayout, fitCards, PRESETS, shrink, swap, type Layout } from "./layout";
import {
  fromKnown,
  toKnown,
  withKnownUsage,
  baseName,
  groupByProject,
  moveTo,
  underProjects,
  placeNew,
  type Account,
  type AccountMode,
  type ProjectLook,
  type SearchHit,
  type Session,
} from "./model";
import { KindsContext } from "./ProjectIcon";
import { Panel, PANEL_WIDTH, type PanelTab } from "./Panel";
import { SearchDialog } from "./SearchDialog";
import { notify, unlockSound } from "./notify";
import { Sidebar } from "./Sidebar";
import { Snow } from "./Snow";
import { useStoredList, useStoredMap } from "./storage";
import { ElsewhereContext } from "./Working";
import { chatStatus, isWorking, modeLabel, useSignals, type Entry, type Tab } from "./tab";

/** Its window buttons lie on top of the page. */
const IS_MAC = navigator.userAgent.includes("Mac");
const REFRESH_MS = 60_000;
/** How often to look which conversations are at work. */
const WORK_MS = 3000;

type TabButtonProps = { tab: Tab; active: boolean; onOpen: () => void; onClose: () => void };

function TabButton({ tab, active, onOpen, onClose }: TabButtonProps) {
  const status = chatStatus(useChat(tab.chat));
  return (
    <div className={active ? "tab active" : "tab"}>
      <button className="tab-title" onClick={onOpen} title={tab.title}>
        <span className={`dot ${status.kind}`} title={status.text} />
        <span className="ellipsis">{tab.title}</span>
      </button>
      <button className="tab-close" aria-label={t("{0}: kapat", tab.title)} onClick={onClose}>
        ×
      </button>
    </div>
  );
}

export function App() {
  const shownLanguage = useLanguage();
  const { goOn, snow } = useSettings();
  /** The open section of the settings; null while they are closed. */
  const [settings, setSettings] = useState<SectionId | null>(null);
  const toggleSettings = useCallback(
    () => setSettings((section) => (section ? null : "accounts")),
    [],
  );
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [tools, setTools] = useState<api.Tool[]>([]);
  /** Kept for when `cswap` cannot tell, and for the start. */
  const [known, setKnown] = useStoredMap<Account>("shiftdeck.accounts");
  const [accounts, setAccounts] = useState(() => fromKnown(known));
  const [listed, setSessions] = useState<Session[]>([]);
  const [ownLooks, setLooks] = useStoredMap<ProjectLook>("shiftdeck.looks");
  /** Folder for chats that belong to no project. */
  const [scratch, setScratch] = useState<string | null>(null);
  const looks = useMemo(
    () => (scratch ? withScratch(ownLooks, scratch) : ownLooks),
    [ownLooks, scratch],
  );
  const [moved, setMoved] = useStoredMap<string>("shiftdeck.moved");
  /** Project that was just removed, while that can still be undone. */
  const [removed, setRemoved] = useState<{ path: string; name: string } | null>(null);
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), 10_000);
    return () => clearTimeout(timer);
  }, [removed]);
  const changeLook = (path: string, change: Partial<ProjectLook>) =>
    setLooks((all) => ({ ...all, [path]: { ...all[path], ...change } }));
  const sessions = useMemo(() => underProjects(listed, looks, moved), [listed, looks, moved]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [ownAdded, setAdded] = useStoredList("shiftdeck.projects");
  const added = useMemo(() => (scratch ? [scratch, ...ownAdded] : ownAdded), [scratch, ownAdded]);
  const [detected, setKinds] = useState<Record<string, string>>({});
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [home, setHome] = useState(true);
  /** Cards side by side; null shows one conversation at a time. */
  const [board, setBoard] = useState<Layout | null>(null);
  const [mode, setMode] = useState<AccountMode>({ kind: "auto" });
  const [chosenProject, setChosenProject] = useState<string | null>(null);
  /** Kept here so that a look at another chat does not lose it. */
  const [prompt, setPrompt] = useState("");
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);

  const showError = useCallback((reason: unknown) => setError(explain(reason)), []);

  useEffect(() => {
    openScratch().then(setScratch, showError);
  }, [showError]);

  useEffect(() => {
    api.listTools().then(setTools, showError);
  }, [showError]);

  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    setNow(Date.now());
    if (refreshing.current) return;
    refreshing.current = true;
    await Promise.all([
      api
        .listAccounts()
        .then((all) => {
          setKnown((known) => {
            const next = withKnownUsage(all, known);
            setAccounts(next);
            return toKnown(next, Date.now());
          });
          setAccountsLoaded(true);
        })
        .catch((reason) => {
          setKnown((known) => {
            setAccounts(fromKnown(known));
            return known;
          });
          showError(reason);
        }),
      api
        .listSessions()
        .then((all) => {
          setSessions(all);
          setSessionsLoaded(true);
        })
        .catch(showError),
    ]);
    refreshing.current = false;
  }, [showError, setKnown]);

  const [turnedOff, setTurnedOff] = useStoredList("shiftdeck.off");
  const autoSwitch = !turnedOff.includes("autoswitch");
  const [autoProblem, setAutoProblem] = useState<string | null>(null);
  /** Number of the account that was just switched to. */
  const [switchedTo, setSwitchedTo] = useState<number | null>(null);
  const [switchedAt, setSwitchedAt] = useState<number | null>(null);
  useEffect(() => {
    // Listens first, so that the answer to switching it on is not missed.
    const listening = api.onAutoSwitch(({ switchedTo, problem }) => {
      setAutoProblem(problem);
      if (switchedTo === null) return;
      setSwitchedTo(switchedTo);
      setSwitchedAt(Date.now());
      void refresh();
    });
    listening.then(() => api.setAutoSwitch(autoSwitch)).catch(showError);
    return () => void listening.then((stop) => stop());
  }, [autoSwitch, refresh, showError]);
  useEffect(() => {
    if (switchedTo === null) return;
    const timer = setTimeout(() => setSwitchedTo(null), 8000);
    return () => clearTimeout(timer);
  }, [switchedTo]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const [hiddenParts, setHiddenParts] = useStoredList("shiftdeck.hidden");
  const sidebarHidden = hiddenParts.includes("sidebar");
  const toggleSidebar = useCallback(
    () => setHiddenParts((parts) => (parts.includes("sidebar") ? [] : ["sidebar"])),
    [setHiddenParts],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code === "KeyB" && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
        event.preventDefault();
        toggleSidebar();
        return;
      }
      if (event.key === "," && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        toggleSettings();
        return;
      }
      if (event.code !== "KeyF" || !event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      setSearching(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [toggleSidebar, toggleSettings]);

  const [muted, setMuted] = useStoredList("shiftdeck.muted");
  const quiet = muted.includes("all");
  /** Conversations on screen now; news about them needs no notification. */
  const visible = useRef<(key: string) => boolean>(() => false);
  useEffect(() => {
    visible.current = (key) => !home && !settings && (board !== null || key === activeKey);
  }, [home, board, activeKey, settings]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>("tasks");
  const [sizes, setSizes] = useStoredMap<number>("shiftdeck.sizes");
  const panelWidth = sizes.panel ?? PANEL_WIDTH.usual;
  const isFront = useRef<(key: string) => boolean>(() => false);
  useEffect(() => {
    isFront.current = (key) => !home && !settings && key === activeKey;
  }, [home, activeKey, settings]);
  /** Tabs with news the user has not looked at. */
  const [unread, setUnread] = useState<string[]>([]);
  const [atWork, setAtWork] = useState<string[]>([]);
  useEffect(() => {
    let last = "";
    const look = async () => {
      try {
        const ids = (await api.workingSessions()).toSorted();
        if (ids.join() === last) return;
        last = ids.join();
        setAtWork(ids);
        // Titles and times have changed too, and some may be new.
        void refresh();
      } catch (reason) {
        showError(reason);
      }
    };
    void look();
    const timer = setInterval(() => void look(), WORK_MS);
    return () => clearInterval(timer);
  }, [refresh, showError]);
  const [homePictures] = useState(() => new PictureDraft());
  const panelRef = useRef({ open: false, tab: panelTab });
  useEffect(() => {
    panelRef.current = { open: panelOpen && !home, tab: panelTab };
  }, [panelOpen, home, panelTab]);
  const atWorkRef = useRef(atWork);
  useEffect(() => {
    atWorkRef.current = atWork;
  }, [atWork]);
  const elsewhere = useMemo(
    () =>
      sessions
        .filter(({ id }) => atWork.includes(id))
        .map(({ id, project }): Entry => [id, project, "working"]),
    [sessions, atWork],
  );
  const signals = useSignals(tabs, unread, elsewhere);
  useEffect(() => {
    const seen = () => {
      if (!document.hasFocus()) return;
      setUnread((keys) =>
        keys.some(visible.current) ? keys.filter((key) => !visible.current(key)) : keys,
      );
    };
    seen();
    window.addEventListener("focus", seen);
    return () => window.removeEventListener("focus", seen);
  }, [home, board, activeKey, settings]);
  const quietRef = useRef(quiet);
  useEffect(() => {
    quietRef.current = quiet;
  }, [quiet]);
  useEffect(() => {
    window.addEventListener("pointerdown", unlockSound);
    window.addEventListener("keydown", unlockSound);
    return () => {
      window.removeEventListener("pointerdown", unlockSound);
      window.removeEventListener("keydown", unlockSound);
    };
  }, []);

  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      const busy = tabsRef.current.filter(isWorking).length;
      if (busy === 0) return;
      const confirmed = await ask(
        t("{0} oturum çalışıyor. Pencereyi kapatmak onları durdurur.", busy),
        { title: t("Pencere kapatılsın mı?"), kind: "warning" },
      );
      if (!confirmed) event.preventDefault();
    });
    return () => void unlisten.then((stop) => stop());
  }, []);

  useEffect(() => {
    if (!goOn) return;
    for (const { chat, mode } of tabs) {
      // A chat that is tied to an account gains nothing from a switch.
      chat.goOnAfterLimit(now, mode.kind === "auto" ? switchedAt : null);
    }
  }, [goOn, now, switchedAt, tabs]);

  const activate = useCallback((key: string) => {
    setSettings(null);
    setActiveKey(key);
    setHome(false);
  }, []);
  useEffect(() => {
    const listening = api.onNotificationClick((key) => {
      // The chat may have been closed since.
      if (tabsRef.current.some((tab) => tab.key === key)) activate(key);
    });
    listening.catch(showError);
    return () => void listening.then((stop) => stop(), () => {});
  }, [activate, showError]);

  type Opening = {
    cwd: string;
    id: string | null;
    mode: AccountMode;
    worktree: boolean;
    model: string | null;
    effort: string | null;
  };
  const openChat = (opening: Opening, title: string, projectPath: string) => {
    const key = crypto.randomUUID();
    const chat = new Chat({
      ...opening,
      onTurnEnd: () => void refresh(),
      onNewId: (previous, id) => {
        setMoved((all) => {
          const project = previous === null ? undefined : all[previous];
          return project === undefined ? all : { ...all, [id]: project };
        });
        void refresh();
      },
      onNotice: (notice) => {
        if (document.hasFocus() && visible.current(key)) return;
        setUnread((keys) => (keys.includes(key) ? keys : [...keys, key]));
        if (quietRef.current) return;
        notify(key, title, notice).catch(showError);
      },
      isAtWork: (id) => atWorkRef.current.includes(id),
      onPanel: (wanted) => {
        // The user asked for the others; an agent must not take over the view.
        if (wanted !== "browser") activate(key);
        else if (!isFront.current(key)) return;
        const { open, tab } = panelRef.current;
        if (wanted === "session" && open && tab === "session") return setPanelOpen(false);
        setPanelTab(wanted);
        setPanelOpen(true);
      },
    });
    const project = looks[projectPath]?.name ?? baseName(projectPath);
    setTabs((all) => [...all, { key, title, project, projectPath, mode: opening.mode, chat }]);
    activate(key);
    return chat;
  };

  const resume = (session: Session | SearchHit) => {
    const open = tabs.find((tab) => tab.chat.id === session.id);
    if (open) return activate(open.key);
    openChat(
      { cwd: session.cwd, id: session.id, mode, worktree: false, ...startSettings() },
      session.title ?? baseName(session.cwd),
      session.project,
    );
  };

  const closeTab = async (tab: Tab) => {
    if (isWorking(tab)) {
      const confirmed = await ask(t("Süren yanıt ve arka plan işleri durdurulacak. Sohbeti sonra sürdürebilirsin."), {
        title: t("\"{0}\" kapatılsın mı?", tab.title),
        kind: "warning",
      });
      if (!confirmed) return;
    }
    tab.chat.close().catch(showError);
    const rest = tabsRef.current.filter((other) => other.key !== tab.key);
    setTabs((all) => all.filter((other) => other.key !== tab.key));
    // Also when none was active, as one of them may now be shown alone.
    setActiveKey((key) => (rest.some((other) => other.key === key) ? key : (rest.at(-1)?.key ?? null)));
    const { shrinkBoard } = getSettings();
    if (shrinkBoard) {
      setBoard((board) => board && shrink(fitCards(board, rest.length + 1), rest.length));
    }
    if (rest.length === 0 && (!board || shrinkBoard)) setHome(true);
  };

  const moveSession = (id: string, project: string) => {
    const own = underProjects(
      listed.filter((session) => session.id === id),
      looks,
    )[0]?.project;
    setMoved((all) => {
      const { [id]: _, ...rest } = all;
      return own === project ? rest : { ...rest, [id]: project };
    });
    const name = projects.find(({ path }) => path === project)?.name ?? baseName(project);
    setTabs((all) =>
      all.map((tab) =>
        tab.chat.id === id ? { ...tab, project: name, projectPath: project } : tab,
      ),
    );
  };

  const addProject = async () => {
    const path = await open({ directory: true });
    if (!path) return;
    setAdded((paths) => (paths.includes(path) ? paths : [...paths, path]));
    if (looks[path]?.removed) changeLook(path, { removed: undefined });
    setChosenProject(path);
  };

  const switchTo = async (number: number) => {
    try {
      await api.switchAccount(number);
      setSwitchedAt(Date.now());
      await refresh();
    } catch (reason) {
      showError(reason);
    }
  };

  const projects = useMemo(() => groupByProject(sessions, added, looks), [sessions, added, looks]);
  const kinds = useMemo(() => {
    const chosen = Object.entries(looks).flatMap(([path, { icon }]) => (icon ? [[path, icon]] : []));
    return { ...detected, ...(scratch && { [scratch]: "scratch" }), ...(Object.fromEntries(chosen) as Record<string, string>) };
  }, [detected, looks, scratch]);
  const [order, setOrder] = useStoredList("shiftdeck.order");
  const paths = projects.map(({ path }) => path).join("\n");
  useEffect(() => {
    if (!paths) return;
    const all = paths.split("\n");
    api
      .projectKinds(all)
      .then((found) => {
        setKinds(found);
        // Placing them before the sessions are in would put those on top later.
        if (sessionsLoaded) setOrder((order) => placeNew(order, all, found));
      })
      .catch(showError);
  }, [paths, sessionsLoaded, setOrder, showError]);

  const sorted = useMemo(() => {
    const paths = placeNew(
      order,
      projects.map(({ path }) => path),
      kinds,
    );
    return projects.toSorted((a, b) => paths.indexOf(a.path) - paths.indexOf(b.path));
  }, [projects, order, kinds]);

  /** Projects whose folder still exists. */
  const usable = useMemo(
    () =>
      projects.filter(
        ({ path, sessions }) => added.includes(path) || looks[path]?.folder || sessions.some(({ missing }) => !missing),
      ),
    [projects, added, looks],
  );
  const project =
    (
      usable.find(({ path }) => path === chosenProject) ??
      null
    )?.path ??
    scratch ??
    usable[0]?.path ??
    null;
  const missing: Missing | null =
    tools.find(({ path }) => path === null)?.name ??
    (accountsLoaded && accounts.length === 0 ? "account" : null);
  const layout = board && fitCards(board, tabs.length);
  const front = tabs.find((tab) => tab.key === activeKey);
  const panel = panelOpen && !home && front;

  const autoSwitching = {
    on: autoSwitch,
    problem: autoSwitch && autoProblem ? explain(autoProblem) : null,
    onChange: (on: boolean) => setTurnedOff(() => (on ? [] : ["autoswitch"])),
  };

  return (
    <KindsContext value={kinds}>
      <div className={sidebarHidden ? "app wide" : "app"}>
        {home && snow && !settings && <Snow />}
        <Sidebar
          key={shownLanguage}
          settingsOpen={settings !== null}
          onSettings={toggleSettings}
          hidden={sidebarHidden}
          onHide={toggleSidebar}
          projects={sorted}
          signals={signals}
          current={
            !home && front ? { session: front.chat.id, project: front.projectPath } : null
          }
          looks={looks}
          onLook={changeLook}
          onRemove={({ path, name }) => {
            changeLook(path, { removed: true });
            setRemoved({ path, name });
          }}
          onMoveSession={moveSession}
          onResetLook={(path) =>
            setLooks((all) =>
              Object.fromEntries(Object.entries(all).filter(([other]) => other !== path)),
            )
          }
          onMove={(path, target, after) => {
            const shown = sorted.map((project) => project.path);
            setOrder((order) => moveTo(placeNew(order, shown, {}), path, target, after));
          }}
          accounts={accounts}
          autoSwitch={autoSwitching}
          now={now}
          home={home && !settings}
          onNew={(path) => {
            setChosenProject(path ?? null);
            setSettings(null);
            setHome(true);
          }}
          onResume={resume}
          onSearch={() => setSearching(true)}
          onAddProject={() => void addProject()}
          onSwitch={(number) => void switchTo(number)}
        />

        {searching && (
          <SearchDialog
            projects={projects}
            looks={looks}
            moved={moved}
            now={now}
            onClose={() => setSearching(false)}
            onOpen={(hit) => {
              setSearching(false);
              resume(hit);
            }}
          />
        )}

        <main>
          <header className={IS_MAC ? "mac" : undefined} data-tauri-drag-region>
            {sidebarHidden && (
              <button
                className="glass round"
                aria-label={t("Kenar çubuğunu aç")}
                title={t("Kenar çubuğunu aç (Ctrl+B)")}
                onClick={toggleSidebar}
              >
                <SidebarIcon />
              </button>
            )}
            <div className="tabs" data-tauri-drag-region>
              {(home || !layout) &&
                tabs.map((tab) => (
                  <TabButton
                    key={tab.key}
                    tab={tab}
                    active={!home && tab.key === activeKey}
                    onOpen={() => activate(tab.key)}
                    onClose={() => void closeTab(tab)}
                  />
                ))}
            </div>
            <div className="segments glass" role="group" aria-label={t("Kart düzeni")}>
              <button
                aria-pressed={!home && !board}
                onClick={() => {
                  setSettings(null);
                  setBoard(null);
                  setHome(tabs.length === 0);
                }}
              >
                {t("Tek")}
              </button>
              {PRESETS.map(({ label, columns, rows }) => (
                <button
                  key={label}
                  aria-pressed={
                    !home && board?.columns.length === columns && board.rows.length === rows
                  }
                  title={t("{0} sütun, {1} satır", columns, rows)}
                  onClick={() => {
                    setSettings(null);
                    setBoard(createLayout(columns, rows));
                    setHome(false);
                  }}
                >
                  {t(label)}
                </button>
              ))}
            </div>
            <button
              className="glass round"
              aria-pressed={!quiet}
              aria-label={t("Bildirimler")}
              title={quiet ? t("Bildirimler kapalı") : t("Bildirimler açık")}
              onClick={() => setMuted(() => (quiet ? [] : ["all"]))}
            >
              <BellIcon off={quiet} />
            </button>
            <button className="glass" onClick={() => void api.openWindow().catch(showError)}>
              {t("Yeni pencere")}
            </button>
            {!home && front && (
              <button
                className="glass round"
                aria-pressed={panelOpen}
                aria-label={t("Yan panel")}
                title={t("İşler, terminal ve tarayıcı")}
                onClick={() => setPanelOpen(!panelOpen)}
              >
                <PanelIcon />
              </button>
            )}
          </header>

          {removed && (
            <div className="switch-note glass" role="status">
              {t("{0} listeden kaldırıldı", removed.name)}{" "}
              <button
                className="link"
                onClick={() => {
                  changeLook(removed.path, { removed: undefined });
                  setRemoved(null);
                }}
              >
                {t("Geri al")}
              </button>
            </div>
          )}
          {switchedTo !== null && (
            <div className="switch-note glass" role="status">
              {t("Limit yaklaştığı için {0} hesabına geçildi", accounts.find(({ number }) => number === switchedTo)?.label ?? switchedTo)}
            </div>
          )}
          {error && (
            <div className="error" role="alert">
              <span>{error}</span>
              <button onClick={() => setError(null)}>{t("Kapat")}</button>
            </div>
          )}

          {settings ? (
            <SettingsView
              section={settings}
              onSection={setSettings}
              onClose={() => setSettings(null)}
              accounts={accounts}
              autoSwitch={autoSwitching}
              now={now}
              onSwitch={(number) => void switchTo(number)}
              onRefresh={refresh}
              folder={scratch}
              looks={ownLooks}
              onRestore={(path) => changeLook(path, { removed: undefined })}
            />
          ) : (
          <div className="work" key={shownLanguage}>
          <ElsewhereContext value={atWork}>
          <div className="stage">
          {home ? (
            <Home
              projects={
                // Taken off the list, it can still be chosen here.
                scratch && !usable.some(({ path }) => path === scratch)
                  ? [{ path: scratch, name: looks[scratch]?.name ?? "", sessions: [] }, ...usable]
                  : usable
              }
              accounts={accounts}
              missing={missing}
              onSettings={setSettings}
              now={now}
              project={project}
              scratch={scratch}
              folder={project && (looks[project]?.folder ?? project)}
              mode={mode}
              prompt={prompt}
              pictureDraft={homePictures}
              onPrompt={setPrompt}
              onProject={setChosenProject}
              onMode={setMode}
              onAddProject={() => void addProject()}
              onSwitch={(number) => void switchTo(number)}
              onStart={({ prompt, ...opening }) => {
                const title = splitPictures(prompt ?? "").text.split("\n")[0] || t("Yeni sohbet");
                const chat = openChat(
                  { ...opening, cwd: looks[opening.cwd]?.folder ?? opening.cwd, id: null },
                  title,
                  opening.cwd,
                );
                if (prompt) chat.send(prompt);
                setPrompt("");
              }}
            />
          ) : layout ? (
            <Board
              tabs={tabs}
              activeKey={activeKey}
              layout={layout}
              onLayout={setBoard}
              onActivate={activate}
              onEnlarge={(key) => {
                setBoard(null);
                activate(key);
              }}
              onClose={(tab) => void closeTab(tab)}
              onNew={() => setHome(true)}
              onDropSession={(id) => {
                const session = sessions.find((candidate) => candidate.id === id);
                if (session) resume(session);
              }}
              onSwap={(from, to) => setTabs((all) => swap(all, from, to))}
            />
          ) : (
            front && (
              <div
                className="single"
                onPointerDownCapture={() => front.chat.attend()}
                onKeyDownCapture={() => front.chat.attend()}
              >
                <div className="single-place">
                  <span>{front.project}</span>
                  <Branch chat={front.chat} />
                  <span>{modeLabel(front.mode)}</span>
                </div>
                <ChatView key={front.key} chat={front.chat} focused />
              </div>
            )
          )}
          </div>
        </ElsewhereContext>
        {panel && (
          <Panel
            chat={panel.chat}
            tab={panelTab}
            width={panelWidth}
            onTab={(tab) => {
              setPanelTab(tab);
              if (tab === "terminal") panel.chat.shell.focus();
            }}
            onWidth={(width) => setSizes((all) => ({ ...all, panel: width }))}
          />
        )}
          </div>
          )}
        </main>
      </div>
    </KindsContext>
  );
}

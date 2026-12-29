import { t } from "./i18n";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { Chat, ChatSnapshot } from "./chat";
import type { AccountMode } from "./model";

export type Tab = {
  key: string;
  title: string;
  /** Folder name of the project. */
  project: string;
  projectPath: string;
  mode: AccountMode;
  chat: Chat;
};

export type Status = { kind: "working" | "attention" | "ready"; text: string };

export function chatStatus(chat: ChatSnapshot): Status {
  if (chat.permissions.length > 0 || chat.needsAccountSwitch) {
    return { kind: "attention", text: t("Seni bekliyor") };
  }
  if (chat.busy) return { kind: "working", text: t("Çalışıyor") };
  if (chat.background > 0) return { kind: "working", text: t("Arka planda çalışıyor") };
  return { kind: "ready", text: chat.awaitsReply ? t("Yanıtını bekliyor") : t("Hazır") };
}

export const isWorking = ({ chat }: Tab) => {
  const { busy, background, waitsElsewhere } = chat.getSnapshot();
  // A message that waits would be lost.
  return busy || waitsElsewhere || background > 0 || chat.runs.isBusy();
};

/** What the sidebar marks; `news` is an answer the user has not seen. */
export type Signal = "attention" | "working" | "news";
export type Signals = { sessions: Map<string, Set<Signal>>; projects: Map<string, Set<Signal>> };

const URGENCY: Signal[] = ["attention", "working", "news"];
export const mostUrgent = (signals: Set<Signal> | undefined) =>
  URGENCY.find((signal) => signals?.has(signal));

/**
 * What the row of a project shows. While it is open its sessions speak for
 * themselves, so only what none of them shows is left, such as a chat too new to be listed.
 */
export function projectMark(
  signals: Signals,
  path: string,
  sessions: { id: string }[],
  open: boolean,
) {
  const own = sessions.map(({ id }) => signals.sessions.get(id));
  const left = [...(signals.projects.get(path) ?? [])].filter(
    (signal) => !open || !own.some((signals) => signals?.has(signal)),
  );
  const signal = mostUrgent(new Set(left));
  return signal && { signal, count: own.filter((signals) => signals?.has(signal)).length };
}

export type Entry = [id: string | null, project: string, signal: Signal];

export function collectSignals(entries: Entry[]): Signals {
  const signals: Signals = { sessions: new Map(), projects: new Map() };
  const add = (to: Map<string, Set<Signal>>, key: string, signal: Signal) =>
    to.set(key, (to.get(key) ?? new Set()).add(signal));
  for (const [id, project, signal] of entries) {
    if (id) add(signals.sessions, id, signal);
    add(signals.projects, project, signal);
  }
  return signals;
}

/** `elsewhere` are the conversations at work, whoever runs them. */
export function useSignals(tabs: Tab[], unread: string[], elsewhere: Entry[]): Signals {
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = tabs.map(({ chat }) => chat.subscribe(listener));
      return () => stops.forEach((stop) => stop());
    },
    [tabs],
  );
  // Text, so that streaming an answer does not redraw the sidebar.
  const entries = useSyncExternalStore(subscribe, () =>
    JSON.stringify(
      [
        ...elsewhere.filter(([id]) => !tabs.some(({ chat }) => chat.id === id && chat.isOurs)),
        ...tabs.flatMap(({ key, chat, projectPath }): Entry[] => {
        const { kind } = chatStatus(chat.getSnapshot());
        if (kind !== "ready") return [[chat.id, projectPath, kind]];
        return unread.includes(key) ? [[chat.id, projectPath, "news"]] : [];
        }),
      ],
    ),
  );
  return useMemo(() => collectSignals(JSON.parse(entries) as Entry[]), [entries]);
}

export const modeLabel = (mode: AccountMode) =>
  mode.kind === "auto" ? t("Otomatik") : t("Hesap {0}", mode.number);

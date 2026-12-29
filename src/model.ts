import { amountOf, locale, t, tr } from "./i18n";

export type UsageWindow = { pct: number | null; resetsAt: string | null };

export type Account = {
  number: number;
  label: string;
  email: string;
  alias: string | null;
  plan: string | null;
  active: boolean;
  disabled: boolean;
  usageStatus: string;
  /** Why the use could not be read just now. */
  usageError: string | null;
  /** When the use was read, if it is an earlier reading. */
  usageFrom: string | null;
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
};

export type Session = {
  id: string;
  cwd: string;
  project: string;
  title: string | null;
  modifiedMs: number;
  missing: boolean;
};

export type SearchHit = Omit<Session, "modifiedMs" | "missing"> & {
  /** Identifies the message within its conversation. */
  uuid: string | null;
  role: "user" | "assistant";
  timestamp: string;
  before: string;
  matched: string;
  after: string;
};

export type AccountMode = { kind: "auto" } | { kind: "pinned"; number: number };

/** What the user changed about a project; it only affects CSwitchDeck. */
export type ProjectLook = {
  name?: string;
  icon?: string;
  /** Folder for new chats, such as after the project has moved. */
  folder?: string;
  /** Taken off the list, with its sessions. */
  removed?: boolean;
};
export type Looks = Record<string, ProjectLook>;

export type Project = { path: string; name: string; sessions: Session[] };

export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

/** Project by session, for those that the user put under another one. */
export type Moved = Record<string, string>;

/**
 * Puts sessions under the project they belong to for the user: the one they
 * were moved to, or the one that was pointed at their folder. Leaves out those
 * of removed projects.
 */
export function underProjects<T extends { id: string; project: string }>(
  sessions: T[],
  looks: Looks,
  moved: Moved = {},
): T[] {
  const owners = new Map(
    Object.entries(looks).flatMap(([path, { folder }]) => (folder ? [[folder, path]] : [])),
  );
  return sessions
    .map((session) => {
      const project = moved[session.id] ?? owners.get(session.project);
      return project === undefined ? session : { ...session, project };
    })
    .filter(({ project }) => !looks[project]?.removed);
}

/** Projects by latest activity, then added folders that have no sessions yet. */
export function groupByProject(sessions: Session[], added: string[], looks: Looks = {}): Project[] {
  const projects = new Map<string, Project>();
  const ensure = (path: string) => {
    let project = projects.get(path);
    if (!project) {
      project = { path, name: looks[path]?.name ?? baseName(path), sessions: [] };
      projects.set(path, project);
    }
    return project;
  };
  for (const session of [...sessions].sort((a, b) => b.modifiedMs - a.modifiedMs)) {
    ensure(session.project).sessions.push(session);
  }
  added.filter((path) => !looks[path]?.removed).forEach(ensure);
  return [...projects.values()];
}

/** A reading whose window has already reset no longer describes the account. */
export function usagePercent(window: UsageWindow | null, now: number): number | null {
  if (!window || window.pct === null) return null;
  if (window.resetsAt && Date.parse(window.resetsAt) <= now) return null;
  return Math.round(window.pct);
}

/**
 * Use of all accounts together in one window: 100 means that every one is full.
 * Accounts without a current reading are left out, and `known` says how many
 * count. Each weighs the same, because their real sizes are not reported.
 */
export function totalUsage(
  accounts: Account[],
  window: "fiveHour" | "sevenDay",
  now: number,
) {
  const readings = accounts.flatMap((account) => usagePercent(account[window], now) ?? []);
  const sum = readings.reduce((total, percent) => total + Math.min(percent, 100), 0);
  return {
    percent: readings.length > 0 ? Math.round(sum / readings.length) : null,
    known: readings.length,
  };
}

export function timeAgo(then: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - then) / 60_000);
  if (minutes < 1) return t("şimdi");
  if (minutes < 60) return amountOf(minutes, "minute", "long");
  if (minutes < 24 * 60) return amountOf(Math.floor(minutes / 60), "hour", "long");
  return amountOf(Math.floor(minutes / (24 * 60)), "day", "long");
}

/** Turkish-aware search over titles and project names; keeps matching sessions only. */
export function filterProjects(projects: Project[], query: string): Project[] {
  const needle = query.trim().toLocaleLowerCase(locale());
  if (!needle) return projects;
  const matches = (text: string) => text.toLocaleLowerCase(locale()).includes(needle);
  return projects.flatMap((project) => {
    if (matches(project.name)) return [project];
    const sessions = project.sessions.filter((session) => matches(session.title ?? session.id));
    return sessions.length > 0 ? [{ ...project, sessions }] : [];
  });
}

/**
 * The lasting order of projects: once placed, one moves only when dragged. New
 * ones go on top, those with a recognised language first.
 */
export function placeNew(order: string[], paths: string[], kinds: Record<string, string>) {
  const unplaced = paths.filter((path) => !order.includes(path));
  if (unplaced.length === 0) return order;
  return [...unplaced.sort((a, b) => Number(b in kinds) - Number(a in kinds)), ...order];
}

/** Puts `moved` right before or after `target`. */
export function moveTo(order: string[], moved: string, target: string, after: boolean): string[] {
  if (moved === target || !order.includes(moved) || !order.includes(target)) return order;
  const next = order.filter((path) => path !== moved);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, moved);
  return next;
}

/** Set while an account is at a limit; `until` is null when the reset time is unknown. */
export function blocked(account: Account, now: number): { until: string | null } | null {
  const full = [account.fiveHour, account.sevenDay].filter(
    (window) => (usagePercent(window, now) ?? 0) >= 100,
  );
  if (full.length === 0) return null;
  const resets = full.flatMap((window) => (window?.resetsAt ? [window.resetsAt] : []));
  if (resets.length < full.length) return { until: null };
  return { until: resets.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null };
}

/** Tells why the use of an account is old or missing; null while it is current. */
export function usageProblem(account: Account): string | null {
  const { usageError, usageFrom } = account;
  // What is wrong then is said elsewhere.
  if (needsLogin(account) || (!usageError && !usageFrom)) return null;
  return [
    usageError && t("Kullanım okunamadı ({0}).", usageError),
    usageFrom && t("Son okunan: {0}", dayClock(Date.parse(usageFrom))),
  ]
    .filter(Boolean)
    .join(" ");
}

/** The accounts as last listed; the use in them always says when it was read. */
export type KnownAccounts = Record<string, Account>;
/** One address can stand for several accounts. */
const accountKey = ({ number, email }: Account) => `${number} ${email}`;

const hasUsage = ({ fiveHour, sevenDay }: Account) => fiveHour !== null || sevenDay !== null;

/** Puts the last known use where the present list has none, or an older one. */
export const withKnownUsage = (accounts: Account[], known: KnownAccounts): Account[] =>
  accounts.map((account) => {
    const last = known[accountKey(account)];
    if (!last?.usageFrom || needsLogin(account)) return account;
    const { usageFrom } = account;
    if (hasUsage(account) && (!usageFrom || Date.parse(usageFrom) >= Date.parse(last.usageFrom))) {
      return account;
    }
    const { fiveHour, sevenDay } = last;
    return { ...account, fiveHour, sevenDay, usageFrom: last.usageFrom };
  });

export const toKnown = (accounts: Account[], now: number): KnownAccounts =>
  Object.fromEntries(
    accounts.map((account) => [
      accountKey(account),
      hasUsage(account) ? { ...account, usageFrom: account.usageFrom ?? new Date(now).toISOString() } : account,
    ]),
  );

export const fromKnown = (known: KnownAccounts): Account[] =>
  Object.values(known).toSorted((a, b) => a.number - b.number);

/** Its sign-in has ended, or there never was one. */
export const needsLogin = ({ usageStatus }: Account) =>
  usageStatus === "relogin_required" || usageStatus === "no_credentials";

/**
 * When the account can be used again: 0 when it can now, infinity when nobody
 * says, and null when the user has to do something first.
 */
export function freeAt(account: Account, now: number): number | null {
  if (account.disabled || needsLogin(account)) return null;
  const limit = blocked(account, now);
  if (!limit) return 0;
  return limit.until ? Date.parse(limit.until) : Infinity;
}

/** The account that can be used first; the active one before its equals. */
export function nextFree(accounts: Account[], now: number) {
  return (
    accounts
      .flatMap((account) => {
        const at = freeAt(account, now);
        return at === null ? [] : [{ account, at }];
      })
      .toSorted((a, b) =>
        a.at === b.at ? Number(b.account.active) - Number(a.account.active) : a.at < b.at ? -1 : 1,
      )[0] ?? null
  );
}

/** A turn that a limit ended, and when that limit is over, if that was said. */
/** `since` is when the turn began that it ended at `at`. */
export type LimitHit = { since: number; at: number; until: number | null };

/** Some time is left for the servers to notice too. */
const AFTER_RESET_MS = 30_000;

/**
 * Whether the limit is over, or another account took the place of the full one.
 * A limit that was hit after its own end would be hit again at once.
 */
export const mayGoOn = ({ since, at, until }: LimitHit, now: number, switchedAt: number | null) =>
  (until !== null && until > at && now >= until + AFTER_RESET_MS) || (switchedAt !== null && switchedAt > since);

export const dayClock = (at: number) =>
  new Date(at).toLocaleString(locale(), { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** Same letters, whatever the case or the dot on the i; keeps the length. */
export const fold = (text: string) =>
  Array.from(text, (char) => {
    if ("Iİı".includes(char)) return "i";
    const lower = char.toLowerCase();
    return lower.length === char.length ? lower : char;
  }).join("");

export const compactNumber = (value: number) =>
  value
    .toLocaleString(locale(), { notation: "compact", maximumFractionDigits: 0 })
    .replace(/\s/g, "");

export const EFFORT_LABELS: Record<string, string> = {
  low: tr("Düşük"),
  medium: tr("Orta"),
  high: tr("Yüksek"),
  xhigh: tr("Çok yüksek"),
  max: tr("En yüksek"),
};

export function elapsed(from: number, to: number) {
  const seconds = Math.max(0, Math.round((to - from) / 1000));
  if (seconds < 60) return amountOf(seconds, "second", "short");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${amountOf(minutes, "minute", "short")} ${amountOf(seconds % 60, "second", "short")}`
    : `${amountOf(Math.floor(minutes / 60), "hour", "short")} ${amountOf(minutes % 60, "minute", "short")}`;
}

/** With tenths while that still says something. */
export const shortTime = (ms: number) =>
  ms < 10_000
    ? amountOf(ms / 1000, "second", "short")
    : elapsed(0, ms);

export const dollars = (amount: number) =>
  `$${amount.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: amount < 0.1 ? 3 : 2 })}`;

export const clock = (at: number) =>
  new Date(at).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });

/** `claude-opus-5-6-20261201` as "Opus 5.6". */
export function modelName(id: string): string {
  const [, family, version] = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-|\[|$)/.exec(id) ?? [];
  if (!family || !version) return id;
  return `${family[0]?.toUpperCase()}${family.slice(1)} ${version.replace("-", ".")}`;
}

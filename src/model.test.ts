import { describe, expect, it } from "vitest";
import { withScratch } from "./scratch";
import {
  baseName,
  blocked,
  filterProjects,
  fold,
  moveTo,
  placeNew,
  groupByProject,
  mayGoOn,
  nextFree,
  timeAgo,
  totalUsage,
  underProjects,
  usagePercent,
  usageProblem,
  fromKnown,
  toKnown,
  withKnownUsage,
  type Looks,
  type Account,
  type Session,
} from "./model";

const session = (id: string, project: string, modifiedMs: number): Session => ({
  id,
  cwd: project,
  project,
  title: null,
  modifiedMs,
  missing: false,
});

describe("groupByProject", () => {
  it("orders projects and sessions by latest activity and appends empty folders", () => {
    const projects = groupByProject(
      [session("old", "/w/a", 1), session("b", "/w/b", 2), session("new", "/w/a", 3)],
      ["/w/c", "/w/b"],
    );
    expect(projects.map((p) => [p.name, p.sessions.map((s) => s.id)])).toEqual([
      ["a", ["new", "old"]],
      ["b", ["b"]],
      ["c", []],
    ]);
  });
});

describe("usagePercent", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  it("rounds a current reading", () => {
    expect(usagePercent({ pct: 42.6, resetsAt: "2026-01-01T13:00:00Z" }, now)).toBe(43);
  });
  it("is unknown once the window has reset, or without a reading", () => {
    expect(usagePercent({ pct: 100, resetsAt: "2026-01-01T11:00:00Z" }, now)).toBeNull();
    expect(usagePercent({ pct: null, resetsAt: null }, now)).toBeNull();
    expect(usagePercent(null, now)).toBeNull();
  });
});

it("names folders on every platform", () => {
  expect(baseName("/w/app/")).toBe("app");
  expect(baseName("C:\\work\\app")).toBe("app");
});

it("describes elapsed time", () => {
  expect(timeAgo(0, 30_000)).toBe("şimdi");
  expect(timeAgo(0, 5 * 60_000)).toBe("5 dakika");
  expect(timeAgo(0, 3 * 3_600_000)).toBe("3 saat");
  expect(timeAgo(0, 49 * 3_600_000)).toBe("2 gün");
});

it("searches titles and project names with Turkish casing", () => {
  const titled = { ...session("s1", "/w/a", 1), title: "Işık ayarı" };
  const projects = groupByProject([titled, session("s2", "/w/a", 2), session("s3", "/w/b", 3)], []);
  expect(filterProjects(projects, "IŞIK").map((p) => p.sessions.map((s) => s.id))).toEqual([["s1"]]);
  expect(filterProjects(projects, "b").map((p) => p.name)).toEqual(["b"]);
  expect(filterProjects(projects, " ")).toBe(projects);
});

it("reports the latest reset among exhausted windows", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const account: Account = {
    number: 1,
    label: "a",
    email: "a@example.com",
    alias: null,
    plan: null,
    active: true,
    disabled: false,
    usageStatus: "ok",
    usageError: null,
    usageFrom: null,
    fiveHour: { pct: 100, resetsAt: "2026-01-01T13:00:00Z" },
    sevenDay: { pct: 40, resetsAt: "2026-01-03T00:00:00Z" },
  };
  expect(blocked(account, now)).toEqual({ until: "2026-01-01T13:00:00Z" });
  const weekly = { ...account, sevenDay: { pct: 100, resetsAt: "2026-01-03T00:00:00Z" } };
  expect(blocked(weekly, now)).toEqual({ until: "2026-01-03T00:00:00Z" });
  expect(blocked({ ...account, fiveHour: null }, now)).toBeNull();
  const unknown = { ...account, fiveHour: { pct: 100, resetsAt: null } };
  expect(blocked(unknown, now)).toEqual({ until: null });
});

it("folds text without changing its length", () => {
  expect(fold("IŞIK İi ı")).toBe("işik ii i");
  expect(fold("a😀İ")).toHaveLength("a😀İ".length);
});

it("places new projects on top, with an icon first, and leaves the rest", () => {
  const kinds = { b: "python", d: "rust" };
  expect(placeNew([], ["a", "b", "c", "d"], kinds)).toEqual(["b", "d", "a", "c"]);
  expect(placeNew(["a", "b"], ["b", "a", "d"], kinds)).toEqual(["d", "a", "b"]);
});

it("moves a dragged project into the gap it was dropped in", () => {
  expect(moveTo(["a", "b", "c"], "a", "c", true)).toEqual(["b", "c", "a"]);
  expect(moveTo(["a", "b", "c"], "a", "c", false)).toEqual(["b", "a", "c"]);
  expect(moveTo(["a", "b", "c"], "c", "a", false)).toEqual(["c", "a", "b"]);
  expect(moveTo(["a", "b"], "x", "a", false)).toEqual(["a", "b"]);
  expect(moveTo(["a", "b"], "a", "a", true)).toEqual(["a", "b"]);
});

it("says why the use is old or missing, and nothing while it is current", () => {
  const reading = (usageError: string | null, usageFrom: string | null) =>
    usageProblem({ usageError, usageFrom } as Account);
  expect(reading(null, null)).toBeNull();
  expect(reading("timeout", null)).toBe("Kullanım okunamadı (timeout).");
  const signedOut = { usageStatus: "relogin_required", usageError: null, usageFrom: "2026-01-01T12:00:00Z" };
  expect(usageProblem(signedOut as Account)).toBeNull();
  expect(reading("tls-cert", "2026-01-01T12:00:00Z")).toMatch(/\(tls-cert\)\. Son okunan: .*\d/);
});

it("averages the five-hour use of all accounts with a reading", () => {
  const account = (pct: number | null) =>
    ({
      fiveHour: pct === null ? null : { pct, resetsAt: null },
      sevenDay: { pct: 10, resetsAt: null },
    }) as Account;
  expect(totalUsage([account(100), account(20), account(null)], "fiveHour", 0)).toEqual({
    percent: 60,
    known: 2,
  });
  expect(totalUsage([account(null)], "fiveHour", 0)).toEqual({ percent: null, known: 0 });
  expect(totalUsage([account(null)], "sevenDay", 0)).toEqual({ percent: 10, known: 1 });
});

it("shows a renamed project, with the sessions of its new folder", () => {
  const looks = { "/w/a": { name: "Yeni ad", folder: "/w/b" } };
  const sessions = underProjects([session("1", "/w/a", 1), session("2", "/w/b", 2)], looks);
  const projects = groupByProject(sessions, [], looks);
  expect(projects.map(({ path, name }) => [path, name])).toEqual([["/w/a", "Yeni ad"]]);
  expect(projects[0]?.sessions).toHaveLength(2);
});

it("moves a session to another project and leaves out removed ones", () => {
  const all = [session("1", "/w/a", 1), session("2", "/w/a", 2), session("3", "/w/c", 3)];
  const looks = { "/w/c": { removed: true } };
  const placed = underProjects(all, looks, { "1": "/w/b" });
  expect(placed.map(({ id, project }) => [id, project])).toEqual([
    ["1", "/w/b"],
    ["2", "/w/a"],
  ]);
  const paths = groupByProject(placed, ["/w/c", "/w/d"], looks).map(({ path }) => path);
  expect(paths).toEqual(["/w/a", "/w/b", "/w/d"]);
});

it("lists the place for chats without a project under its own name", () => {
  const named = (looks: Looks) => groupByProject([], ["/h/CSwitchDeck"], withScratch(looks, "/h/CSwitchDeck"))[0]?.name;
  expect(named({})).toBe("Projesiz");
  expect(named({ "/h/CSwitchDeck": { name: "Deneme" } })).toBe("Deneme");
});

const holder = (number: number, change: Partial<Account> = {}): Account => ({
  number,
  label: `a${number}`,
  email: `a${number}@example.com`,
  alias: null,
  plan: null,
  active: false,
  disabled: false,
  usageStatus: "ok",
  usageError: null,
  usageFrom: null,
  fiveHour: null,
  sevenDay: null,
  ...change,
});
const fullUntil = (at: number) => ({ pct: 100, resetsAt: new Date(at).toISOString() });

it("finds the account that can be used first", () => {
  const late = holder(1, { active: true, fiveHour: fullUntil(5000), sevenDay: fullUntil(9000) });
  const soon = holder(2, { fiveHour: fullUntil(7000) });
  const out = holder(3, { usageStatus: "relogin_required" });
  const paused = holder(4, { disabled: true });
  expect(nextFree([late, soon, out, paused], 1000)).toEqual({ account: soon, at: 7000 });
  expect(nextFree([late, soon, holder(5)], 1000)?.at).toBe(0);
  expect(nextFree([out, paused], 1000)).toBeNull();
});

it("goes on after a limit only once there is something to go on with", () => {
  const limit = { since: 800, at: 1000, until: 100_000 };
  expect(mayGoOn(limit, 100_000, null)).toBe(false);
  expect(mayGoOn(limit, 130_000, null)).toBe(true);
  expect(mayGoOn(limit, 2000, 500)).toBe(false);
  expect(mayGoOn(limit, 2000, 1500)).toBe(true);
  // The switch came while the turn ran, so that turn still used the full account.
  expect(mayGoOn(limit, 2000, 900)).toBe(true);
  expect(mayGoOn({ ...limit, until: null }, 1e12, null)).toBe(false);
  // Otherwise each refusal would lead to the next.
  expect(mayGoOn({ ...limit, until: 900 }, 1e12, null)).toBe(false);
});

it("keeps the last known use for when there is none", () => {
  const at = Date.parse("2026-01-01T12:00:00Z");
  const account = (number: number, pct: number | null, rest: Partial<Account> = {}) =>
    ({ number, email: `${number}@example.com`, usageStatus: "ok", usageError: null, usageFrom: null,
      fiveHour: pct === null ? null : { pct, resetsAt: null }, sevenDay: null, ...rest }) as Account;
  const known = toKnown([account(2, 20), account(1, 10), account(3, null)], at);
  expect(fromKnown(known).map(({ number }) => number)).toEqual([1, 2, 3]);
  const read = (now: Account) => withKnownUsage([now], known)[0];
  expect(read(account(1, null))).toMatchObject({ fiveHour: { pct: 10 }, usageFrom: "2026-01-01T12:00:00.000Z" });
  expect(read(account(1, 50))).toMatchObject({ fiveHour: { pct: 50 }, usageFrom: null });
  expect(read(account(1, 5, { usageFrom: "2026-01-01T11:00:00Z" }))).toMatchObject({ fiveHour: { pct: 10 } });
  expect(read(account(1, 15, { usageFrom: "2026-01-01T13:00:00Z" }))).toMatchObject({ fiveHour: { pct: 15 } });
  expect(read(account(1, null, { usageStatus: "relogin_required" }))?.fiveHour).toBeNull();
  expect(read(account(3, null))?.usageFrom).toBeNull();
  // Stored again without a new reading, it keeps its time.
  expect(toKnown(withKnownUsage([account(1, null)], known), at + 9e6)["1 1@example.com"]?.usageFrom).toBe("2026-01-01T12:00:00.000Z");
});

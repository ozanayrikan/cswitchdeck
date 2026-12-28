import { t, tr } from "./i18n";
import { useSyncExternalStore } from "react";
import * as api from "./api";

/** Pages of the browser panel, by the id of the chat's browser. */
export type Page = {
  url: string;
  loading: boolean;
  /** Its view was made, so it can be shown. */
  exists: boolean;
};

const pages = new Map<string, Page>();
const listeners = new Set<() => void>();
const LOAD_MS = 15_000;

function set(id: string, page: Page | null) {
  if (page) pages.set(id, page);
  else pages.delete(id);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const usePage = (id: string) =>
  useSyncExternalStore(subscribe, () => pages.get(id) ?? null);

/** Chats that are gone; what still comes in for them is dropped. */
const closed = new Set<string>();
/** How many pages have begun to show; tells a new page from the end of the last one. */
const begun = new Map<string, number>();

let listening: Promise<unknown> | null = null;
const listen = () =>
  (listening ??= api.onBrowser(({ id, url, loading }) => {
    if (closed.has(id)) return;
    if (loading) begun.set(id, (begun.get(id) ?? 0) + 1);
    set(id, { url, loading, exists: true });
  }));

/** Calls about one page, one after the other: they may overtake each other otherwise. */
const lines = new Map<string, Promise<unknown>>();
function inLine<T>(id: string, work: () => Promise<T>): Promise<T> {
  const next = (lines.get(id) ?? Promise.resolve()).then(work);
  lines.set(
    id,
    next.catch(() => {}), // Whoever asked for it gets the failure.
  );
  return next;
}

export const placePage = (id: string, bounds: api.Bounds | null) =>
  inLine(id, async () => {
    if (!closed.has(id)) await api.browserPlace(id, bounds);
  });

/** What the user or an agent typed, as an address. */
export function toAddress(text: string): string {
  const typed = text.trim();
  if (typed === "about:blank") return typed;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(typed)) return typed;
  if (/^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(typed)) return `http://${typed}`;
  if (/^[^\s/]+\.[^\s/]+/.test(typed)) return `https://${typed}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(typed)}`;
}

/** Resolves to false when no new page is there after a while. */
const loaded = (id: string, before: number) =>
  new Promise<boolean>((resolve) => {
    const finish = (done: boolean) => {
      clearTimeout(timer);
      listeners.delete(check);
      resolve(done);
    };
    const check = () => {
      const page = pages.get(id);
      if (!page) finish(false);
      else if (!page.loading && (begun.get(id) ?? 0) > before) finish(true);
    };
    const timer = setTimeout(() => {
      finish(false);
      const page = pages.get(id);
      if (page) set(id, { ...page, loading: false });
    }, LOAD_MS);
    listeners.add(check);
    // A quick page is there already.
    check();
  });

const NOT_LOADED = tr("Sayfa 15 saniyede yüklenmedi. Adres ya da sunucu yanıt vermiyor olabilir.");

export async function openPage(id: string, text: string): Promise<void> {
  const url = toAddress(text);
  await listen();
  const { loading } = await inLine(id, async () => {
    if (closed.has(id)) throw new Error(t("Sohbet kapandı."));
    const before = pages.get(id);
    // Moving within a page loads nothing.
    const [address, part] = url.split("#", 2);
    const within = part !== undefined && before?.url.split("#", 1)[0] === address;
    const count = begun.get(id) ?? 0;
    set(id, { url, loading: !within, exists: before?.exists ?? false });
    try {
      await api.browserOpen(id, url);
    } catch (reason) {
      set(id, before ?? null);
      throw reason;
    }
    const page = pages.get(id);
    if (page) set(id, { ...page, exists: true });
    // In an object, as the promise itself would hold up the line until the page is there.
    return { loading: within ? null : loaded(id, count) };
  });
  if (loading && !(await loading)) throw new Error(t(NOT_LOADED));
}

/** Pages that an agent wrote; they have no address to load them from again. */
const written = new Map<string, string>();

export async function showPage(id: string, html: string): Promise<void> {
  await openPage(id, "about:blank");
  written.set(id, html);
  await runInPage(
    id,
    `document.open(); document.write(${JSON.stringify(html)}); document.close();`,
  );
}

export async function reloadPage(id: string): Promise<void> {
  const html = pages.get(id)?.url.startsWith("about:blank") ? written.get(id) : undefined;
  if (html !== undefined) await showPage(id, html);
  else await runInPage(id, "location.reload()");
}

export async function closePage(id: string) {
  closed.add(id);
  written.delete(id);
  if (!pages.has(id)) return;
  set(id, null);
  // After an opening that is under way, or it would be left behind.
  await inLine(id, () => api.browserClose(id));
}

/** Runs the body of a function in the page and gives back what it returns. */
export async function runInPage(id: string, body: string): Promise<unknown> {
  const answer = await api.browserRun(
    id,
    `(() => { try { return { value: (() => { ${body}\n })() ?? null }; } catch (e) { return { error: String(e) }; } })()`,
  );
  const result = (answer ? JSON.parse(answer) : null) as { value?: unknown; error?: string } | null;
  if (!result) throw new Error(t("Sayfa yanıt vermedi."));
  if (result.error !== undefined) throw new Error(result.error);
  return result.value;
}

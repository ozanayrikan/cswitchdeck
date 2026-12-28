import { beforeEach, expect, it, vi } from "vitest";
import * as api from "./api";
import { closePage, openPage, placePage, toAddress } from "./browser";

vi.mock("./api");
let news: Parameters<typeof api.onBrowser>[0];
beforeEach(() => {
  vi.mocked(api.onBrowser).mockImplementation((handle) => {
    news = handle;
    return Promise.resolve(() => {});
  });
  for (const call of [api.browserOpen, api.browserClose, api.browserPlace]) {
    vi.mocked(call).mockReset().mockResolvedValue();
  }
});
const flush = () => new Promise((resolve) => setTimeout(resolve));

it("turns what is typed into an address", () => {
  expect(toAddress(" https://a.b/c ")).toBe("https://a.b/c");
  expect(toAddress("localhost:3000/x")).toBe("http://localhost:3000/x");
  expect(toAddress("example.com")).toBe("https://example.com");
  expect(toAddress("hava durumu")).toBe("https://duckduckgo.com/?q=hava%20durumu");
});

it("waits for the new page, not for the end of the one before", async () => {
  let done = false;
  const opening = openPage("a", "https://a.b").then(() => (done = true));
  await flush();
  news({ id: "a", url: "https://old", loading: false });
  await flush();
  expect(done).toBe(false);
  // It can be shown while it loads.
  await placePage("a", null);
  news({ id: "a", url: "https://a.b", loading: true });
  news({ id: "a", url: "https://a.b", loading: false });
  await opening;
});

it("closes a page that was still being made", async () => {
  let made = () => {};
  vi.mocked(api.browserOpen).mockReturnValue(new Promise((resolve) => (made = resolve)));
  const opening = openPage("b", "https://a.b").catch((reason: Error) => reason.message);
  await flush();
  const closing = closePage("b");
  await flush();
  expect(api.browserClose).not.toHaveBeenCalled();
  made();
  await closing;
  expect(api.browserClose).toHaveBeenCalledWith("b");
  await expect(openPage("b", "https://a.b")).rejects.toThrow();
  void opening;
});

it("says so when nothing answers", async () => {
  vi.useFakeTimers();
  try {
    const opening = openPage("c", "localhost:1").catch((reason: Error) => reason.message);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await opening).toMatch(/yüklenmedi/);
  } finally {
    vi.useRealTimers();
  }
});

it("notices a page that was there before the call came back", async () => {
  vi.mocked(api.browserOpen).mockImplementation((id, url) => {
    news({ id, url, loading: true });
    news({ id, url, loading: false });
    return Promise.resolve();
  });
  await openPage("d", "https://a.b");
});

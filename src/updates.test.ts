import { beforeEach, expect, it, vi } from "vitest";
import { ask } from "@tauri-apps/plugin-dialog";
import * as api from "./api";
import { Updates, type UpdateState } from "./updates";

vi.mock("./api");
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.checkUpdate).mockResolvedValue("0.2.0");
  vi.mocked(api.openWork).mockResolvedValue({ running: 0, waiting: 0 });
});

async function found() {
  const updates = new Updates();
  const seen: UpdateState[] = [];
  await updates.check();
  updates.subscribe(() => seen.push(updates.get()));
  return { updates, seen };
}

it("says whether there is a newer version, or why it does not know", async () => {
  expect((await found()).updates.get()).toEqual({ kind: "found", version: "0.2.0" });
  vi.mocked(api.checkUpdate).mockResolvedValue(null);
  const { updates } = await found();
  expect(updates.get()).toEqual({ kind: "newest" });
  vi.mocked(api.checkUpdate).mockRejectedValue("no net");
  await updates.check();
  expect(updates.get()).toEqual({ kind: "failed", problem: "no net" });
});

it("looks again whether what it found is still the newest", async () => {
  const { updates } = await found();
  vi.mocked(api.checkUpdate).mockResolvedValue("0.3.0");
  await updates.check();
  expect(updates.get()).toEqual({ kind: "found", version: "0.3.0" });
});

it("fetches it, tells how far it is, and installs it once", async () => {
  vi.mocked(api.downloadUpdate).mockImplementation(async (onProgress) => {
    onProgress({ done: 5, total: null });
    onProgress({ done: 5, total: 20 });
  });
  const { updates, seen } = await found();
  await Promise.all([updates.update(), updates.update(), updates.check()]);
  expect(seen.map((state) => (state.kind === "loading" ? state.share : state.kind))).toEqual([
    null, null, 0.25, "installing",
  ]);
  expect(api.checkUpdate).toHaveBeenCalledTimes(1);
  expect(api.installUpdate).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
});

it("can be tried again after a failure", async () => {
  vi.mocked(api.downloadUpdate).mockRejectedValueOnce("cut off");
  const { updates } = await found();
  await updates.update();
  expect(updates.get()).toEqual({ kind: "found", version: "0.2.0", problem: "cut off" });
  vi.mocked(api.installUpdate).mockRejectedValueOnce("no room");
  await updates.update();
  expect(updates.get()).toEqual({ kind: "found", version: "0.2.0", problem: "no room" });
  await updates.update();
  expect(api.downloadUpdate).toHaveBeenCalledTimes(3);
  expect(api.installUpdate).toHaveBeenCalledTimes(2);
});

it("asks before it ends work, and keeps the package when the user waits", async () => {
  vi.mocked(api.openWork).mockResolvedValue({ running: 1, waiting: 0 });
  vi.mocked(ask).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { updates } = await found();
  await updates.update();
  expect(api.installUpdate).not.toHaveBeenCalled();
  expect(updates.get()).toEqual({ kind: "ready", version: "0.2.0" });
  await updates.update();
  expect(api.downloadUpdate).toHaveBeenCalledTimes(1);
  expect(api.installUpdate).toHaveBeenCalledTimes(1);
});

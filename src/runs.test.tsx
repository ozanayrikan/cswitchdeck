import { Terminal } from "@xterm/xterm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "./api";
import { Markdown } from "./Markdown";
import { PlaceContext, RunsContext } from "./RunOutput";
import { Runs } from "./runs";
import { readScreen } from "./screenText";

vi.mock("./api");
vi.stubGlobal("document", { createElement: () => ({ isConnected: true }) });

type Send = (output: string | { exit: number | null }) => void;
const started: { command: string; chat: string; send: Send }[] = [];
const opened: string[] = [];
const typed: string[] = [];
const create = () =>
  new Runs(
    "chat",
    () => "/w",
    () => opened.push("terminal"),
    (command) => typed.push(command),
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  [started, opened, typed].forEach((list) => (list.length = 0));
  vi.stubGlobal("navigator", { userAgent: "Macintosh" });
  vi.mocked(api.openTerminal).mockImplementation((_, _cols, _rows, onOutput, run) => {
    const send: Send = (output) =>
      onOutput(
        typeof output === "string"
          ? (new TextEncoder().encode(output).buffer as ArrayBuffer)
          : output,
      );
    started.push({ command: run?.command ?? "", chat: run?.chat ?? "", send });
    return Promise.resolve(`t${started.length}`);
  });
  vi.mocked(api.stopTerminal).mockResolvedValue();
  vi.mocked(api.closeTerminal).mockResolvedValue();
  vi.mocked(api.closeRuns).mockResolvedValue();
});
afterEach(() => vi.useRealTimers());

const settle = (ms = 200) => vi.advanceTimersByTimeAsync(ms);
const screen = async (text: string, cols = 20) => {
  vi.useRealTimers();
  const terminal = new Terminal({ cols, rows: 5 });
  await new Promise<void>((resolve) => terminal.write(text, resolve));
  return (most = 100) => readScreen(terminal.buffer.active, most);
};

it("shows the output below the message and leaves the panel closed", async () => {
  const runs = create();
  runs.start("m1/0", "npm test");
  started[0]?.send("ok 1\r\n");
  await settle();
  expect(started[0]).toMatchObject({ command: "npm test", chat: "chat" });
  expect(runs.find("m1/0", "npm test")?.get()).toMatchObject({ state: "running", text: "ok 1" });
  started[0]?.send("ok 2\r\n");
  started[0]?.send({ exit: 0 });
  await settle();
  expect(runs.find("m1/0", "npm test")?.get()).toMatchObject({ state: "done", text: "ok 1\nok 2" });
  expect(opened).toEqual([]);
});

it("tells a failure from a stop", async () => {
  const runs = create();
  runs.start("a", "x");
  started[0]?.send({ exit: 3 });
  runs.start("b", "x");
  await settle();
  void runs.find("b", "x")?.stop();
  await settle();
  expect(api.stopTerminal).toHaveBeenCalledWith("t2", false);
  expect(runs.find("b", "x")?.get().stopping).toBe(true);
  void runs.find("b", "x")?.stop();
  await settle(1500);
  expect(api.stopTerminal).toHaveBeenCalledTimes(1);
  void runs.find("b", "x")?.stop();
  await settle();
  expect(api.stopTerminal).toHaveBeenLastCalledWith("t2", true);
  started[1]?.send({ exit: 130 });
  await settle();
  expect(runs.find("a", "x")?.get()).toMatchObject({ state: "failed", code: 3 });
  expect(runs.find("b", "x")?.get().state).toBe("stopped");
});

it("says why a command could not start", async () => {
  vi.mocked(api.openTerminal).mockRejectedValue("bozuk");
  const runs = create();
  runs.start("a", "x");
  await settle();
  expect(runs.find("a", "x")?.get()).toMatchObject({ state: "failed", code: null, text: "bozuk" });
});

it("replaces an earlier run of the same command only, and never runs it twice at once", async () => {
  const runs = create();
  runs.start("a", "x");
  runs.start("a", "x");
  runs.start("a", "y");
  expect(started).toHaveLength(2);
  const first = runs.find("a", "x");
  started[0]?.send({ exit: 0 });
  await settle();
  runs.start("a", "x");
  expect(runs.get().runs.map(({ command }) => command)).toEqual(["x", "y"]);
  expect(runs.find("a", "x")).not.toBe(first);
});

it("goes on in the terminal panel with the same program", async () => {
  const runs = create();
  runs.start("a", "x");
  const run = runs.find("a", "x");
  if (!run) throw new Error("no run");
  run.shell.focus = () => {};
  runs.open(run);
  expect(opened).toEqual(["terminal"]);
  expect(runs.get().opened).toBe(run);
  expect(started).toHaveLength(1);
  started[0]?.send({ exit: 0 });
  await settle();
  expect(runs.get().opened).toBe(run);
  runs.remove(run);
  expect(runs.get()).toEqual({ runs: [], opened: null });
});

it("notices a question that nobody answers", async () => {
  const runs = create();
  runs.start("a", "x");
  const waits = () => runs.find("a", "x")?.get().waits;
  started[0]?.send("Password:");
  await settle(1000);
  expect(waits()).toBe(false);
  await settle(1500);
  expect(waits()).toBe(true);
  started[0]?.send("\r\nthanks\r\n");
  await settle(3000);
  expect(waits()).toBe(false);
});

it("ends everything with the chat", async () => {
  const runs = create();
  await runs.close();
  expect(api.closeRuns).not.toHaveBeenCalled();
  runs.start("a", "x");
  await runs.close();
  expect(api.closeTerminal).toHaveBeenCalledWith("t1");
  expect(api.closeRuns).toHaveBeenCalledWith("chat");
});

it("forgets what a command left even if its output was dismissed", async () => {
  const runs = create();
  runs.start("a", "export TOKEN=1");
  started[0]?.send({ exit: 0 });
  await settle();
  const run = runs.find("a", "export TOKEN=1");
  if (run) runs.remove(run);
  await runs.close();
  expect(api.closeRuns).toHaveBeenCalledWith("chat");
});

it("moves with its message, and ends when that is gone", async () => {
  const runs = create();
  runs.start("old/0", "x");
  runs.start("gone/0", "y");
  await settle();
  runs.rehome((place) => (place === "old/0" ? "new/0" : null));
  await settle();
  expect(runs.find("new/0", "x")?.get().state).toBe("running");
  expect(runs.get().runs).toHaveLength(1);
  expect(api.closeTerminal).toHaveBeenCalledWith("t2");
  expect(api.closeTerminal).toHaveBeenCalledTimes(1);
  expect(runs.isBusy()).toBe(true);
});

it("types into the terminal panel on Windows", () => {
  vi.stubGlobal("navigator", { userAgent: "Windows NT 10.0" });
  create().start("a", "x");
  expect(typed).toEqual(["x"]);
  expect(started).toEqual([]);
});

it("puts each output below the part of the message it belongs to", async () => {
  const runs = create();
  const text = "Önce:\n\n```sh\nls\n```\n\n- `! pwd`\n- son";
  const show = () =>
    renderToStaticMarkup(
      <RunsContext value={runs}>
        <PlaceContext value="m1">
          <Markdown text={text} />
        </PlaceContext>
      </RunsContext>,
    );
  expect(show()).not.toContain("run-out");
  runs.start("m1/1", "ls");
  runs.start("m1/2/0", "pwd");
  started[0]?.send("dosya\r\n");
  started[1]?.send("/w\r\n");
  started[1]?.send({ exit: 2 });
  await settle();
  const page = show();
  expect(page.match(/class="run-out"/g)).toHaveLength(2);
  expect(page.indexOf("dosya")).toBeLessThan(page.indexOf("pwd"));
  expect(page).toMatch(/>\/w<\/pre>.*son/s);
  expect(page).toContain("çıkış 2");
  expect(page).toContain("Yeniden çalıştır");
  expect(page).toContain("Durdur");
});

it("reads what is on the screen, not what was sent", async () => {
  const read = await screen("10%\r50%\r100%\r\n\x1b[31mred\x1b[0m\r\nold\x1b[1A\r\x1b[2Knew\r\n\n");
  expect(read()).toMatchObject({ text: "100%\nnew\nold", cut: false, whole: false });
});

it("leaves out empty lines around the output, not within it", async () => {
  expect((await screen("\r\n\r\na\r\n\r\nb\r\n\r\n"))().text).toBe("a\n\nb");
});

it("joins lines that were too long for the screen and leaves out the first ones", async () => {
  const long = `${"a".repeat(19)} ${"b".repeat(25)}`;
  const read = await screen(`1\r\n2\r\n${long}\r\n4\r\n`);
  expect(read().text).toBe(`1\n2\n${long}\n4`);
  expect(read(2)).toMatchObject({ text: `${long}\n4`, cut: true });
});

it("knows a program that uses the whole screen", async () => {
  expect((await screen("a\x1b[?1049hvim"))()).toMatchObject({ text: "", whole: true });
});

it.each([
  ["Password:", true],
  ["Go on? [y/N] ", true],
  ["12 files\r\n", false],
  ["Building", false],
])("%j asks: %s", async (text, asks) => {
  expect((await screen(text))().asks).toBe(asks);
});

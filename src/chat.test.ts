import { beforeEach, expect, it, vi } from "vitest";
import * as api from "./api";
import { Chat } from "./chat";
import type { Json } from "./conversation";
import type { Notice } from "./notify";
import { chatStatus } from "./tab";

vi.mock("./api");
vi.mock("./trust", () => ({
  ensureTrusted: () => Promise.resolve(),
  isTrusted: () => Promise.resolve(true),
}));
vi.mock("./catalog", () => ({
  knownCommands: () => [],
  knownModels: () => [],
  knownCompactAt: () => null,
  rememberCommands: () => {},
  rememberModels: () => {},
  rememberHelpers: () => {},
  rememberCompactAt: () => {},
}));

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
});

let atWork = false;
let emit: (event: Json) => void;
/** The process begins on every message it was sent. */
const begin = () => {
  for (const [, message] of vi.mocked(api.sendToSession).mock.calls) {
    if (message.type === "user") emit({ ...message, isReplay: true });
  }
};
const flush = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  vi.resetAllMocks();
  atWork = false;
  vi.mocked(api.sendToSession).mockResolvedValue();
  vi.mocked(api.conversationChanged).mockResolvedValue();
  vi.mocked(api.chatWaits).mockResolvedValue();
  vi.mocked(api.startSession).mockImplementation((_, onEvent) => {
    emit = onEvent;
    return Promise.resolve("p1");
  });
});

function create(id: string | null = null) {
  const notices: Notice[] = [];
  const panels: string[] = [];
  const ids: [string | null, string][] = [];
  const chat = new Chat({
    cwd: "/w",
    mode: { kind: "auto" },
    id,
    worktree: false,
    model: null,
    effort: null,
    onTurnEnd: () => {},
    onNewId: (...change) => ids.push(change),
    onNotice: (notice) => notices.push(notice),
    onPanel: (tab) => panels.push(tab),
    isAtWork: () => atWork,
  });
  return { chat, notices, panels, ids };
}

it("starts one process for messages sent together", async () => {
  const { chat } = create();
  chat.send("a");
  chat.send("b");
  await flush();
  expect(api.startSession).toHaveBeenCalledTimes(1);
  expect(sentTexts()).toEqual(["a", "b"]);
});

it("resumes the conversation after its process ended", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  emit({ type: "system", subtype: "init", session_id: "s1" });
  begin();
  emit({ type: "result", subtype: "success" });
  emit({ type: "process_exit", code: 0, stderr: "" });
  chat.send("b");
  await flush();
  expect(vi.mocked(api.startSession).mock.calls[1]?.[0].resume).toBe("s1");
});

it("announces questions, answers and crashes, but not a stop the user asked for", async () => {
  const { chat, notices } = create();
  chat.send("a");
  await flush();
  begin();
  emit({ type: "control_request", request_id: "r", request: { subtype: "can_use_tool" } });
  emit({ type: "result", subtype: "success" });
  expect(notices).toEqual(["waiting", "done"]);

  chat.send("b");
  await flush();
  begin();
  chat.interrupt();
  emit({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["x"] });
  expect(notices).toEqual(["waiting", "done"]);
  expect(chat.getSnapshot().items.some((item) => item.kind === "notice")).toBe(false);

  chat.send("c");
  await flush();
  emit({ type: "process_exit", code: 1, stderr: "bozuldu" });
  expect(notices).toEqual(["waiting", "done", "failed"]);
});

it("asks before sending a conversation with another account", async () => {
  vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 0 });
  const { chat } = create("s1");
  chat.send("a");
  await flush();
  emit({ type: "process_exit", code: 1, stderr: "use --allow-account-switch" });
  expect(chat.getSnapshot().needsAccountSwitch).toBe(true);
  chat.continueWithThisAccount();
  await flush();
  expect(vi.mocked(api.startSession).mock.calls[1]?.[0].allowAccountSwitch).toBe(true);
});

const sentTexts = () =>
  vi
    .mocked(api.sendToSession)
    .mock.calls.flatMap(([, message]) =>
      message.type === "user" ? [(message.message as Json).content] : [],
    );
const refusal = { type: "process_exit", code: 1, stderr: "use --allow-account-switch" };

it("sends every message again after the account switch, in order", async () => {
  const { chat } = create();
  chat.send("a");
  chat.send("b");
  await flush();
  emit(refusal);
  chat.send("c");
  await flush();
  expect(sentTexts()).toEqual(["a", "b"]);
  void chat.continueWithThisAccount();
  await flush();
  expect(sentTexts()).toEqual(["a", "b", "a", "b", "c"]);
});

it("does not mistake an answer about the flag for a refusal", async () => {
  const { chat, notices } = create();
  chat.send("a");
  await flush();
  emit({ type: "result", subtype: "success", result: "--allow-account-switch nedir" });
  expect(chat.getSnapshot().needsAccountSwitch).toBe(false);
  expect(notices).toEqual(["done"]);
});

it("ignores what a replaced process still reports", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  const old = emit;
  emit({ type: "result", subtype: "error", errors: ["use --allow-account-switch"] });
  void chat.continueWithThisAccount();
  await flush();
  old({ type: "process_exit", code: 1, stderr: "eski" });
  expect(chat.getSnapshot()).toMatchObject({ busy: true, needsAccountSwitch: false });
});

it("starts again when the process ended just before a message", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  emit({ type: "result", subtype: "success" });
  vi.mocked(api.sendToSession).mockRejectedValueOnce("Bu oturum artık çalışmıyor.");
  chat.send("b");
  await flush();
  expect(api.startSession).toHaveBeenCalledTimes(2);
  expect(sentTexts()).toEqual(["a", "b", "b"]);
});

it("stays quiet about a chat that was closed", async () => {
  const { chat, notices } = create();
  chat.send("a");
  await flush();
  await chat.close();
  emit({ type: "result", subtype: "error_during_execution" });
  expect(notices).toEqual([]);
});

it("keeps a stopped turn quiet when the next message is already sent", async () => {
  const { chat, notices } = create();
  chat.send("a");
  await flush();
  chat.interrupt();
  chat.send("b");
  await flush();
  emit({ type: "result", subtype: "error_during_execution" });
  expect(notices).toEqual([]);
});

it("does not send a message that was stopped during startup", async () => {
  const { chat } = create();
  chat.send("a");
  chat.interrupt();
  await flush();
  expect(sentTexts()).toEqual([]);
  expect(chat.getSnapshot().busy).toBe(false);
});

it("refuses requests it does not know instead of leaving them open", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  emit({ type: "control_request", request_id: "r", request: { subtype: "yeni" } });
  expect(vi.mocked(api.sendToSession).mock.lastCall?.[1]).toMatchObject({
    response: { subtype: "error", request_id: "r" },
  });
});

it("counts as working while a background task runs on", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  const tasks = (list: Json[]) =>
    emit({ type: "system", subtype: "background_tasks_changed", tasks: list });
  tasks([{ task_id: "t" }]);
  emit({ type: "result", subtype: "success" });
  expect(chatStatus(chat.getSnapshot())).toEqual({ kind: "working", text: "Arka planda çalışıyor" });
  tasks([]);
  expect(chatStatus(chat.getSnapshot()).kind).toBe("ready");
});

it("holds messages back until the replaced process is gone", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  emit({ type: "result", subtype: "error", errors: ["use --allow-account-switch"] });
  let stopped = () => {};
  vi.mocked(api.stopSession).mockReturnValue(new Promise((resolve) => (stopped = resolve)));
  void chat.continueWithThisAccount();
  chat.send("b");
  await flush();
  expect(api.startSession).toHaveBeenCalledTimes(1);
  stopped();
  await flush();
  expect(vi.mocked(api.startSession).mock.calls[1]?.[0].allowAccountSwitch).toBe(true);
  expect(sentTexts()).toEqual(["a", "a", "b"]);
});

it("stays busy while a message still waits for its turn", async () => {
  const { chat, notices } = create();
  chat.send("a");
  await flush();
  begin();
  chat.send("b");
  await flush();
  emit({ type: "result", subtype: "success" });
  expect(chat.getSnapshot().busy).toBe(true);
  emit({ type: "process_exit", code: 1, stderr: "bozuldu" });
  expect(notices).toEqual(["done", "failed"]);
});

it("is ready once a message was taken into the running turn", async () => {
  const { chat } = create();
  chat.send("a");
  chat.send("b");
  await flush();
  begin();
  emit({ type: "result", subtype: "success" });
  expect(chat.getSnapshot().busy).toBe(false);
});

it("shows as busy for a message sent after a stop during startup", async () => {
  const { chat } = create();
  chat.send("a");
  chat.interrupt();
  chat.send("b");
  expect(chat.getSnapshot().busy).toBe(true);
  await flush();
  expect(sentTexts()).toEqual(["b"]);
});

it("keeps the message when the refusal arrives during startup", async () => {
  const { chat } = create();
  vi.mocked(api.startSession).mockImplementationOnce((_, onEvent) => {
    onEvent(refusal);
    return Promise.resolve("p1");
  });
  chat.send("a");
  await flush();
  expect(chat.getSnapshot()).toMatchObject({ busy: false, needsAccountSwitch: true });
  void chat.continueWithThisAccount();
  await flush();
  expect(sentTexts()).toEqual(["a"]);
});

it("forgets background tasks and questions of a process that ended", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  emit({ type: "system", subtype: "background_tasks_changed", tasks: [{}] });
  emit({ type: "control_request", request_id: "r", request: { subtype: "can_use_tool" } });
  vi.mocked(api.sendToSession).mockRejectedValueOnce("Bu oturum artık çalışmıyor.");
  chat.send("b");
  await flush();
  expect(chat.getSnapshot()).toMatchObject({ background: 0, permissions: [], busy: true });
});

const requests = () =>
  vi
    .mocked(api.sendToSession)
    .mock.calls.flatMap(([, message]) =>
      message.type === "control_request" ? [message.request as Json] : [],
    );

it("starts in automatic mode with the model and effort that were picked", async () => {
  const { chat } = create();
  chat.setModel("opus");
  chat.setEffort("high");
  chat.send("a");
  await flush();
  expect(requests()).toEqual(
    expect.arrayContaining([
      { subtype: "set_permission_mode", mode: "auto" },
      { subtype: "set_model", model: "opus" },
      { subtype: "apply_flag_settings", settings: { effortLevel: "high" } },
    ]),
  );
});

it("prepares one process while typing and sends to it", async () => {
  const { chat } = create();
  void chat.prepare();
  void chat.prepare();
  chat.send("a");
  await flush();
  expect(api.startSession).toHaveBeenCalledTimes(1);
  expect(sentTexts()).toEqual(["a"]);
});

it("does not ask about the account before there is a message", async () => {
  const { chat, notices } = create();
  void chat.prepare();
  await flush();
  emit(refusal);
  expect(chat.getSnapshot()).toMatchObject({ needsAccountSwitch: false, busy: false });
  expect(notices).toEqual([]);
});

it("is ready after a command that is not echoed, such as /clear", async () => {
  const { chat } = create();
  chat.send("/clear");
  await flush();
  emit({ type: "conversation_reset", new_conversation_id: "s2" });
  emit({ type: "result", subtype: "success", result: "" });
  expect(chat.getSnapshot().busy).toBe(false);
});

const messageStart = { type: "stream_event", event: { type: "message_start" } };

it("can stop a turn that a background task started", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  emit({ type: "result", subtype: "success" });
  emit(messageStart);
  chat.interrupt();
  expect(requests().at(-1)).toEqual({ subtype: "interrupt" });
});

it("keeps a message in line when a turn of its own accord ends", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  emit({ type: "result", subtype: "success" });
  emit(messageStart);
  chat.send("b");
  await flush();
  emit({ type: "result", subtype: "success" });
  expect(chat.getSnapshot().busy).toBe(true);
});

it("moves to the new conversation on /clear and keeps what waits behind it", async () => {
  const { chat } = create();
  chat.send("/clear");
  chat.send("b");
  await flush();
  emit({ type: "conversation_reset", new_conversation_id: "s2" });
  expect(chat.id).toBe("s2");
  expect(api.conversationChanged).toHaveBeenCalledWith("p1", "s2");
  expect(chat.getSnapshot().items).toMatchObject([{ kind: "notice" }, { text: "b" }]);
});

it("shows the mode in force when another is refused", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  emit({ type: "system", subtype: "status", permissionMode: "auto" });
  chat.setPermissionMode("plan");
  const request_id = "set_permission_mode-9";
  emit({ type: "control_response", response: { subtype: "error", request_id, error: "x" } });
  expect(chat.getSnapshot().permissionMode).toBe("auto");
});

it("keeps a command and what follows it in line when a turn of its own accord ends", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  emit({ type: "result", subtype: "success" });
  emit(messageStart);
  chat.send("/clear");
  chat.send("b");
  await flush();
  emit({ type: "result", subtype: "success" });
  emit({ type: "conversation_reset", new_conversation_id: "s2" });
  expect(chat.getSnapshot().items).toMatchObject([{ kind: "notice" }, { text: "b" }]);
  emit({ type: "result", subtype: "success", result: "" });
  expect(chat.getSnapshot().busy).toBe(true);
});

it("restarts with the effort in force, unless the user chose another since", async () => {
  const { chat } = create();
  chat.setEffort("high");
  chat.send("a");
  await flush();
  const asked = () =>
    vi
      .mocked(api.sendToSession)
      .mock.calls.map(([, message]) => String(message.request_id))
      .filter((id) => id.startsWith("get_settings"))
      .at(-1);
  const applied = (request_id: string | undefined, effort: string) =>
    emit({
      type: "control_response",
      response: { subtype: "success", request_id, response: { applied: { effort } } },
    });
  const restarted = async () => {
    emit({ type: "process_exit", code: 0, stderr: "" });
    vi.mocked(api.sendToSession).mockClear();
    chat.send("b");
    await flush();
    return requests().find(({ subtype }) => subtype === "apply_flag_settings")?.settings;
  };
  begin();
  emit({ type: "result", subtype: "success" });
  applied(asked(), "low");
  expect(await restarted()).toEqual({ effortLevel: "low" });
  const before = asked();
  begin();
  emit({ type: "result", subtype: "success" });
  chat.setEffort("max");
  applied(before, "low");
  expect(await restarted()).toEqual({ effortLevel: "max" });
});

it("awaits a reply after an answer until the user turns to it, but not after a stop", async () => {
  const { chat } = create();
  const awaits = () => chat.getSnapshot().awaitsReply;
  chat.send("a");
  await flush();
  begin();
  expect(awaits()).toBe(false);
  emit({ type: "result", subtype: "success" });
  expect(awaits()).toBe(true);
  chat.attend();
  expect(awaits()).toBe(false);
  chat.send("b");
  await flush();
  begin();
  chat.interrupt();
  emit({ type: "result", subtype: "error_during_execution" });
  expect(awaits()).toBe(false);
});

const browserCall = (message: Json, server_name = "shiftdeck") =>
  emit({
    type: "control_request",
    request_id: "m",
    request: { subtype: "mcp_message", server_name, message },
  });
const lastReply = () => vi.mocked(api.sendToSession).mock.calls.at(-1)?.[1].response as Json;

it("offers the browser and answers calls to it", async () => {
  vi.mocked(api.onBrowser).mockResolvedValue(() => {});
  vi.mocked(api.browserRun).mockResolvedValue('{"value":"Başlık"}');
  const { chat, panels } = create();
  chat.send("a");
  await flush();
  browserCall({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  await flush();
  expect(JSON.stringify(lastReply())).toContain("browser_screenshot");
  expect(JSON.stringify(lastReply())).not.toContain("show_chart");
  expect(panels).toEqual([]);

  browserCall({ id: 2, method: "tools/call", params: { name: "browser_read", arguments: {} } });
  await flush();
  expect(lastReply()).toMatchObject({
    request_id: "m",
    response: { mcp_response: { id: 2, result: { content: [{ type: "text", text: "Başlık" }] } } },
  });
  expect(panels).toEqual(["browser"]);

  vi.mocked(api.browserRun).mockRejectedValue("Tarayıcı açık değil.");
  browserCall({ id: 3, method: "tools/call", params: { name: "browser_click", arguments: { ref: 0 } } });
  await flush();
  expect(lastReply()).toMatchObject({ response: { mcp_response: { result: { isError: true } } } });

  browserCall({ id: 4, method: "tools/list" }, "other");
  await flush();
  expect(lastReply()).toMatchObject({ subtype: "error" });
});

it("stops a task and ends the rest with the process", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  emit({ type: "system", subtype: "task_started", task_id: "t1", task_type: "local_bash" });
  chat.stopTask("t1");
  await flush();
  expect(vi.mocked(api.sendToSession).mock.calls.at(-1)?.[1].request).toEqual({
    subtype: "stop_task",
    task_id: "t1",
  });
  expect(chat.getSnapshot().tasks[0]?.state).toBe("running");
  emit({ type: "process_exit", code: 0, stderr: "" });
  expect(chat.getSnapshot().tasks[0]?.state).toBe("stopped");
});

it("shows what is added to the conversation elsewhere, but not what it wrote itself", async () => {
  vi.useFakeTimers();
  try {
    const said = (text: string) => ({ type: "assistant", uuid: text, message: { content: [{ type: "text", text }] } });
    vi.mocked(api.readConversation).mockResolvedValueOnce({ events: [said("eski")], end: 10 });
    const { chat } = create("s1");
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api.readConversation).mockResolvedValue({ events: [said("yeni")], end: 20 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.readConversation).toHaveBeenLastCalledWith("s1", 10);
    expect(chat.getSnapshot().items.map((item) => "text" in item && item.text)).toEqual(["eski", "yeni"]);

    chat.send("a");
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api.readConversation).mockClear();
    await vi.advanceTimersByTimeAsync(4000);
    expect(api.readConversation).not.toHaveBeenCalled();
    emit({ type: "process_exit", code: 0, stderr: "" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.readConversation).toHaveBeenLastCalledWith("s1", null);
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

it("counts only the present turn after a conversation without marks was loaded", async () => {
  const tool = (id: string) => ({
    type: "assistant",
    uuid: id,
    message: { content: [{ type: "tool_use", id, name: "Bash", input: {} }] },
  });
  vi.mocked(api.readConversation).mockResolvedValue({ events: [tool("t1"), tool("t2")], end: 1 });
  const { chat } = create("s1");
  await flush();
  chat.send("a");
  await flush();
  begin();
  emit(tool("t3"));
  emit({ type: "result", subtype: "success" });
  const turn = chat.getSnapshot().items.find(({ kind }) => kind === "turn");
  expect(turn).toMatchObject({ summary: { steps: 1 } });
  await chat.close();
});

it("waits while the conversation is at work elsewhere, unless told not to", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 0 });
    atWork = true;
    const { chat } = create("s1");
    await vi.advanceTimersByTimeAsync(0);
    void chat.prepare();
    chat.send("a");
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.startSession).not.toHaveBeenCalled();
    expect(chat.getSnapshot().waitsElsewhere).toBe(true);
    atWork = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sentTexts()).toEqual(["a"]);
    expect(chat.getSnapshot().waitsElsewhere).toBe(false);
    await chat.close();

    atWork = true;
    const { chat: other } = create("s2");
    await vi.advanceTimersByTimeAsync(0);
    other.send("b");
    other.sendNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(sentTexts()).toContain("b");
    await other.close();
  } finally {
    vi.useRealTimers();
  }
});

it("shows the end of an answer from elsewhere before it sends, and in order", async () => {
  vi.useFakeTimers();
  try {
    const say = (uuid: string) => ({
      type: "assistant",
      uuid,
      message: { content: [{ type: "text", text: uuid }] },
    });
    const ask = { type: "user", uuid: "q", message: { content: "soru" } };
    vi.mocked(api.readConversation).mockResolvedValueOnce({ events: [ask], end: 1 });
    vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 1 });
    atWork = true;
    const { chat } = create("s1");
    await vi.advanceTimersByTimeAsync(0);
    chat.send("benim");
    // Silence alone does not mean that the answer is there.
    atWork = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.startSession).not.toHaveBeenCalled();
    vi.mocked(api.readConversation).mockResolvedValueOnce({ events: [say("son")], end: 2 });
    await vi.advanceTimersByTimeAsync(2000);
    const texts = chat.getSnapshot().items.map((item) => ("text" in item ? item.text : item.kind));
    expect(texts).toEqual(["soru", "son", "benim"]);
    expect(sentTexts()).toEqual(["benim"]);
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

it("takes back a message that waits", async () => {
  vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 0 });
  atWork = true;
  const { chat } = create("s1");
  await flush();
  chat.send("a");
  chat.cancelWaiting();
  expect(chat.getSnapshot()).toMatchObject({ items: [], waitsElsewhere: false });
  await chat.close();
});

/** Answers the latest question whether a message can be taken back. */
const answerWithdrawal = (response: Json) => {
  const asked = vi
    .mocked(api.sendToSession)
    .mock.calls.findLast(([, { request }]) => (request as Json | undefined)?.subtype === "cancel_async_message")?.[1];
  emit({ type: "control_response", response: { subtype: "success", request_id: asked?.request_id, response } });
  return (asked?.request as Json).message_uuid;
};
const uuidOf = (text: string) =>
  vi.mocked(api.sendToSession).mock.calls.find(([, { message }]) => (message as Json | undefined)?.content === text)?.[1].uuid;

it("takes a message out of the line, unless the process has begun on it", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  chat.send("b");
  chat.send("c");
  await flush();
  const [b, c] = chat.getSnapshot().queued;
  expect([b?.text, c?.text]).toEqual(["b", "c"]);

  const taken = chat.takeBack(b?.key ?? "");
  await flush();
  expect(answerWithdrawal({ cancelled: true })).toBe(uuidOf("b"));
  expect(await taken).toBe("b");
  expect(chat.getSnapshot().queued).toEqual([c]);
  expect(chat.getSnapshot().items).toMatchObject([{ text: "a" }, { text: "c" }]);
  expect(chat.getSnapshot().busy).toBe(true);

  const late = chat.takeBack(c?.key ?? "");
  await flush();
  answerWithdrawal({ cancelled: false });
  expect(await late).toBeNull();
  expect(chat.getSnapshot().items).toMatchObject([{ text: "a" }, { text: "c" }]);
});

it("is ready when the last message in line is taken back just as the turn ends", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  chat.send("b");
  await flush();
  const taken = chat.takeBack(chat.getSnapshot().queued[0]?.key ?? "");
  await flush();
  emit({ type: "result", subtype: "success" });
  expect(chat.getSnapshot().busy).toBe(true);
  answerWithdrawal({ cancelled: true });
  expect(await taken).toBe("b");
  expect(chat.getSnapshot()).toMatchObject({ busy: false, queued: [] });
});

it("tells of the next answer although a stop came when nothing was left to end", async () => {
  const { chat, notices } = create();
  chat.send("a");
  await flush();
  begin();
  chat.send("b");
  await flush();
  const taken = chat.takeBack(chat.getSnapshot().queued[0]?.key ?? "");
  await flush();
  emit({ type: "result", subtype: "success" });
  chat.interrupt();
  answerWithdrawal({ cancelled: true });
  await taken;
  chat.send("c");
  await flush();
  begin();
  emit({ type: "result", subtype: "success" });
  expect(notices).toEqual(["done", "done"]);
});

it("does not list a message as waiting that is the first after a crash", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  emit({ type: "process_exit", code: 1, stderr: "bozuldu" });
  chat.send("x");
  expect(chat.getSnapshot().queued).toEqual([]);
  await chat.takeBack(chat.getSnapshot().items.at(-1)?.key ?? "");
  await flush();
  expect(chat.getSnapshot().busy).toBe(false);
});

it("does not wait for an answer from a process that ended", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  chat.send("b");
  await flush();
  const taken = chat.takeBack(chat.getSnapshot().queued[0]?.key ?? "");
  await flush();
  emit({ type: "process_exit", code: 1, stderr: "bozuldu" });
  expect(await taken).toBeNull();
});

it("lets go of its idle process when the conversation goes on elsewhere", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(api.stopSession).mockResolvedValue();
    const { chat } = create();
    chat.send("a");
    await vi.advanceTimersByTimeAsync(0);
    begin();
    emit({ type: "system", subtype: "init", session_id: "s1" });
    emit({ type: "result", subtype: "success" });
    vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 5 });
    atWork = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(api.stopSession).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(8000);
    expect(api.stopSession).toHaveBeenCalledWith("p1");
    chat.send("b");
    expect(chat.getSnapshot().waitsElsewhere).toBe(true);
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the output of a command below its message when the conversation is read anew", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(api.stopSession).mockResolvedValue();
    const { chat } = create();
    const rehome = vi.spyOn(chat.runs, "rehome");
    chat.send("a");
    await vi.advanceTimersByTimeAsync(0);
    begin();
    emit({ type: "system", subtype: "init", session_id: "s1" });
    const stream = (event: Json) => emit({ type: "stream_event", uuid: "e1", event });
    stream({ type: "content_block_start", content_block: { type: "text" } });
    stream({ type: "content_block_delta", delta: { text: "`! ls`" } });
    const answer = { type: "assistant", uuid: "u2", message: { id: "m", content: [{ type: "text", text: "`! ls`" }] } };
    emit(answer);
    emit({ type: "result", subtype: "success" });
    const live = chat.getSnapshot().items.find(({ kind }) => kind === "text")?.key;
    vi.mocked(api.readConversation).mockResolvedValue({ events: [answer], end: 5 });
    atWork = true;
    await vi.advanceTimersByTimeAsync(12000);
    const read = chat.getSnapshot().items.find(({ kind }) => kind === "text")?.key;
    expect(read).not.toBe(live);
    const placeNow = rehome.mock.lastCall?.[0];
    expect(placeNow?.(`${live}/0`)).toBe(`${read}/0`);
    expect(placeNow?.("elsewhere/0")).toBe("elsewhere/0");
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

it("ends the commands of a conversation that was cleared", async () => {
  const { chat } = create();
  const rehome = vi.spyOn(chat.runs, "rehome");
  chat.send("/clear");
  await flush();
  emit({ type: "conversation_reset", new_conversation_id: "s2" });
  expect(rehome.mock.lastCall?.[0]("any/0")).toBeNull();
});

it("sends nothing early while a message waits, whatever the user does", async () => {
  vi.useFakeTimers();
  try {
    const ask = { type: "user", uuid: "q", message: { content: "soru" } };
    vi.mocked(api.readConversation).mockResolvedValueOnce({ events: [ask], end: 1 });
    vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 1 });
    atWork = true;
    const { chat } = create("s1");
    await vi.advanceTimersByTimeAsync(0);
    chat.send("a");
    expect(api.chatWaits).toHaveBeenLastCalledWith(expect.any(String), true);
    // The other turn was only silent for long.
    atWork = false;
    void chat.prepare();
    chat.send("b");
    await vi.advanceTimersByTimeAsync(4000);
    expect(api.startSession).not.toHaveBeenCalled();
    expect(chat.getSnapshot().waitsElsewhere).toBe(true);
    chat.sendNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(sentTexts()).toEqual(["a", "b"]);
    expect(api.chatWaits).toHaveBeenLastCalledWith(expect.any(String), false);
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

/** An idle process of ours, long after its turn, beside work elsewhere. */
async function idleBesideWork() {
  const { chat } = create();
  chat.send("a");
  await vi.advanceTimersByTimeAsync(0);
  begin();
  emit({ type: "system", subtype: "init", session_id: "s1" });
  emit({ type: "result", subtype: "success" });
  vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 5 });
  await vi.advanceTimersByTimeAsync(9000);
  vi.mocked(api.sendToSession).mockClear();
  atWork = true;
  return chat;
}

it("keeps a message that is written while its process is being stopped", async () => {
  vi.useFakeTimers();
  try {
    let stopped = () => {};
    vi.mocked(api.stopSession).mockImplementation(() => new Promise((resolve) => (stopped = resolve)));
    const chat = await idleBesideWork();
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.stopSession).toHaveBeenCalledTimes(1);
    chat.send("b");
    await vi.advanceTimersByTimeAsync(4000);
    expect(api.startSession).toHaveBeenCalledTimes(1);
    stopped();
    atWork = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sentTexts()).toEqual(["b"]);
    vi.mocked(api.stopSession).mockResolvedValue();
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

it("sends a waiting message although the work elsewhere ended at once", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(api.stopSession).mockResolvedValue();
    const chat = await idleBesideWork();
    chat.send("b");
    expect(chat.getSnapshot().waitsElsewhere).toBe(true);
    atWork = false;
    await vi.advanceTimersByTimeAsync(4000);
    expect(api.stopSession).toHaveBeenCalledWith("p1");
    expect(sentTexts()).toEqual(["b"]);
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

it("tells of a limit until the next message", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  begin();
  emit({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1000 } });
  emit({ type: "assistant", error: "rate_limit", message: { content: [] } });
  emit({ type: "result", subtype: "success", is_error: true, result: "limit" });
  expect(chat.getSnapshot().limit).toMatchObject({ until: 1_000_000 });
  chat.goOn();
  await flush();
  expect(chat.getSnapshot().limit).toBeNull();
  expect(sentTexts().at(-1)).toBe("Kaldığın yerden devam et.");
});

it("goes on by itself only while the limit is the last thing that happened", async () => {
  vi.useFakeTimers();
  try {
    const later = Date.now() + 60_000;
    const { chat } = create();
    const hit = async (...texts: string[]) => {
      texts.forEach((text) => chat.send(text));
      await vi.advanceTimersByTimeAsync(1);
      begin();
      emit({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: later / 1000 } });
      emit({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", resetsAt: 9e9 } });
      emit({ type: "assistant", error: "rate_limit", message: { content: [] } });
    };
    await hit("a", "b");
    emit({ type: "result", subtype: "success", is_error: true, result: "limit" });
    await vi.advanceTimersByTimeAsync(1);
    expect(chat.getSnapshot().limit).not.toBeNull();
    begin();
    emit({ type: "result", subtype: "success" });
    expect(chat.getSnapshot().limit).toBeNull();

    await hit("c");
    emit({ type: "result", subtype: "success", is_error: true, result: "limit" });
    expect(chat.getSnapshot().limit?.until).toBe(later);
    chat.goOnAfterLimit(later, null);
    expect(sentTexts().at(-1)).toBe("c");
    chat.goOnAfterLimit(later + 60_000, null);
    chat.goOnAfterLimit(later + 60_000, null);
    await vi.advanceTimersByTimeAsync(1);
    expect(sentTexts().slice(-2)).toEqual(["c", "Kaldığın yerden devam et."]);
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

it("forgets the limit once the conversation goes on elsewhere", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 0 });
    const { chat } = create("s1");
    chat.send("a");
    await vi.advanceTimersByTimeAsync(1);
    begin();
    emit({ type: "assistant", error: "rate_limit", message: { content: [] } });
    emit({ type: "result", subtype: "success", is_error: true, result: "limit" });
    emit({ type: "process_exit", code: 0, stderr: "" });
    await vi.advanceTimersByTimeAsync(4000);
    expect(chat.getSnapshot().limit).not.toBeNull();
    const event = { type: "user", uuid: "u9", message: { content: "terminalden" } };
    vi.mocked(api.readConversation).mockResolvedValueOnce({ events: [event], end: 9 });
    await vi.advanceTimersByTimeAsync(4000);
    expect(chat.getSnapshot().limit).toBeNull();
    await chat.close();
  } finally {
    vi.useRealTimers();
  }
});

it("knows when its process last spoke, apart from answers to its own questions", async () => {
  const { chat } = create();
  chat.send("a");
  await flush();
  const heardAt = () => chat.getSnapshot().heardAt;
  emit({ type: "control_response", response: { subtype: "success", response: {} } });
  expect(heardAt()).toBeNull();
  emit(messageStart);
  expect(heardAt()).not.toBeNull();
  // What goes on elsewhere from here is not heard by us.
  emit({ type: "process_exit", code: 0, stderr: "" });
  expect(heardAt()).toBeNull();
});

/** Two answered messages; resolves to their uuids. */
async function talked() {
  const made = create();
  for (const text of ["a", "b"]) {
    made.chat.send(text);
    await flush();
    emit({ type: "system", subtype: "init", session_id: "s1" });
    begin();
    emit({ type: "result", subtype: "success" });
  }
  const [first, second] = made.chat.getSnapshot().items.flatMap((item) => (item.kind === "user" ? item.uuid ?? [] : []));
  if (!first || !second) throw new Error("no uuid");
  vi.mocked(api.stopSession).mockResolvedValue();
  vi.mocked(api.rewindPoints).mockResolvedValue([
    { uuid: first, before: null, long: null },
    { uuid: second, before: "a1", long: null },
  ]);
  return { ...made, first, second };
}
const saidIn = (chat: Chat) => chat.getSnapshot().items.flatMap((item) => (item.kind === "user" ? item.text : []));
const lastStart = () => vi.mocked(api.startSession).mock.lastCall?.[0];

it("goes back to before a message and on from there", async () => {
  const { chat, second } = await talked();
  const [latest, ...others] = await chat.earlier();
  expect(latest).toMatchObject({ uuid: second, text: "b", before: "a1" });
  expect(others).toHaveLength(1);
  if (!latest) return;
  await chat.rewind(latest, { files: false, conversation: true });
  expect(api.stopSession).toHaveBeenCalledWith("p1");
  expect(saidIn(chat)).toEqual(["a"]);

  // Until a message is taken, a process that starts anew has to go back as well.
  await chat.prepare();
  expect(lastStart()).toMatchObject({ resume: "s1", upTo: "a1" });
  emit({ type: "process_exit", code: 0, stderr: "" });
  chat.send("c");
  await flush();
  expect(lastStart()).toMatchObject({ resume: "s1", upTo: "a1" });
  begin();
  emit({ type: "result", subtype: "success" });
  emit({ type: "process_exit", code: 0, stderr: "" });
  chat.send("d");
  await flush();
  expect(lastStart()).toMatchObject({ resume: "s1", upTo: null });
  expect(saidIn(chat)).toEqual(["a", "c", "d"]);
});

it("begins a new conversation when going back to the first message", async () => {
  const { chat, ids } = await talked();
  const first = (await chat.earlier()).at(-1);
  if (!first) throw new Error("nothing to go back to");
  await chat.rewind(first, { files: false, conversation: true });
  expect(saidIn(chat)).toEqual([]);
  chat.send("c");
  await flush();
  expect(lastStart()).toMatchObject({ resume: null, upTo: null });
  emit({ type: "system", subtype: "init", session_id: "s2" });
  expect(ids.at(-1)).toEqual(["s1", "s2"]);
});

it("puts files back without touching the conversation", async () => {
  const { chat, second } = await talked();
  const [latest] = await chat.earlier();
  if (!latest) throw new Error("nothing to go back to");
  const asked: Json[] = [];
  let answer: Json = { canRewind: true, filesChanged: ["/w/a.txt"] };
  vi.mocked(api.sendToSession).mockImplementation((_, message) => {
    const request = message.request as Json | undefined;
    if (request?.subtype === "rewind_files") {
      asked.push(request);
      const response = { subtype: "success", request_id: message.request_id, response: answer };
      setTimeout(() => emit({ type: "control_response", response }));
    }
    return Promise.resolve();
  });
  expect(await chat.changedSince(latest)).toEqual(["/w/a.txt"]);
  await chat.rewind(latest, { files: true, conversation: false });
  expect(asked).toEqual([true, false].map((dry_run) => ({ subtype: "rewind_files", user_message_id: second, dry_run })));
  expect(saidIn(chat)).toEqual(["a", "b"]);

  // Files that cannot be put back leave the conversation as it is, too.
  answer = { canRewind: false, error: "No file checkpoint found for this message." };
  await expect(chat.rewind(latest, { files: true, conversation: true })).rejects.toThrow("dosya kaydı");
  expect(saidIn(chat)).toEqual(["a", "b"]);
  expect(api.stopSession).not.toHaveBeenCalled();
});

it("does not go back while an answer is being written", async () => {
  const { chat } = await talked();
  const [latest] = await chat.earlier();
  if (!latest) throw new Error("nothing to go back to");
  chat.send("c");
  await flush();
  await expect(chat.earlier()).rejects.toThrow("çalışıyor");
  await expect(chat.rewind(latest, { files: false, conversation: true })).rejects.toThrow("çalışıyor");
  expect(saidIn(chat)).toEqual(["a", "b", "c"]);
});

it("ends a process that was starting when the user went back", async () => {
  const { chat } = await talked();
  emit({ type: "process_exit", code: 0, stderr: "" });
  const [latest] = await chat.earlier();
  if (!latest) throw new Error("nothing to go back to");
  let arrive: (process: string) => void = () => {};
  vi.mocked(api.startSession).mockImplementationOnce(() => new Promise((resolve) => (arrive = resolve)));
  void chat.prepare();
  await flush();
  const rewound = chat.rewind(latest, { files: false, conversation: true });
  arrive("late");
  await rewound;
  expect(api.stopSession).toHaveBeenCalledWith("late");
  chat.send("c");
  await flush();
  expect(lastStart()).toMatchObject({ resume: "s1", upTo: "a1" });
});

it("stays with what a command left behind that never came back", async () => {
  const { chat } = await talked();
  const [latest] = await chat.earlier();
  if (!latest) throw new Error("nothing to go back to");
  await chat.rewind(latest, { files: false, conversation: true });
  chat.send("/compact");
  await flush();
  emit({ type: "result", subtype: "success" });
  emit({ type: "process_exit", code: 0, stderr: "" });
  chat.send("c");
  await flush();
  expect(lastStart()).toMatchObject({ resume: "s1", upTo: null });
});

it("takes over what was added elsewhere after the user went back", async () => {
  const { chat } = await talked();
  const [latest] = await chat.earlier();
  if (!latest) throw new Error("nothing to go back to");
  emit({ type: "process_exit", code: 0, stderr: "" });
  vi.mocked(api.readConversation).mockResolvedValue({ events: [], end: 5 });
  await vi.waitFor(() => expect(api.readConversation).toHaveBeenCalledWith("s1", null), 3000);
  await chat.rewind(latest, { files: false, conversation: true });
  const added = { type: "user", uuid: "e1", message: { content: "elsewhere" } };
  vi.mocked(api.readConversation).mockResolvedValue({ events: [added], end: 9 });
  chat.send("c");
  await flush();
  expect(lastStart()).toMatchObject({ resume: "s1", upTo: null });
  expect(saidIn(chat)).toEqual(["elsewhere", "c"]);
});

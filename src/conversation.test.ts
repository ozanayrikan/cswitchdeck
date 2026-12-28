import { expect, it } from "vitest";
import { applyEvent, describeSuggestion, findCommand, helpers, matchCommands, emptyConversation, groupSteps, latestTurn, readUserText, settle, type Json } from "./conversation";

const run = (events: Json[]) => events.reduce(applyEvent, emptyConversation);
const stream = (event: Json, uuid = "s") => ({ type: "stream_event", uuid, event });

it("shows streamed text and replaces it with the final message", () => {
  const partial = run([
    stream({ type: "message_start" }),
    stream({ type: "content_block_start", content_block: { type: "text" } }),
    stream({ type: "content_block_delta", delta: { type: "text_delta", text: "Mer" } }),
    stream({ type: "content_block_delta", delta: { type: "text_delta", text: "haba" } }),
  ]);
  expect(partial.busy).toBe(true);
  expect(partial.items).toMatchObject([{ kind: "text", text: "Merhaba", streaming: true }]);

  const done = [
    { type: "assistant", uuid: "a", message: { content: [{ type: "text", text: "Merhaba!" }] } },
    { type: "result", subtype: "success", is_error: false },
  ].reduce(applyEvent, partial);
  expect(done.busy).toBe(false);
  expect(done.items).toMatchObject([
    { text: "Merhaba!", streaming: false, uuid: "a" },
    { kind: "turn", summary: { steps: 0 } },
  ]);
});

it("joins a tool call with its result", () => {
  const { items } = run([
    {
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] },
    },
    {
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "t1", is_error: true, content: [{ type: "text", text: "yok" }] },
        ],
      },
    },
  ]);
  expect(items).toMatchObject([{ kind: "tool", name: "Bash", result: "yok", failed: true }]);
});

it("leaves out what a subagent says", () => {
  const event = { type: "assistant", parent_tool_use_id: "t1", message: { content: "x" } };
  expect(run([event]).items).toEqual([]);
});

it("queues permission questions until they are cancelled", () => {
  const asked = run([
    {
      type: "control_request",
      request_id: "r1",
      request: { subtype: "can_use_tool", tool_name: "Write", input: { file_path: "a" } },
    },
  ]);
  expect(asked.permissions).toMatchObject([{ requestId: "r1", tool: "Write" }]);
  const cancelled = applyEvent(asked, { type: "control_cancel_request", request_id: "r1" });
  expect(cancelled.permissions).toEqual([]);
});

it("reports a failed turn", () => {
  const failed = run([{ type: "result", subtype: "success", is_error: true, result: "Limit" }]);
  expect(failed.items).toMatchObject([{ kind: "notice", tone: "error", text: "Limit" }]);
});

it("drops an answer that ended before its first word", () => {
  const started = run([stream({ type: "content_block_start", content_block: { type: "text" } })]);
  expect(settle(started).items).toEqual([]);
});

it("reads commands and hides injected tags", () => {
  const raw = "<command-name>/clear</command-name><command-args>all</command-args>";
  expect(readUserText(raw)).toEqual({
    text: "/clear all",
    notice: false,
    command: true,
  });
  expect(readUserText("a<system-reminder>gizli</system-reminder>")).toEqual({
    text: "a",
    notice: false,
  });
  expect(readUserText("[Request interrupted by user]").notice).toBe(true);
});

it("keeps steps in a row together and messages apart", () => {
  const { items } = run([
    { type: "user", message: { content: "a" } },
    {
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "x" },
          { type: "tool_use", id: "t1", name: "Bash" },
          { type: "text", text: "b" },
          { type: "tool_use", id: "t2", name: "Read" },
        ],
      },
    },
  ]);
  const kinds = groupSteps(items).map((group) => group.map(({ kind }) => kind));
  expect(kinds).toEqual([["user"], ["thinking", "tool"], ["text"], ["tool"]]);
});

it("says what a lasting permission covers", () => {
  const rules = [{ toolName: "Bash", ruleContent: "ls:*" }];
  const rule = { type: "addRules", behavior: "allow", rules, destination: "session" };
  expect(describeSuggestion(rule)).toBe("Bash(ls:*) izni, bu oturumda");
  expect(describeSuggestion({ type: "yeni" })).toBe('{"type":"yeni"}');
});

const command = (name: string, aliases: string[] = []) => ({
  name,
  aliases,
  description: "",
  hint: "",
});
const commands = [command("security-clear"), command("clear", ["new"]), command("compact")];

it("completes commands, best match first, and only at the start", () => {
  expect(matchCommands("/cle", commands).map(({ name }) => name)).toEqual([
    "clear",
    "security-clear",
  ]);
  const similar = [command("review-pr"), command("review")];
  expect(matchCommands("/review", similar)[0]?.name).toBe("review");
  expect(matchCommands("/ne", commands).map(({ name }) => name)).toEqual(["clear"]);
  expect(matchCommands("/clear x", commands)).toEqual([]);
  expect(matchCommands("a /cle", commands)).toEqual([]);
});

it("recognises only commands that exist", () => {
  expect(findCommand("/clear hepsi", commands)?.name).toBe("clear");
  expect(findCommand("/new", commands)?.name).toBe("clear");
  expect(findCommand("/cle", commands)).toBeUndefined();
});

const reply = (response: Json) => ({
  type: "control_response",
  response: { subtype: "success", response },
});

it("reads model, effort and context use, and empties on a reset", () => {
  const state = run([
    { type: "user", message: { content: "a" } },
    reply({ applied: { model: "m-1", effort: "high" } }),
    reply({ totalTokens: 50, isAutoCompactEnabled: true, autoCompactThreshold: 200 }),
  ]);
  expect(state).toMatchObject({ model: "m-1", effort: "high", contextTokens: 50, compactAt: 200 });
  const reset = applyEvent(state, { type: "conversation_reset" });
  expect(reset).toMatchObject({ contextTokens: null, items: [{ kind: "notice" }] });
});

it("says why a setting was refused", () => {
  const refused = { type: "control_response", response: { subtype: "error", error: "x" } };
  expect(run([refused]).items).toMatchObject([{ tone: "error", text: "Ayar uygulanamadı: x" }]);
});

it("keeps the steps of the latest turn apart from earlier ones", () => {
  const ask = (uuid: string) => ({ type: "user", uuid, message: { content: uuid } });
  const step = (id: string) => ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name: "Bash", input: {} }] },
  });
  const state = run([ask("q1"), step("a"), ask("q2"), step("b"), step("c")]);
  const queued = { kind: "user", key: "q3", text: "sonra", images: 0 } as const;
  const keys = (busy: boolean) => {
    const next = { ...state, busy, items: [...state.items, queued] };
    return next.items.slice(latestTurn(next)).map(({ key }) => key);
  };
  expect(keys(false)).toEqual(["b", "c", "q3"]);
  // Also when a waiting message already stands between them.
  const between = { ...state, busy: true, items: state.items.toSpliced(4, 0, queued) };
  expect(between.items.slice(latestTurn(between)).map(({ key }) => key)).toEqual(["b", "q3", "c"]);
  expect(keys(true)).toEqual(["b", "c", "q3"]);
});

it("offers skills, agents and MCP tools", () => {
  const state = run([
    reply({
      commands: [{ name: "clear" }, { name: "caveman", source: "user", description: "Kısa yazar" }, { name: "ozet" }],
      agents: [{ name: "reviewer", description: "" }],
    }),
    { type: "system", subtype: "init", skills: ["ozet"], tools: ["WebSearch"] },
    reply({ mcpServers: [{ name: "a b", status: "connected", tools: [{ name: "ara" }] }] }),
  ]);
  const all = [...state.commands, ...helpers(state.facts)];
  const offered = (text: string) => matchCommands(text, all).map(({ name }) => name);
  expect(offered("/cav")).toEqual(["caveman"]);
  expect(offered("/kısa")).toEqual(["caveman"]);
  expect(offered("/ara")).toEqual(["mcp__a_b__ara"]);
  // In the middle of a message, commands do nothing.
  expect(offered("şunu yap /")).toEqual(["caveman", "ozet", "reviewer", "WebSearch", "mcp__a_b__ara"]);
  expect(offered("bak /src/a")).toEqual([]);
});

it("joins the time of a thought with its text", () => {
  const thought = (uuid: string, thinking: string, thinking_duration_ms: number) => ({
    type: "assistant",
    uuid,
    thinking_duration_ms,
    message: { content: [{ type: "thinking", thinking }] },
  });
  const { items } = run([thought("a", "", 14_000), thought("b", "Önce ölçeceğim.", 0)]);
  expect(items).toMatchObject([{ kind: "thinking", uuid: "b", text: "Önce ölçeceğim.", ms: 14_000 }]);
  expect(items).toHaveLength(1);
});

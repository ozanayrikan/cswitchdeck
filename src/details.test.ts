import { expect, it } from "vitest";
import { applyEvent, emptyConversation, type Json } from "./conversation";
import { readPermission, readPlan } from "./details";
import { agentNames, recipient } from "./agents";
import { toolName, toolSubject } from "./Messages";
import { activity } from "./Working";
import { modelName } from "./model";

const run = (...events: Json[]) => events.reduce(applyEvent, emptyConversation);
const use = (id: string, name: string, input: Json, at = "2026-01-01T00:00:00Z") => ({
  type: "assistant",
  timestamp: at,
  message: { content: [{ type: "tool_use", id, name, input }] },
});
const result = (id: string, content: string, rest: Json = {}) => ({
  type: "user",
  timestamp: "2026-01-01T00:00:04Z",
  message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
  ...rest,
});
const patch = { filePath: "/a", structuredPatch: [{ lines: [" x", "-old", "+new", "+more"] }] };

it("sums up a turn with its files, steps and cost", () => {
  const turn = (total_cost_usd: number) => ({
    type: "result",
    subtype: "success",
    uuid: `r${total_cost_usd}`,
    duration_ms: 5000,
    total_cost_usd,
    duration_api_ms: total_cost_usd * 1000,
    usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 7 },
    permission_denials: [{}],
  });
  const { items, cost } = run(
    use("e", "Edit", {}),
    result("e", "ok", {
      tool_use_result: patch,
      tool_result_meta: [
        { id: "e", permission_decision: { decision: "accept", source: "user_temporary" } },
      ],
    }),
    use("b", "Bash", { command: "x" }),
    result("b", "", { toolUseResult: { bashEditDiff: { files: [{ filePath: "/a", hunks: patch.structuredPatch }] } } }),
    turn(0.5),
    use("c", "Bash", {}),
    result("c", ""),
    turn(0.75),
  );
  expect(items[0]).toMatchObject({ permission: "İzin: sen", startedAt: Date.parse("2026-01-01T00:00:00Z") });
  const turns = items.flatMap((item) => (item.kind === "turn" ? [item.summary] : []));
  expect(turns[0]).toMatchObject({
    ms: 5000,
    steps: 2,
    input: 100,
    cached: 0.9,
    output: 7,
    cost: 0.5,
    denied: 1,
    files: [{ path: "/a", added: 4, removed: 2 }],
  });
  // What the process reports is the sum of all its turns.
  expect(turns[1]).toMatchObject({ cost: 0.25, apiMs: 250, steps: 1, files: [] });
  expect(cost).toBe(0.75);
});

it("keeps messages that wait below the finished turn", () => {
  const queued = { kind: "user", key: "q", text: "sonra", images: 0 } as const;
  const state = run(use("a", "Bash", {}), result("a", ""));
  const { items } = applyEvent(
    { ...state, items: [...state.items, queued] },
    { type: "result", subtype: "success" },
  );
  expect(items.map(({ kind }) => kind)).toEqual(["tool", "turn", "user"]);
});

it("follows the agent's list of tasks", () => {
  const add = (id: string, subject: string) => [
    use(`c${id}`, "TaskCreate", { subject, activeForm: `${subject} sürüyor` }),
    result(`c${id}`, `Task #${id} created successfully: ${subject}`),
  ];
  const update = (taskId: string, status: string) => use(`${taskId}${status}`, "TaskUpdate", { taskId, status });
  const first = [...add("1", "Bir"), ...add("2", "İki"), update("1", "completed"), update("2", "in_progress")];
  expect(readPlan(run(...first).items)).toMatchObject([
    { title: "Bir", state: "completed" },
    { active: "İki sürüyor", state: "in_progress" },
  ]);
  const next = readPlan(run(...first, update("2", "completed"), ...add("3", "Üç")).items);
  expect(next.map(({ title }) => title)).toEqual(["Üç"]);
});

it("shows what a subagent does at the call that started it", () => {
  const inner = { ...use("i", "Read", { file_path: "/a" }), parent_tool_use_id: "a" };
  const { items } = run(use("a", "Agent", {}), inner, { ...result("i", "x"), parent_tool_use_id: "a" });
  expect(items).toMatchObject([{ key: "a", steps: [{ name: "Read", done: true }] }]);
});

it("names what holds up an answer", () => {
  const system = (subtype: string, rest: Json) => ({ type: "system", subtype, ...rest });
  expect(activity(run(system("status", { status: "requesting" })))).toBe("Modelin yanıtı bekleniyor");
  expect(activity(run(system("status", { status: "compacting" })))).toBe("Sohbet özetleniyor");
  expect(activity(run(system("api_retry", { attempt: 2, max_retries: 10 })))).toBe("Yeniden deneniyor (2/10)");
});

it("puts permissions and models in words", () => {
  const by = (source: string, reasonType?: string) => readPermission({ decision: "accept", source, reasonType });
  expect(by("config", "classifier")).toBe("İzin: otomatik kip");
  expect(by("config", "rule")).toBe("İzin: kural");
  expect(readPermission({ decision: "reject", source: "hook" })).toBe("Reddeden: kanca");
  expect(readPermission(undefined)).toBeNull();
  expect(modelName("claude-opus-5-6")).toBe("Opus 5.6");
  expect(modelName("claude-haiku-5-5-20261001")).toBe("Haiku 5.5");
  expect(modelName("other")).toBe("other");
});

it("takes only the present turn's steps as running", () => {
  const asked = { type: "user", message: { content: "a" } };
  const cutOff = use("old", "Read", {});
  const { items, ...rest } = run(cutOff, asked, use("new", "Bash", {}));
  expect(activity({ ...rest, items })).toBe("Komut çalışıyor");
  const waiting = { kind: "user", key: "q", text: "sonra", images: 0 } as const;
  expect(activity({ ...rest, items: [...items, waiting] })).toBe("Komut çalışıyor");
});

it("counts tokens of stored turns one by one, also without a question between them", () => {
  const said = (id: string) => ({
    type: "assistant",
    message: { id, usage: { output_tokens: 100 }, content: [{ type: "text", text: "a" }] },
  });
  const end = (uuid: string) => ({ type: "system", subtype: "turn_duration", uuid, durationMs: 1 });
  const { items } = run(said("m1"), end("1"), said("m2"), end("2"));
  const turns = items.flatMap((item) => (item.kind === "turn" ? [item.summary.output] : []));
  expect(turns).toEqual([100, 100]);
});

it("counts what subagents changed", () => {
  const inner = { parent_tool_use_id: "a" };
  const { items } = run(
    use("a", "Agent", {}),
    { ...use("i", "Edit", {}), ...inner },
    { ...result("i", "x", { tool_use_result: patch }), ...inner },
    result("a", "bitti"),
  );
  expect(items[0]).toMatchObject({ changes: [{ path: "/a", added: 2, removed: 1 }] });
});

it("says what a tool does rather than what it is called", () => {
  expect(toolName("SendMessage")).toBe("Ajana mesaj");
  expect(toolSubject({ to: "af6", summary: "Devam et", message: "Uzun" })).toBe("Devam et");
  expect(toolSubject({ questions: [{ question: "Hangisi?" }] })).toBe("Hangisi?");
  expect(toolName("mcp__github__list_issues")).toBe("github: list issues");
});

it("names the agent that a message goes to", () => {
  const { items } = run(use("a", "Agent", { description: "Yazıyı incele" }), result("a", "x\nagentId: afa6d7c40aaa90bcc (use"));
  const names = agentNames(items);
  expect(recipient({ to: "afa6d7c40aaa90bcc" }, names)).toBe('"Yazıyı incele"');
  expect(recipient({ to: "a0123456789" }, names)).toBeNull();
  expect(recipient({ to: "hakem" }, names)).toBe('"hakem"');
});

import { expect, it } from "vitest";
import { applyEvent, emptyConversation, type Json } from "./conversation";
import { elapsed } from "./model";
import { activity, quietFor } from "./Working";

const run = (...events: Json[]) => events.reduce(applyEvent, emptyConversation);
const stream = (event: Json) => ({ type: "stream_event", event });

it("counts time and tokens of the answer, also from what is stored", () => {
  const asked = { type: "user", timestamp: "2026-01-01T00:00:00Z", message: { content: "a" } };
  const said = (id: string, output_tokens: number) => ({
    type: "assistant",
    message: { id, usage: { output_tokens }, content: [] },
  });
  // Every block of a message repeats what the whole message used.
  const { turn } = run(asked, said("m1", 100), said("m1", 100), said("m2", 30));
  expect(turn).toMatchObject({ startedAt: Date.parse("2026-01-01T00:00:00Z"), written: 100, writing: 30 });
  expect(run(asked, said("m1", 100), asked).turn).toMatchObject({ written: 0, writing: 0 });
  const live = run(
    stream({ type: "message_start", message: { id: "m1" } }),
    stream({ type: "message_delta", usage: { output_tokens: 40 } }),
    said("m1", 3),
    stream({ type: "message_start", message: { id: "m2" } }),
    stream({ type: "message_delta", usage: { output_tokens: 5 } }),
  );
  expect(live.turn).toMatchObject({ written: 40, writing: 5 });
});

it("says what runs", () => {
  const use = (id: string, name: string) => ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input: {} }] },
  });
  const done = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: "x" }] } };
  expect(activity(run(use("a", "Bash"), use("b", "Bash"), use("c", "Read")))).toBe("2 iş sürüyor");
  expect(activity(run(use("a", "Bash"), done))).toBe("Düşünüyor");
  expect(elapsed(0, 100_000)).toBe("1 dk 40 sn");
});

it("names the command, agent or file that is being worked on", () => {
  const use = (id: string, name: string, input: Json) => ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });
  const test = use("a", "Bash", { command: "npm test\necho done", description: "Run the tests" });
  expect(activity(run(test))).toBe("Komut çalışıyor: npm test");
  expect(activity(run(test, use("b", "Task", { description: "Find it" })))).toBe("2 iş sürüyor: npm test, Find it");
  expect(activity(run(use("a", "Read", { file_path: "/a/b.md" })))).toBe("Oku: /a/b.md");
});

const start = (content_block: Json) => stream({ type: "content_block_start", content_block });
const delta = (delta: Json) => stream({ type: "content_block_delta", delta });

it("shows a thought while it is being thought, and only once", () => {
  const thinking = [
    start({ type: "thinking", thinking: "" }),
    delta({ type: "thinking_delta", thinking: "Two " }),
    delta({ type: "thinking_delta", thinking: "ways." }),
  ];
  expect(run(...thinking).draft).toEqual({ kind: "thinking", text: "Two ways." });
  const whole = { type: "assistant", message: { content: [{ type: "thinking", thinking: "Two ways." }] } };
  const after = run(...thinking, whole);
  expect(after.draft).toBeNull();
  expect(after.items).toMatchObject([{ kind: "thinking", text: "Two ways." }]);
  expect(run(...thinking, { type: "result", subtype: "success" }).draft).toBeNull();
});

it("says what is being written, also from half an input", () => {
  const begun = [start({ type: "tool_use", name: "Write", input: {} })];
  const path = delta({ type: "input_json_delta", partial_json: '{"file_path": "/a/b \\"c\\".md", "content": "so f' });
  expect(activity(run(...begun))).toBe("Hazırlanıyor: Yaz");
  expect(activity(run(...begun, path))).toBe('Hazırlanıyor: Yaz, /a/b "c".md');
  expect(activity(run({ type: "system", subtype: "status", status: "requesting" }))).toBe("Modelin yanıtı bekleniyor");
});

it("tells of a long silence, but not while a tool runs", () => {
  const asked = run({ type: "user", timestamp: "2026-01-01T00:00:00Z", message: { content: "a" } });
  const at = Date.parse("2026-01-01T00:00:00Z");
  expect(quietFor(asked, at + 60_000)).toBeNull();
  const heard = { ...asked, heardAt: at + 10_000 };
  expect(quietFor(heard, at + 20_000)).toBeNull();
  expect(quietFor(heard, at + 40_000)).toBe(30_000);
  // Heard in the turn before this one.
  expect(quietFor({ ...asked, heardAt: at - 90_000 }, at + 5_000)).toBeNull();
  const tool = { type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Bash", input: {} }] } };
  expect(quietFor(applyEvent(heard, tool), at + 40_000)).toBeNull();
});

it("forgets what was half written when the request is made again", () => {
  const cut = [start({ type: "thinking" }), delta({ thinking: "Two" })];
  const retry = { type: "system", subtype: "api_retry", attempt: 1, max_retries: 10 };
  expect(run(...cut, retry).draft).toBeNull();
  expect(activity(run(...cut, { type: "system", subtype: "status", status: "requesting" }))).toBe("Modelin yanıtı bekleniyor");
});

import { expect, it } from "vitest";
import { applyEvent, emptyConversation, type Json } from "./conversation";
import { elapsed } from "./model";
import { activity } from "./Working";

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

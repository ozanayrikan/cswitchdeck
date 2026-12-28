import { expect, it } from "vitest";
import { applyEvent, emptyConversation, type Json } from "./conversation";
import { plainOutput, readAgentLog } from "./taskLog";

const system = (subtype: string, rest: Json) => ({ type: "system", subtype, ...rest });
const run = (...events: Json[]) => events.reduce(applyEvent, emptyConversation).tasks;

it("follows a background command from start to end", () => {
  const start = system("task_started", {
    task_id: "b1",
    tool_use_id: "u1",
    task_type: "local_bash",
    description: "Say",
  });
  const told = {
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "u1",
          content: "Command running with ID: b1. Output is being written to: /t/a b/b1.output. You will",
        },
      ],
    },
  };
  expect(run(start, told)).toMatchObject([
    { id: "b1", title: "Say", agent: false, state: "running", output: "/t/a b/b1.output" },
  ]);
  const killed = system("task_updated", { task_id: "b1", patch: { status: "killed" } });
  const news = system("task_notification", { task_id: "b1", status: "stopped", output_file: "" });
  const [task] = run(start, told, killed, news);
  expect(task).toMatchObject({ state: "stopped", output: "/t/a b/b1.output" });
  expect(task?.endedAt).not.toBeNull();
});

it("shows what an agent said and did", () => {
  const line = (type: string, content: unknown) => JSON.stringify({ type, message: { content } });
  const log = [
    'cut off"}',
    line("user", "Bak"),
    line("assistant", [
      { type: "text", text: "Bakıyorum" },
      { type: "tool_use", name: "Read", input: { file_path: "/w/a.ts" } },
    ]),
  ].join("\n");
  expect(readAgentLog(log)).toBe("Bakıyorum\n› Oku /w/a.ts");
});

it("cleans output of colours and redrawn lines", () => {
  expect(plainOutput("\u001b[32mok\u001b[0m\r\n10%\r50%\r100%\nson")).toBe("ok\n100%\nson");
});

import type { Json } from "./conversation";
import { toolName, toolSubject } from "./Messages";

/** An agent's output is its conversation; this keeps what is said and done. */
export function readAgentLog(lines: string): string {
  return lines
    .split("\n")
    .flatMap((line): string[] => {
      let event: Json;
      try {
        event = JSON.parse(line) as Json;
      } catch {
        // The first line is cut where the tail begins, the last one while it is written.
        return [];
      }
      const content = (event.message as Json | undefined)?.content;
      if (event.type !== "assistant" || !Array.isArray(content)) return [];
      return (content as Json[]).flatMap((block) => {
        if (block.type === "text") return [String(block.text)];
        if (block.type !== "tool_use") return [];
        return [`› ${toolName(String(block.name))} ${toolSubject((block.input ?? {}) as Json)}`];
      });
    })
    .join("\n");
}

/** Without colours, and with only the last state of a line that was redrawn. */
export const plainOutput = (text: string) =>
  text
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.slice(line.lastIndexOf("\r", line.length - 2) + 1))
    .join("\n");

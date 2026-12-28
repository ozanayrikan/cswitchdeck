import { t } from "./i18n";
import { createContext, use, useEffect, useState } from "react";
import * as api from "./api";
import type { Item, Task } from "./conversation";
import { isAgent, toolName, toolSubject } from "./Messages";
import { compactNumber, elapsed } from "./model";
import { plainOutput } from "./taskLog";

/** What is known of the work that goes on in a chat; null when nothing does. */
export const LiveContext = createContext<{ session: string | null; tasks: Task[] } | null>(null);

const POLL_MS = 1000;
type Tool = Extract<Item, { kind: "tool" }>;

/** The end of what a command the conversation waits for wrote. */
function useOutput(session: string | null, task: Task | undefined): string {
  const [text, setText] = useState("");
  const id = task && !task.agent ? task.id : null;
  useEffect(() => {
    if (!id || !session) return;
    let gone = false;
    const read = async () => {
      const path = await api.taskOutput(session, id);
      const tail = path ? await api.readTail(path) : "";
      if (!gone) setText(plainOutput(tail).trimEnd());
    };
    // The file goes away when the command ends, which may be right now.
    const look = () => void read().catch(console.warn);
    look();
    const timer = setInterval(look, POLL_MS);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [session, id]);
  return text;
}

/** Under the line of a running tool: how long it runs and what it is at. */
export function LiveLine({ tool }: { tool: Tool }) {
  const live = use(LiveContext);
  const task = live?.tasks.find(({ call }) => call === tool.key);
  const output = useOutput(live?.session ?? null, task);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const from = task?.startedAt ?? tool.startedAt;
  const agent = isAgent(tool);
  const step = tool.steps.findLast(({ done }) => !done) ?? tool.steps.at(-1);
  const line = agent
    ? step && `${toolName(step.name)} ${toolSubject(step.input)}`
    : output.split("\n").at(-1);
  const facts = [
    tool.steps.length > 0 && t("{0} işlem", tool.steps.length),
    task?.tokens && t("{0} token", compactNumber(task.tokens)),
  ].filter(Boolean);
  return (
    <>
      <time className="live-time">{from !== null && now - from >= 1000 && elapsed(from, now)}</time>
      {(line || facts.length > 0) && (
        <span className={agent ? "live-line" : "live-line output"}>
          <span className="ellipsis">{line}</span>
          <small>{facts.join(", ")}</small>
        </span>
      )}
    </>
  );
}

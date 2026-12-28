/** What Claude Code tells about a step besides its input and result. */

import { t } from "./i18n";
import type { Item, Json } from "./conversation";

export type Change = { path: string; added: number; removed: number };

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);

function countLines(path: unknown, hunks: unknown): Change[] {
  if (typeof path !== "string") return [];
  const lines = objects(hunks).flatMap(({ lines }) => (Array.isArray(lines) ? lines : []));
  const starting = (sign: string) => lines.filter((line) => String(line).startsWith(sign)).length;
  return [{ path, added: starting("+"), removed: starting("-") }];
}

/** The files a tool changed; `result` is its structured result. */
export function readChanges(result: unknown, input: Json): Change[] {
  const { type, filePath, structuredPatch, bashEditDiff, lines } = object(result);
  if (type === "create" && typeof filePath === "string") {
    const text = typeof input.content === "string" ? input.content.replace(/\n$/, "") : "";
    // Stored conversations are cut, but tell how many lines there were.
    const added = typeof lines === "number" ? lines : text ? text.split("\n").length : 0;
    return [{ path: filePath, added, removed: 0 }];
  }
  if (Array.isArray(structuredPatch)) return countLines(filePath, structuredPatch);
  return objects(object(bashEditDiff).files).flatMap(({ filePath, hunks }) =>
    countLines(filePath, hunks),
  );
}

/** One entry for each file, in the order they were first changed. */
export function sumChanges(items: Item[]): Change[] {
  const files = new Map<string, Change>();
  for (const change of items.flatMap((item) => (item.kind === "tool" ? item.changes : []))) {
    const sum = files.get(change.path) ?? { path: change.path, added: 0, removed: 0 };
    files.set(change.path, {
      ...sum,
      added: sum.added + change.added,
      removed: sum.removed + change.removed,
    });
  }
  return [...files.values()];
}

/** Who let a tool run, in words; null when nothing was to be decided. */
export function readPermission(decision: unknown): string | null {
  const { decision: outcome, source, ...rest } = object(decision);
  const reason = rest.reasonType ?? rest.reason_type;
  if (typeof source !== "string") return null;
  const who = source.startsWith("user")
    ? "sen"
    : source === "hook"
      ? "kanca"
      : reason === "classifier"
        ? t("otomatik kip")
        : reason === "rule"
          ? "kural"
          : reason === "mode"
            ? t("izin kipi")
            : "ayarlar";
  return outcome === "reject" ? t("Reddeden: {0}", who) : t("İzin: {0}", who);
}

export type PlanTask = {
  id: string;
  title: string;
  /** What is said while it is worked on. */
  active: string;
  state: "pending" | "in_progress" | "completed";
};

const taskState = (value: unknown): PlanTask["state"] =>
  value === "in_progress" || value === "completed" ? value : "pending";
const orElse = (value: unknown, other: string) =>
  typeof value === "string" && value ? value : other;

/** The agent's own list of tasks, as its tool calls left it. */
export function readPlan(items: Item[]): PlanTask[] {
  let plan: PlanTask[] = [];
  for (const item of items) {
    if (item.kind !== "tool" || item.failed) continue;
    const { input } = item;
    if (item.name === "TodoWrite") {
      plan = objects(input.todos).map(({ content, activeForm, status }, i) => ({
        id: String(i),
        title: String(content),
        active: orElse(activeForm, String(content)),
        state: taskState(status),
      }));
    } else if (item.name === "TaskCreate") {
      const id = /#([\w-]+)/.exec(item.result ?? "")?.[1];
      if (!id) continue;
      // A new list begins after the last one was finished.
      if (plan.every(({ state }) => state === "completed")) plan = [];
      const title = String(input.subject);
      plan.push({ id, title, active: orElse(input.activeForm, title), state: "pending" });
    } else if (item.name === "TaskUpdate") {
      if (input.status === "deleted") {
        plan = plan.filter(({ id }) => id !== String(input.taskId));
        continue;
      }
      plan = plan.map((task) =>
        task.id === String(input.taskId)
          ? {
              ...task,
              title: orElse(input.subject, task.title),
              active: orElse(input.activeForm, task.active),
              state: input.status === undefined ? task.state : taskState(input.status),
            }
          : task,
      );
    }
  }
  return plan;
}

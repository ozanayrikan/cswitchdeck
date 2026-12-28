import type { DragEvent } from "react";

export type Dragged = { kind: "session" | "card" | "project"; id: string };

const PREFIX = "cswitchdeck:";

export function startDrag(event: DragEvent, dragged: Dragged) {
  event.dataTransfer.setData("text/plain", `${PREFIX}${dragged.kind}:${dragged.id}`);
  event.dataTransfer.effectAllowed = "move";
}

/** Null when something other than a session or card was dropped. */
export function readDrag(event: DragEvent): Dragged | null {
  const text = event.dataTransfer.getData("text/plain");
  if (!text.startsWith(PREFIX)) return null;
  const [, kind, id] = /^(session|card|project):(.+)$/.exec(text.slice(PREFIX.length)) ?? [];
  return kind && id ? { kind: kind as Dragged["kind"], id } : null;
}

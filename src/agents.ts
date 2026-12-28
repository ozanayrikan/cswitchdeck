/** Names for subagents, which messages address by an id. */

import { createContext } from "react";
import type { Item, Json } from "./conversation";

/** What each agent was started for, by its id. */
export const AgentsContext = createContext<Record<string, string>>({});

export function agentNames(items: Item[]): Record<string, string> {
  const names: Record<string, string> = {};
  for (const item of items) {
    if (item.kind !== "tool" || (item.name !== "Agent" && item.name !== "Task")) continue;
    const id = /agentId: ([\w-]+)/.exec(item.result ?? "")?.[1];
    if (id && typeof item.input.description === "string") names[id] = item.input.description;
  }
  return names;
}

/** Who a message goes to; null when only an id is known. */
export function recipient(input: Json, names: Record<string, string>): string | null {
  if (typeof input.to !== "string") return null;
  const name = names[input.to] ?? (/^a[0-9a-f]{8,}$/.test(input.to) ? null : input.to);
  return name && `"${name}"`;
}

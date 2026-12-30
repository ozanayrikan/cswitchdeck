/** Going back through what was asked in a conversation, with the arrow keys as in a terminal. */

import type { Item } from "./conversation";
import { splitPictures } from "./pictures";

/** The prompt that is shown again, and what was being written before. */
export type Recall = { index: number; draft: string };

/** Everything the user asked, oldest first; repeats in a row count once. */
export function promptsOf(items: Item[]): string[] {
  const asked = items.flatMap((item) => (item.kind === "user" ? splitPictures(item.text).text || [] : []));
  return asked.filter((text, i) => text !== asked[i - 1]);
}

/** With the text that was cleared from the composer last, so that it can be had back. */
export const withCleared = (prompts: string[], cleared: string | null) =>
  cleared === null || cleared === prompts.at(-1) ? prompts : [...prompts, cleared];

/** Whether the message asks to go back in the conversation, which the app does itself. */
export const asksToGoBack = (text: string) => /^\/(rewind|undo)$/.test(text.trim());

/** What the user was writing, also while an earlier prompt is shown; one that was changed is a new draft. */
export const ownDraft = (prompts: string[], recall: Recall | null, text: string) =>
  recall && prompts[recall.index] === text ? recall.draft : text;

/**
 * Null when the key is for the text field: arrows still move through a text of
 * several lines, and only leave it at its start or, for a recalled one, its end.
 */
export function recallStep(
  prompts: string[],
  recall: Recall | null,
  text: string,
  key: string,
  caret: { selectionStart: number; selectionEnd: number },
): { recall: Recall | null; text: string } | null {
  const at = caret.selectionStart;
  if ((key !== "ArrowUp" && key !== "ArrowDown") || at !== caret.selectionEnd) return null;
  // One that was changed is a new draft.
  const shown = recall && prompts[recall.index] === text ? recall : null;
  const atEnd = shown !== null && at === text.length;
  if (key === "ArrowUp" ? at !== 0 && !atEnd : !atEnd) return null;
  const index = (shown?.index ?? prompts.length) + (key === "ArrowUp" ? -1 : 1);
  const draft = shown?.draft ?? text;
  if (index < 0) return null;
  const prompt = prompts[index];
  return prompt === undefined ? { recall: null, text: draft } : { recall: { index, draft }, text: prompt };
}

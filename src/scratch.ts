/** A place for chats that belong to no project. */

import { t, tr } from "./i18n";
import * as api from "./api";
import type { Looks } from "./model";
import { trustAlone } from "./trust";

const NAME = tr("Projesiz");

/** It is listed like a project, and can be renamed like one. */
export const withScratch = (looks: Looks, path: string): Looks => ({
  ...looks,
  [path]: { ...looks[path], name: looks[path]?.name ?? t(NAME) },
});

export async function openScratch(): Promise<string> {
  const { path, isNew } = await api.scratchFolder();
  // Nobody else can have put settings or hooks into it.
  if (isNew) trustAlone(path);
  return path;
}

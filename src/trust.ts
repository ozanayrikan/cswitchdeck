import { t } from "./i18n";
import { ask } from "@tauri-apps/plugin-dialog";
import * as api from "./api";
import { readList, writeList } from "./storage";

const KEY = "shiftdeck.trusted";
/** Trusted without the folders in them. */
const ALONE = "shiftdeck.trusted-alone";

/**
 * Claude Code asks this question itself in a terminal, but not when an app
 * drives it. A project's hooks and MCP servers run without further questions.
 */
export async function isTrusted(folder: string) {
  const accepted = readList(KEY).some(
    (path) => folder === path || folder.startsWith(`${path}/`) || folder.startsWith(`${path}\\`),
  );
  return accepted || readList(ALONE).includes(folder) || (await api.isTrusted(folder));
}

/** Asks the user where needed; fails when they decline. */
export async function ensureTrusted(folder: string) {
  if (await isTrusted(folder)) return;
  const confirmed = await ask(
    t("{0}\n\nBu klasördeki ayarlar, hook'lar ve MCP sunucuları sormadan kod çalıştırabilir.", folder),
    { title: t("Bu klasöre güveniyor musun?"), kind: "warning" },
  );
  if (!confirmed) throw new Error(t("Klasöre güvenilmediği için oturum başlatılmadı."));
  trust(folder);
}

const trust = (folder: string) => writeList(KEY, [...readList(KEY), folder]);

/** What is put into the folder later, such as a cloned project, is still asked about. */
export function trustAlone(folder: string) {
  writeList(KEY, readList(KEY).filter((path) => path !== folder));
  if (!readList(ALONE).includes(folder)) writeList(ALONE, [...readList(ALONE), folder]);
}

/** Finds, fetches and installs a new version; goes on while the settings are closed. */

import { ask } from "@tauri-apps/plugin-dialog";
import * as api from "./api";
import { explain, t } from "./i18n";
import { Store } from "./store";

export type UpdateState =
  | { kind: "unknown" | "checking" | "newest" }
  /** With a problem, the last try to get it failed. */
  | { kind: "found"; version: string; problem?: string }
  /** `share` goes from 0 to 1; null while the size is not known. */
  | { kind: "loading"; version: string; share: number | null }
  | { kind: "ready"; version: string }
  | { kind: "installing"; version: string }
  | { kind: "failed"; problem: string };

export class Updates extends Store<UpdateState> {
  constructor() {
    super({ kind: "unknown" });
  }

  readonly check = async () => {
    if (!["unknown", "newest", "found", "failed"].includes(this.value.kind)) return;
    this.set({ kind: "checking" });
    try {
      const version = await api.checkUpdate();
      this.set(version === null ? { kind: "newest" } : { kind: "found", version });
    } catch (reason) {
      this.set({ kind: "failed", problem: explain(reason) });
    }
  };

  /** Fetches the version that was found and goes on to install it. */
  readonly update = async () => {
    if (this.value.kind === "ready") return this.install(this.value.version);
    if (this.value.kind !== "found") return;
    const { version } = this.value;
    this.set({ kind: "loading", version, share: null });
    try {
      await api.downloadUpdate(({ done, total }) => {
        // The last news can come after the end.
        if (this.value.kind === "loading") {
          this.set({ kind: "loading", version, share: total ? Math.min(1, done / total) : null });
        }
      });
    } catch (reason) {
      this.set({ kind: "found", version, problem: explain(reason) });
      return;
    }
    await this.install(version);
  };

  private async install(version: string) {
    this.set({ kind: "installing", version });
    try {
      const { running, waiting } = await api.openWork();
      const sure =
        running + waiting === 0 ||
        (await ask(
          t(
            "Çalışan oturum: {0}. Gönderilmemiş mesajı olan sohbet: {1}. Çıkmak oturumları durdurur, bekleyen mesajlar kaybolur.",
            running,
            waiting,
          ),
          { title: t("Kurup yeniden açılsın mı?"), kind: "warning" },
        ));
      // The app ends in the course of it.
      if (sure) await api.installUpdate();
      else this.set({ kind: "ready", version });
    } catch (reason) {
      // Fetched anew with the next try.
      this.set({ kind: "found", version, problem: explain(reason) });
    }
  }
}

export const updates = new Updates();

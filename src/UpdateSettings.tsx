import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import * as api from "./api";
import { percent, t } from "./i18n";
import { Group, Row } from "./SettingsView";
import { useStore } from "./store";
import { updates, type UpdateState } from "./updates";

const RELEASES = "https://github.com/ozanayrikan/cswitchdeck/releases";

function describe(state: UpdateState): string {
  switch (state.kind) {
    case "unknown":
    case "checking":
      return t("Denetleniyor…");
    case "newest":
      return t("En yeni sürümü kullanıyorsun.");
    case "failed":
      return state.problem;
    case "loading":
      return state.share === null ? t("İndiriliyor…") : t("İndiriliyor: {0}", percent(Math.round(state.share * 100)));
    case "installing":
      return t("Kuruluyor…");
    case "found":
      return state.problem ?? t("İndirilir, kurulur ve uygulama yeniden açılır.");
    case "ready":
      return t("İndirildi. Kurmak için uygulama yeniden açılır.");
  }
}

function Action({ state }: { state: UpdateState }) {
  if (state.kind === "loading") return <progress value={state.share ?? undefined} aria-label={t("İndiriliyor…")} />;
  if (state.kind === "found" || state.kind === "ready") {
    return (
      <button className="primary" onClick={() => void updates.update()}>
        {state.kind === "found" ? t("Güncelle") : t("Kur ve yeniden aç")}
      </button>
    );
  }
  if (state.kind === "installing") return null;
  const busy = state.kind !== "newest" && state.kind !== "failed";
  return (
    <button disabled={busy} onClick={() => void updates.check()}>
      {t("Yeniden denetle")}
    </button>
  );
}

type Props = {
  /** Whether the section is open, and not just searched. */
  open: boolean;
  onProblem: (reason: unknown) => void;
};

export function UpdateSettings({ open, onProblem }: Props) {
  const state = useStore(updates);
  const [current, setCurrent] = useState("");
  useEffect(() => {
    getVersion().then(setCurrent, onProblem);
  }, [onProblem]);
  useEffect(() => {
    if (open) void updates.check();
  }, [open]);
  const version = "version" in state ? state.version : null;
  return (
    <>
      <Group>
        <Row label={t("Kurulu sürüm")}>{current}</Row>
        <Row label={version ? t("Yeni sürüm: {0}", version) : t("Güncelleme")} help={describe(state)}>
          <Action state={state} />
        </Row>
        <Row label={t("Neler değişti?")}>
          <button
            onClick={() =>
              void api.openLink(version ? `${RELEASES}/tag/v${version}` : RELEASES).catch(onProblem)
            }
          >
            {t("GitHub'da gör")}
          </button>
        </Row>
      </Group>
    </>
  );
}

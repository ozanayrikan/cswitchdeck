import { t } from "./i18n";
import { CheckIcon, CrossIcon, StopIcon } from "./icons";

export type Outcome = "running" | "unknown" | "done" | "failed" | "stopped";

const look = (outcome: Outcome) => {
  switch (outcome) {
    case "running":
      return [t("Sürüyor"), <span className="dot working" />] as const;
    case "unknown":
      return [t("Sonuç yok"), <span className="dot" />] as const;
    case "failed":
      return [t("Hata"), <CrossIcon />] as const;
    case "stopped":
      return [t("Durduruldu"), <StopIcon />] as const;
    case "done":
      return [t("Tamamlandı"), <CheckIcon />] as const;
  }
};

/** How work goes or went, the same for the steps of a turn and the user's own commands. */
export function Sign({ outcome }: { outcome: Outcome }) {
  const [state, sign] = look(outcome);
  return (
    <span
      className={outcome === "failed" ? "sign bad" : `sign ${outcome}`}
      role="img"
      aria-label={state}
      title={state}
    >
      {sign}
    </span>
  );
}

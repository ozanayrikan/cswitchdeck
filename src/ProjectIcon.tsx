import { t } from "./i18n";
import { createContext, use } from "react";
import { AiIcon, FolderIcon, NoFolderIcon } from "./icons";
import { KIND_ICONS } from "./kindIcons";

/** Language or framework by project path. */
export const KindsContext = createContext<Record<string, string>>({});

export const ProjectIcon = ({ path }: { path: string }) => (
  <KindIcon kind={use(KindsContext)[path]} />
);

export function KindIcon({ kind }: { kind: string | undefined }) {
  const logo = kind ? KIND_ICONS[kind] : undefined;
  if (logo) {
    return (
      <span className="project-icon" title={logo.label} style={{ color: logo.color }}>
        <svg className="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <path d={logo.path} />
        </svg>
      </span>
    );
  }
  if (kind === "scratch") {
    return (
      <span className="project-icon" title={t("Projesiz sohbetler")}>
        <NoFolderIcon />
      </span>
    );
  }
  return kind === "ai" ? (
    <span className="project-icon ai" title={t("Yapay zekâ (Python)")}>
      <AiIcon />
    </span>
  ) : (
    <span className="project-icon">
      <FolderIcon />
    </span>
  );
}

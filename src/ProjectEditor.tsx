import { explain, t, tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { KIND_ICONS } from "./kindIcons";
import { baseName, type Project, type ProjectLook } from "./model";
import { KindIcon } from "./ProjectIcon";

const ICONS = ["folder", "ai", ...Object.keys(KIND_ICONS)];

type Props = {
  project: Project;
  look: ProjectLook;
  /** Icon shown now, chosen or detected. */
  kind: string;
  /** Where the pointer was. */
  at: { x: number; y: number };
  onChange: (change: Partial<ProjectLook>) => void;
  onReset: () => void;
  onRemove: () => void;
  onClose: () => void;
};

/** Name, icon and folder of a project, as shown in CSwitchDeck only. */
export function ProjectEditor({ project, look, kind, at, onChange, onReset, onRemove, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(project.name);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    element.showPopover();
    // Stays inside the window when opened near its edge.
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(at.x + 4, innerWidth - width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(at.y + 4, innerHeight - height - 8))}px`;
  }, [at]);

  // Not left to the browser: it takes letting go of the right button for a
  // click outside, and would close the panel at once.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const before = document.activeElement;
    const onPointer = ({ target }: PointerEvent) => {
      if (target instanceof Node && !panel.current?.contains(target)) close.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (before instanceof HTMLElement) before.focus();
      close.current();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);

  const pickFolder = async () => {
    try {
      const folder = await open({ directory: true, defaultPath: look.folder ?? project.path });
      if (folder) onChange({ folder: folder === project.path ? undefined : folder });
    } catch (reason) {
      setProblem(explain(reason));
    }
  };

  return (
    <div
      className="project-editor glass"
      ref={panel}
      popover="manual"
      role="dialog"
      aria-label={t("{0}: düzenle", project.name)}
    >
      <label>
        <small>{t("Ad")}</small>
        <input
          autoFocus
          value={name}
          placeholder={baseName(project.path)}
          onChange={({ target }) => {
            setName(target.value);
            // At once: the panel can go away without an event to save it on.
            const next = target.value.trim();
            onChange({ name: next === baseName(project.path) ? undefined : next || undefined });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") onClose();
          }}
        />
      </label>
      <div role="group" aria-label={t("İkon")}>
        <small>{t("İkon")}</small>
        <div className="icon-choices">
          {ICONS.map((icon) => (
            <button
              key={icon}
              aria-label={KIND_ICONS[icon]?.label ?? (icon === "ai" ? tr("Yapay zekâ") : t("Klasör"))}
              aria-pressed={icon === kind}
              onClick={() => onChange({ icon })}
            >
              <KindIcon kind={icon} />
            </button>
          ))}
        </div>
      </div>
      <div>
        <small>{t("Yeni sohbetlerin klasörü")}</small>
        <button className="folder-choice" onClick={() => void pickFolder()}>
          <span className="ellipsis" title={look.folder ?? project.path}>
            {look.folder ?? project.path}
          </span>
          <span>{t("Değiştir")}</span>
        </button>
        <small>{t("Eski sohbetler kendi klasöründe kalır.")}</small>
      </div>
      {problem && <p className="note error">{problem}</p>}
      {Object.values(look).some(Boolean) && (
        <button
          className="link"
          onClick={() => {
            setName(baseName(project.path));
            onReset();
          }}
        >
          {t("Özgün hâline döndür")}
        </button>
      )}
      <div className="remove-project">
        <button onClick={onRemove}>{t("Projeyi sil")}</button>
        <small>{t("Listeden kalkar. Klasör ve sohbet geçmişi diskte kalır.")}</small>
      </div>
    </div>
  );
}

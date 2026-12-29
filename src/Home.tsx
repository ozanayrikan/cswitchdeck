import { t } from "./i18n";
import { useMemo, useRef, useState } from "react";
import {
  knownCommands,
  knownHelpers,
  knownModels,
  offered,
  readDefaults,
  writeDefaults,
  type Defaults,
} from "./catalog";
import { isSend } from "./settings";
import type { SectionId } from "./SettingsView";
import { useCommands } from "./Commands";
import { ArrowUpIcon } from "./icons";
import { useFileDrop, usePictures, withFiles, withPictures, type PictureDraft } from "./pictures";
import { PictureStrip } from "./PictureStrip";
import { blocked, dayClock, EFFORT_LABELS, nextFree, type Account, type AccountMode, type Project } from "./model";

/** Entry of the project list that opens the folder picker. */
const ADD_FOLDER = "add-folder";

export type NewSession = {
  cwd: string;
  mode: AccountMode;
  worktree: boolean;
  model: string | null;
  effort: string | null;
  prompt: string | null;
};

type Props = {
  projects: Project[];
  accounts: Account[];
  now: number;
  project: string | null;
  /** Folder for chats that belong to no project. */
  scratch: string | null;
  /** Where its new chats run. */
  folder: string | null;
  mode: AccountMode;
  prompt: string;
  pictureDraft: PictureDraft;
  onPrompt: (prompt: string) => void;
  onProject: (path: string) => void;
  onMode: (mode: AccountMode) => void;
  onAddProject: () => void;
  onSwitch: (number: number) => void;
  /** The first thing that has to be there before a chat can start. */
  missing: Missing | null;
  onSettings: (section: SectionId) => void;
  onStart: (session: NewSession) => void;
};

export type Missing = "claude" | "cswap" | "account";
const MISSING = {
  claude: {
    title: () => t("Claude Code kurulu değil"),
    help: () => t("Sohbetler onunla çalışır. Kurduktan sonra uygulamayı yeniden aç."),
  },
  cswap: {
    title: () => t("cswap kurulu değil"),
    help: () => t("Hesaplar arasında geçişi o yapar. Kurduktan sonra uygulamayı yeniden aç."),
  },
  account: {
    title: () => t("Henüz hesap yok"),
    help: () => t("Başlamak için bir hesapla giriş yap."),
  },
};

export function Home(props: Props) {
  const { accounts, folder, mode, now, project, prompt } = props;
  const [worktree, setWorktree] = useState(false);
  const [defaults, setDefaults] = useState(readDefaults);
  const change = (part: Partial<Defaults>) => {
    writeDefaults(part);
    setDefaults(readDefaults());
  };

  const used =
    mode.kind === "auto"
      ? accounts.find((account) => account.active)
      : accounts.find((account) => account.number === mode.number);
  const limit = used ? blocked(used, now) : null;
  const next = nextFree(accounts, now);
  const free = next?.at === 0 ? next.account : null;

  const [models] = useState(knownModels);
  // The lists come from Claude Code, so a choice may not be in them.
  const { model: shownModel, efforts, effort: shownEffort } = offered(defaults, models);
  const known = useMemo(() => (folder ? [...knownCommands(folder), ...knownHelpers()] : []), [folder]);
  const commands = useCommands(prompt, known, props.onPrompt);

  const pictures = usePictures(props.pictureDraft);
  const form = useRef<HTMLFormElement>(null);
  const over = useFileDrop(form, props.pictureDraft, (paths) => props.onPrompt(withFiles(prompt, paths)));
  const start = () => {
    if (!project || pictures.reading) return;
    props.onStart({
      cwd: project,
      mode,
      worktree: worktree && project !== props.scratch,
      model: shownModel?.value ?? null,
      effort: shownEffort,
      prompt: withPictures(prompt.trim(), pictures.take()) || null,
    });
  };

  return (
    <div className="home">
      <div className="home-column">
        <h1>{t("Sırada ne var?")}</h1>

        {props.missing && (
          <div className="notice glass" data-snow>
            <div>
              <strong>{MISSING[props.missing].title()}</strong>
              <p>{MISSING[props.missing].help()}</p>
            </div>
            <button onClick={() => props.onSettings(props.missing === "account" ? "accounts" : "about")}>
              {t("Ayarları aç")}
            </button>
          </div>
        )}
        {used && limit && (
          <div className="notice glass" data-snow>
            <div>
              <strong>
                {free ? t("{0} hesabının limiti dolu", used.label) : t("Bütün hesapların limiti dolu")}
              </strong>
              {free
                ? limit.until && <p>{t("Sıfırlanma: {0}", dayClock(Date.parse(limit.until)))}</p>
                : next &&
                  next.at < Infinity && (
                    <p>{t("İlk açılacak: {0}, {1}", next.account.label, dayClock(next.at))}</p>
                  )}
            </div>
            {free && (
              <button
                onClick={() =>
                  mode.kind === "auto"
                    ? props.onSwitch(free.number)
                    : props.onMode({ kind: "pinned", number: free.number })
                }
              >
                {t("{0} hesabına geç", free.label)}
              </button>
            )}
          </div>
        )}

        <form
          ref={form}
          className={over ? "composer glass target" : "composer glass"}
          data-snow
          onSubmit={(event) => {
            event.preventDefault();
            start();
          }}
        >
          {commands.list}
          {commands.badge}
          <PictureStrip from={pictures} />
          <textarea
            autoFocus
            rows={4}
            value={prompt}
            placeholder={t("Bir görev tanımla ya da soru sor")}
            aria-label={t("Görev")}
            onChange={({ target }) => props.onPrompt(target.value)}
            onPaste={pictures.onPaste}
            onKeyDown={(event) => {
              if (commands.onKeyDown(event)) return;
              if (isSend(event) && !event.nativeEvent.isComposing) {
                event.preventDefault();
                start();
              }
            }}
          />
          <button className="round primary" disabled={!project || pictures.reading} aria-label={t("Başlat")} title={t("Başlat")}>
            <ArrowUpIcon />
          </button>
        </form>

        <div className="options glass">
          <label>
            <small>{t("Proje")}</small>
            <select
              value={project ?? ""}
              onChange={({ target }) =>
                target.value === ADD_FOLDER
                  ? props.onAddProject()
                  : props.onProject(target.value)
              }
            >
              {!project && <option value="">{t("Proje seç")}</option>}
              {props.projects
                .toSorted((a, b) => Number(b.path === props.scratch) - Number(a.path === props.scratch))
                .map(({ path, name }) => (
                <option key={path} value={path} title={path}>
                  {name}
                </option>
              ))}
              <option value={ADD_FOLDER}>{t("Klasör ekle…")}</option>
            </select>
          </label>
          {project !== props.scratch && (
          <label title={t("Worktree, ajanın dosyaların ayrı bir kopyasında çalışmasını sağlar")}>
            <small>{t("Çalışma yeri")}</small>
            <select
              value={worktree ? "worktree" : "folder"}
              onChange={({ target }) => setWorktree(target.value === "worktree")}
            >
              <option value="folder">{t("Proje klasörü")}</option>
              <option value="worktree">{t("Ayrı worktree")}</option>
            </select>
          </label>
          )}
          <label>
            <small>{t("Hesap")}</small>
            <select
              value={mode.kind === "auto" ? "auto" : mode.number}
              onChange={({ target }) =>
                props.onMode(
                  target.value === "auto"
                    ? { kind: "auto" }
                    : { kind: "pinned", number: Number(target.value) },
                )
              }
            >
              <option value="auto">{t("Otomatik")}</option>
              {accounts.map((account) => (
                <option key={account.number} value={account.number}>
                  {account.number}. {account.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <small>{t("Model")}</small>
            <select value={shownModel?.value} onChange={({ target }) => change({ model: target.value })}>
              {models.map(({ value, name }) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <small>{t("Effort")}</small>
            <select value={shownEffort ?? ""} onChange={({ target }) => change({ effort: target.value })}>
              {efforts.map((level) => (
                <option key={level} value={level}>
                  {t(EFFORT_LABELS[level] ?? level)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </div>
  );
}

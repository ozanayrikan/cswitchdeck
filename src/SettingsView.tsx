import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { ask } from "@tauri-apps/plugin-dialog";
import { AccountsSettings } from "./AccountsSettings";
import type { AutoSwitch } from "./Accounts";
import * as api from "./api";
import { knownModels, offered, readDefaults, writeDefaults, type Defaults } from "./catalog";
import { MODES } from "./ChatView";
import { explain, LANGUAGES, t, tr } from "./i18n";
import { BackIcon } from "./icons";
import { baseName, EFFORT_LABELS, fold, type Account, type Looks } from "./model";
import { chime } from "./notify";
import { UpdateSettings } from "./UpdateSettings";
import {
  ACCENTS,
  changeSettings,
  resetSettings,
  useSettings,
  type Settings,
} from "./settings";

const SECTIONS = [
  ["accounts", tr("Hesaplar")],
  ["general", tr("Genel")],
  ["look", tr("Görünüm")],
  ["chats", tr("Sohbetler")],
  ["news", tr("Bildirimler")],
  ["update", tr("Güncelleme")],
  ["about", tr("Hakkında")],
] as const;
export type SectionId = (typeof SECTIONS)[number][0];

/** What is searched for; rows that do not hold it stay away. */
const QueryContext = createContext("");

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      {title && <h3>{title}</h3>}
      <div>{children}</div>
    </section>
  );
}

type RowProps = { label: string; help?: string; children: ReactNode };

export function Row({ label, help, children }: RowProps) {
  const query = use(QueryContext);
  if (query && !fold(`${label} ${help ?? ""}`).includes(query)) return null;
  return (
    <label className="settings-row">
      <span>
        {label}
        {help && <small>{help}</small>}
      </span>
      {children}
    </label>
  );
}

type ToggleProps = { label: string; help?: string; on: boolean; onChange: (on: boolean) => void };

export const Toggle = ({ label, help, on, onChange }: ToggleProps) => (
  <Row label={label} help={help}>
    <input
      className="switch"
      type="checkbox"
      role="switch"
      checked={on}
      onChange={({ target }) => onChange(target.checked)}
    />
  </Row>
);

type ChoiceProps<T extends string> = {
  label: string;
  help?: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
};

export const Choice = <T extends string>({ label, help, value, options, onChange }: ChoiceProps<T>) => (
  <Row label={label} help={help}>
    <select value={value} onChange={({ target }) => onChange(target.value as T)}>
      {options.map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  </Row>
);

type FlagKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

/** A setting that is on or off. */
function Flag({ name, label, help }: { name: FlagKey; label: string; help?: string }) {
  const settings = useSettings();
  return (
    <Toggle
      label={label}
      help={help}
      on={settings[name]}
      onChange={(on) => changeSettings({ [name]: on })}
    />
  );
}

type Props = {
  section: SectionId;
  onSection: (section: SectionId) => void;
  onClose: () => void;
  accounts: Account[];
  autoSwitch: AutoSwitch;
  now: number;
  onSwitch: (number: number) => void;
  onRefresh: () => Promise<void>;
  /** Where the terminal for signing in begins. */
  folder: string | null;
  looks: Looks;
  onRestore: (path: string) => void;
};

function General({ looks, onRestore }: Pick<Props, "looks" | "onRestore">) {
  const { language, links } = useSettings();
  const removed = Object.entries(looks).filter(([, look]) => look.removed);
  return (
    <>
      <Group>
        <Choice
          label={t("Dil")}
          value={language}
          options={[["system", t("Sistem dili")], ...Object.entries(LANGUAGES)]}
          onChange={(language) => changeSettings({ language })}
        />
        <Choice
          label={t("Bağlantıları aç")}
          value={links}
          options={[
            ["chrome", t("Chrome'da")],
            ["browser", t("Varsayılan tarayıcıda")],
          ]}
          onChange={(links) => changeSettings({ links })}
        />
      </Group>
      {removed.length > 0 && (
        <Group title={t("Listeden kaldırılan projeler")}>
          {removed.map(([path, { name }]) => (
            <Row key={path} label={name ?? baseName(path)} help={path}>
              <button onClick={() => onRestore(path)}>{t("Geri getir")}</button>
            </Row>
          ))}
        </Group>
      )}
    </>
  );
}

const ACCENT_NAMES: Record<keyof typeof ACCENTS, string> = {
  green: tr("Yeşil"),
  blue: tr("Mavi"),
  violet: tr("Mor"),
  amber: tr("Kehribar"),
  rose: tr("Gül"),
};

function Look() {
  const { accent, font, motion, textSize } = useSettings();
  return (
    <>
      <Group>
        <Choice
          label={t("Sohbet yazı boyutu")}
          value={String(textSize)}
          options={[13, 14, 15, 16, 17, 18].map((size) => [String(size), t("{0} punto", size)])}
          onChange={(size) => changeSettings({ textSize: Number(size) })}
        />
        <Choice
          label={t("Sohbet yazı tipi")}
          value={font}
          options={[
            ["reading", t("Okuma")],
            ["system", t("Sistem")],
            ["serif", t("Tırnaklı")],
          ]}
          onChange={(font) => changeSettings({ font })}
        />
        <Choice
          label={t("Vurgu rengi")}
          value={accent}
          options={(Object.keys(ACCENTS) as (keyof typeof ACCENTS)[]).map((key) => [
            key,
            t(ACCENT_NAMES[key]),
          ])}
          onChange={(accent) => changeSettings({ accent })}
        />
      </Group>
      <Group>
        <Flag
          name="shrinkBoard"
          label={t("Sohbet kapanınca düzeni küçült")}
          help={t("Örneğin 3'lü görünümde birini kapatınca 2'li görünüme geçer.")}
        />
        <Flag name="snow" label={t("Başlangıç ekranında kar")} />
        <Choice
          label={t("Animasyonlar")}
          value={motion}
          options={[
            ["system", t("Sistem ayarı")],
            ["none", t("Kapalı")],
          ]}
          onChange={(motion) => changeSettings({ motion })}
        />
      </Group>
    </>
  );
}

function Chats() {
  const { permissionMode, sendWith } = useSettings();
  const [defaults, setDefaults] = useState(readDefaults);
  const change = (part: Partial<Defaults>) => {
    writeDefaults(part);
    setDefaults(readDefaults());
  };
  const [models] = useState(knownModels);
  const { model, efforts, effort } = offered(defaults, models);
  const mod = navigator.userAgent.includes("Mac") ? "⌘ Enter" : "Ctrl + Enter";
  return (
    <>
      <Group title={t("Yeni sohbetler")}>
        <Choice
          label={t("Model")}
          value={model?.value ?? ""}
          options={models.map(({ value, name }) => [value, name])}
          onChange={(model) => change({ model })}
        />
        <Choice
          label={t("Effort")}
          help={t("Effort: yanıt için harcanan düşünme")}
          value={effort ?? ""}
          options={efforts.map((level) => [level, t(EFFORT_LABELS[level] ?? level)])}
          onChange={(effort) => change({ effort })}
        />
        <Choice
          label={t("İzin modu")}
          value={permissionMode}
          options={MODES.map(({ value, label }) => [value, t(label)])}
          onChange={(permissionMode) => changeSettings({ permissionMode })}
        />
      </Group>
      <Group>
        <Choice
          label={t("Mesajı gönder")}
          help={t("Shift + Enter her zaman yeni satır açar.")}
          value={sendWith}
          options={[
            ["enter", "Enter"],
            ["mod", mod],
          ]}
          onChange={(sendWith) => changeSettings({ sendWith })}
        />
        <Flag name="thoughts" label={t("Düşünceleri göster")} />
        <Flag
          name="goOn"
          label={t("Limit açılınca ya da hesap değişince kendiliğinden devam et")}
          help={t("Limit yüzünden duran açık sohbetler, limit sıfırlanınca sürer.")}
        />
      </Group>
    </>
  );
}

function News() {
  const { sound, volume } = useSettings();
  return (
    <>
      <Group title={t("Başka yere bakarken haber ver")}>
        <Flag name="notifyWaiting" label={t("Yanıtımı bekleyince")} />
        <Flag name="notifyDone" label={t("İşini bitirince")} />
        <Flag name="notifyFailed" label={t("Hata verip durunca")} />
      </Group>
      <Group>
        <Flag name="sound" label={t("Ses çal")} />
        {sound && (
          <Row label={t("Ses düzeyi")}>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={volume}
              onChange={({ target }) => changeSettings({ volume: Number(target.value) })}
              onPointerUp={() => chime(false)}
              onKeyUp={() => chime(false)}
            />
          </Row>
        )}
      </Group>
    </>
  );
}

const INSTALL = {
  claude: "https://code.claude.com/docs",
  cswap: "https://github.com/realiti4/claude-swap",
};

function About({ onProblem }: { onProblem: (reason: unknown) => void }) {
  const [version, setVersion] = useState("");
  const [tools, setTools] = useState<api.Tool[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    getVersion().then(setVersion, onProblem);
    api.listTools().then(setTools, onProblem);
  }, [onProblem]);
  const copy = async () => {
    const programs = tools.map(({ name, version }) => `${name} ${version ?? "-"}`);
    const lines = [`CSwitchDeck ${version}`, ...programs, navigator.userAgent];
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
  };
  const reset = async () => {
    const sure = await ask(t("Hesapların, projelerin ve sohbetlerin olduğu gibi kalır."), {
      title: t("Ayarlar varsayılana dönsün mü?"),
      kind: "warning",
    });
    if (sure) resetSettings();
  };
  return (
    <>
      <Group>
        <Row label="CSwitchDeck">{version}</Row>
        {tools.map(({ name, path, version }) => (
          <Row key={name} label={name} help={path ?? t("Kurulu değil")}>
            {path ? (
              (version ?? "?")
            ) : (
              <button onClick={() => void api.openLink(INSTALL[name]).catch(onProblem)}>
                {t("Nasıl kurulur?")}
              </button>
            )}
          </Row>
        ))}
        <Row label={t("Sorun bildirirken")} help={t("Yalnızca sürümler; hesap bilgisi içermez.")}>
          <button onClick={() => void copy().catch(onProblem)}>
            {copied ? t("Kopyalandı") : t("Sürüm bilgilerini kopyala")}
          </button>
        </Row>
      </Group>
      <Group>
        <Row label={t("Varsayılan ayarlar")}>
          <button onClick={() => void reset().catch(onProblem)}>{t("Sıfırla")}</button>
        </Row>
      </Group>
    </>
  );
}

/** Takes the place of the chats, which go on behind it. */
export function SettingsView(props: Props) {
  const { section, onSection, onClose } = props;
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [onProblem] = useState(() => (reason: unknown) => setProblem(explain(reason)));
  const place = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    place.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  const needle = fold(query.trim());
  const content: Record<SectionId, ReactNode> = {
    accounts: <AccountsSettings {...props} onProblem={onProblem} />,
    general: <General looks={props.looks} onRestore={props.onRestore} />,
    look: <Look />,
    chats: <Chats />,
    news: <News />,
    update: <UpdateSettings open={!needle && section === "update"} onProblem={onProblem} />,
    about: <About onProblem={onProblem} />,
  };
  return (
    <div
      className="settings"
      ref={place}
      tabIndex={-1}
      role="region"
      aria-label={t("Ayarlar")}
      onKeyDown={(event) => {
        // The terminal and names being typed have their own use for it.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (event.target instanceof Element && event.target.closest(".terminal-screen")) return;
        if (query) setQuery("");
        else onClose();
      }}
    >
      <nav className="settings-nav">
        <button className="settings-back" onClick={onClose}>
          <BackIcon /> {t("Geri")}
        </button>
        <input
          type="search"
          placeholder={t("Ayarlarda ara")}
          aria-label={t("Ayarlarda ara")}
          value={query}
          onChange={({ target }) => setQuery(target.value)}
        />
        {SECTIONS.map(([id, label]) => (
          <button
            key={id}
            className="nav"
            aria-current={!needle && id === section ? "page" : undefined}
            onClick={() => {
              setQuery("");
              onSection(id);
            }}
          >
            {t(label)}
          </button>
        ))}
      </nav>
      <div className="settings-content">
        {problem && (
          <div className="error" role="alert">
            <span>{problem}</span>
            <button onClick={() => setProblem(null)}>{t("Kapat")}</button>
          </div>
        )}
        <QueryContext value={needle}>
          {SECTIONS.filter(([id]) => needle || id === section).map(([id, label]) => (
            <div className="settings-section" key={id}>
              <h2>{t(label)}</h2>
              {content[id]}
            </div>
          ))}
        </QueryContext>
        {needle && <p className="settings-none">{t("Böyle bir ayar yok.")}</p>}
      </div>
    </div>
  );
}

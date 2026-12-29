import { useEffect, useRef, useState } from "react";
import type { AutoSwitch } from "./Accounts";
import * as api from "./api";
import { Meter, UsageProblem } from "./Accounts";
import { t } from "./i18n";
import { dayClock, freeAt, needsLogin, type Account } from "./model";
import { Choice, Group, Row, Toggle } from "./SettingsView";
import { Shell } from "./terminal";

type Props = {
  accounts: Account[];
  autoSwitch: AutoSwitch;
  now: number;
  onSwitch: (number: number) => void;
  onRefresh: () => Promise<void>;
  folder: string | null;
  onProblem: (reason: unknown) => void;
};

const THRESHOLDS = [50, 60, 70, 75, 80, 85, 90, 95, 98];
const LOOK_MS = 4000;

/** Outlives the page: a sign-in may wait for the browser while the user looks elsewhere. */
let lastShell: Shell | null = null;

/** Limits at which `cswap` moves on, and to which account. */
function Rules({ onProblem }: { onProblem: (reason: unknown) => void }) {
  const [rules, setRules] = useState<api.SwitchRules | null>(null);
  useEffect(() => {
    api.switchRules().then(setRules, onProblem);
  }, [onProblem]);
  if (!rules) return null;
  const change = (key: string, value: string) => {
    api
      .setSwitchRule(key, value || null)
      .then(api.switchRules)
      .then(setRules)
      .catch(onProblem);
  };
  const percents = (key: string): [string, string][] => {
    const own = rules[key];
    const all = new Set([...THRESHOLDS, ...(typeof own === "number" ? [own] : [])]);
    return [...all].sort((a, b) => a - b).map((value) => [String(value), t("Yüzde {0}", value)]);
  };
  const of = (key: string) => String(rules[key] ?? "");
  return (
    <>
      <Choice
        label={t("5 saatlik kullanım şuna varınca geç")}
        value={of("autoswitch.threshold")}
        options={percents("autoswitch.threshold")}
        onChange={(value) => change("autoswitch.threshold", value)}
      />
      <Choice
        label={t("Haftalık kullanım şuna varınca geç")}
        value={of("autoswitch.weeklyThreshold")}
        options={[["", t("Aynı sınır")], ...percents("autoswitch.weeklyThreshold")]}
        onChange={(value) => change("autoswitch.weeklyThreshold", value)}
      />
      <Choice
        label={t("Sıradaki hesap")}
        value={of("autoswitch.strategy")}
        options={[
          ["best", t("En çok hakkı kalan")],
          ["weekly-first", t("Haftalık hakkı en çok kalan")],
          ["consume-first", t("Hakkı en önce sıfırlanacak olan")],
          ["priority-consume-first", t("Öncelik sırasına göre")],
        ]}
        onChange={(value) => change("autoswitch.strategy", value)}
      />
    </>
  );
}

type CardProps = {
  account: Account;
  now: number;
  onSwitch: () => void;
  onChange: (change: api.AccountChange) => void;
  onRun: (command: string) => void;
};

function AccountCard({ account, now, onSwitch, onChange, onRun }: CardProps) {
  const [name, setName] = useState<string | null>(null);
  const { number, label, email, alias, plan, active, disabled } = account;
  const at = freeAt(account, now);
  const login = needsLogin(account);
  const state = login
    ? t("Yeniden giriş gerekli")
    : disabled
      ? t("Otomatik geçişte atlanıyor")
      : at
        ? at < Infinity
          ? t("Dolu, {0} açılır", dayClock(at))
          : t("Dolu")
        : active
          ? t("Kullanılıyor")
          : t("Hazır");
  const dot = login ? "attention" : disabled ? "" : at ? "failed" : "ready";
  const rename = () => {
    const next = name?.trim() ?? "";
    setName(null);
    if (next !== (alias ?? "")) onChange({ kind: "rename", name: next || null });
  };
  return (
    <div className="account-card">
      <div className="account-card-head">
        <span className="avatar">{label[0]?.toUpperCase()}</span>
        <div>
          {name === null ? (
            <strong className="ellipsis">{label}</strong>
          ) : (
            <input
              autoFocus
              value={name}
              placeholder={email}
              aria-label={t("Hesabın adı")}
              onChange={({ target }) => setName(target.value)}
              onBlur={rename}
              onKeyDown={(event) => {
                if (event.key === "Enter") rename();
                if (event.key !== "Escape") return;
                event.preventDefault();
                setName(null);
              }}
            />
          )}
          <small className="ellipsis">{[alias && email, plan].filter(Boolean).join(", ")}</small>
        </div>
        <span className="account-state">
          <span className={`dot ${dot}`} /> {state}
        </span>
      </div>
      <Meter name={t("5 saat")} window={account.fiveHour} now={now} reset />
      <Meter name={t("7 gün")} window={account.sevenDay} now={now} reset />
      <UsageProblem account={account} />
      <div className="account-actions">
        {login ? (
          <button className="primary" onClick={() => onRun(`cswap login ${number}`)}>
            {t("Giriş yap")}
          </button>
        ) : (
          !active && at === 0 && <button className="primary" onClick={onSwitch}>{t("Bu hesaba geç")}</button>
        )}
        <span className="grow" />
        <button onClick={() => setName(alias ?? "")}>{t("Adlandır")}</button>
        {!login && (
          <button onClick={() => onRun(`cswap login ${number}`)}>{t("Girişi yenile")}</button>
        )}
        <button onClick={() => onChange({ kind: "rotation", on: disabled })}>
          {disabled ? t("Geçişe kat") : t("Geçişte atla")}
        </button>
        <button className="danger" onClick={() => onRun(`cswap remove ${number}`)}>
          {t("Kaldır")}
        </button>
      </div>
    </div>
  );
}

/** Where `cswap` asks what it needs to know; nothing typed here is kept by the app. */
function SignIn({ shell, onClose }: { shell: Shell; onClose: () => void }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = place.current;
    if (!element) return;
    element.scrollIntoView({ block: "nearest" });
    return shell.attach(element);
  }, [shell]);
  return (
    <div className="sign-in">
      <div className="sign-in-head">
        <small>{t("Gerisini burada tamamla. Liste kendiliğinden yenilenir.")}</small>
        <button onClick={onClose}>{t("Kapat")}</button>
      </div>
      <div className="sign-in-screen" ref={place} />
    </div>
  );
}

export function AccountsSettings(props: Props) {
  const { accounts, autoSwitch, folder, now, onProblem, onRefresh } = props;
  const [shell, setShell] = useState(lastShell);
  const show = (next: Shell | null) => {
    lastShell?.close().catch(onProblem);
    lastShell = next;
    setShell(next);
  };
  useEffect(() => {
    if (!shell) return;
    const timer = setInterval(() => void onRefresh(), LOOK_MS);
    return () => {
      clearInterval(timer);
      void onRefresh();
    };
  }, [shell, onRefresh]);
  const run = (command: string) => {
    if (!folder) return;
    // A new one each time, as another command may still wait for an answer.
    const next = new Shell(() => folder);
    next.run(command);
    show(next);
  };
  return (
    <>
      {accounts.map((account) => (
        <AccountCard
          key={account.number}
          account={account}
          now={now}
          onSwitch={() => props.onSwitch(account.number)}
          onChange={(change) =>
            void api.changeAccount(account.number, change).then(onRefresh).catch(onProblem)
          }
          onRun={run}
        />
      ))}
      {shell && <SignIn shell={shell} onClose={() => show(null)} />}
      <Group title={t("Hesap ekle")}>
        <Row
          label={t("Tarayıcıda giriş yap")}
          help={t("Aboneliğini tarayıcıda onaylarsın. Kullandığın hesap değişmez.")}
        >
          <button className="primary" onClick={() => run("cswap login")}>
            {t("Giriş yap")}
          </button>
        </Row>
        <Row
          label={t("Claude Code'daki hesabı ekle")}
          help={t("Terminalde zaten giriş yaptığın hesabı listeye alır.")}
        >
          <button onClick={() => run("cswap add")}>{t("Ekle")}</button>
        </Row>
        <Row
          label={t("Anahtarla ekle")}
          help={t("setup-token ya da API anahtarı. Terminale yapıştırırsın, uygulama saklamaz.")}
        >
          <button onClick={() => run("cswap add-token")}>{t("Ekle")}</button>
        </Row>
      </Group>
      <Group title={t("Otomatik geçiş")}>
        <Toggle
          label={t("Limit yaklaşınca başka hesaba geç")}
          help={autoSwitch.problem ?? undefined}
          on={autoSwitch.on}
          onChange={autoSwitch.onChange}
        />
        <Rules onProblem={onProblem} />
      </Group>
    </>
  );
}

import { amountOf, locale, t, percent as showPercent } from "./i18n";
import { useState } from "react";
import { Ring } from "./Ring";
import { SettingsIcon } from "./icons";
import {
  dayClock,
  freeAt,
  needsLogin,
  nextFree,
  totalUsage,
  usagePercent,
  usageProblem,
  type Account,
  type UsageWindow,
} from "./model";

type MeterProps = {
  name: string;
  window: UsageWindow | null;
  now: number;
  /** Also tells when it starts anew. */
  reset?: boolean;
};

export function Meter({ name, window, now, reset }: MeterProps) {
  const percent = usagePercent(window, now);
  return (
    <div className="meter">
      <span>{name}</span>
      <div className="meter-track">
        <div
          className={percent !== null && percent >= 90 ? "meter-fill high" : "meter-fill"}
          style={{ width: `${Math.min(percent ?? 0, 100)}%` }}
        />
      </div>
      <span className="meter-value">{percent === null ? "?" : showPercent(percent)}</span>
      {reset && percent !== null && window?.resetsAt && (
        <small>{t("Sıfırlanma: {0}", dayClock(Date.parse(window.resetsAt)))}</small>
      )}
    </div>
  );
}

/** Says below the meters that they are not current. */
export function UsageProblem({ account }: { account: Account }) {
  const problem = usageProblem(account);
  return problem && <small className="usage-problem">{problem}</small>;
}

type UsageProps = {
  name: string;
  window: "fiveHour" | "sevenDay";
  accounts: Account[];
  now: number;
};

/** Use of all accounts together in one window. */
function TotalUsage({ name, short, window, accounts, now }: UsageProps & { short: string }) {
  const { percent, known } = totalUsage(accounts, window, now);
  const scope =
    known === accounts.length ? t("{0} hesap", known) : t("{0} hesaptan {1} tanesi", accounts.length, known);
  const use =
    percent === null
      ? t("{0}: kullanım bilinmiyor", name)
      : t("Toplam {0} kullanımı: {1} ({2})", name, showPercent(percent), scope);
  const problem = accounts.map(usageProblem).find(Boolean);
  const label = problem ? `${use}. ${problem}` : use;
  return (
    <span className={problem ? "usage old" : "usage"} role="img" aria-label={label} title={label}>
      <Ring percent={percent ?? 0} high={percent !== null && percent >= 90} />
      <span>
        <b>{percent === null ? "?" : showPercent(percent)}</b>
        <small>{short}</small>
      </span>
    </span>
  );
}

export type AutoSwitch = {
  on: boolean;
  /** Why the last check could not do its work. */
  problem: string | null;
  onChange: (on: boolean) => void;
};

type Props = {
  accounts: Account[];
  autoSwitch: AutoSwitch;
  now: number;
  settingsOpen: boolean;
  onSwitch: (number: number) => void;
  onSettings: () => void;
};

/** What can be done with an account in the list. */
function AccountAction({ account, now, onSwitch, onSettings }: Omit<Props, "accounts" | "autoSwitch" | "settingsOpen"> & { account: Account }) {
  if (needsLogin(account)) {
    return (
      <button className="link" onClick={onSettings}>
        {t("Giriş yap")}
      </button>
    );
  }
  const at = freeAt(account, now);
  if (at === Infinity) return <small>{t("Dolu")}</small>;
  if (at) {
    return (
      <small className="opens" title={t("Dolu, {0} açılır", dayClock(at))}>
        {dayClock(at)}
      </small>
    );
  }
  if (account.active) return <span className="badge">{t("etkin")}</span>;
  return (
    <button
      className="link"
      onClick={() => onSwitch(account.number)}
      title={t("Varsayılan hesabı değiştirir; otomatik moddaki tüm oturumları etkiler")}
    >
      {t("geç")}
    </button>
  );
}

/** The active account at the foot of the sidebar; opens the list of all accounts. */
export function Accounts({ accounts, autoSwitch, now, settingsOpen, onSwitch, onSettings }: Props) {
  const [open, setOpen] = useState(false);
  const active = accounts.find((account) => account.active);
  const next = nextFree(accounts, now);
  const full = next !== null && next.at > 0;
  // Said below in more detail.
  const problem = full ? null : autoSwitch.problem;
  const login = accounts.some(needsLogin);
  // Whole words fit next to the settings button in Turkish, but not in most other languages.
  const width = locale() === "tr" ? "long" : "short";

  return (
    <div className="accounts">
      {open && (
        <div className="account-list">
          {accounts.map((account) => (
            <div className="account" key={account.number}>
              <div className="account-head">
                <span className="ellipsis" title={account.email}>
                  {account.number}. {account.label}
                </span>
                <AccountAction {...{ account, now, onSwitch, onSettings }} />
              </div>
              <Meter name={t("5 saat")} window={account.fiveHour} now={now} />
              <Meter name={t("7 gün")} window={account.sevenDay} now={now} />
              <UsageProblem account={account} />
            </div>
          ))}
          <label className="auto-switch" title={t("Etkin hesap limitine yaklaşınca ötekine geçer")}>
            <span>{t("Otomatik geçiş")}</span>
            <input
              className="switch"
              type="checkbox"
              role="switch"
              checked={autoSwitch.on}
              onChange={({ target }) => autoSwitch.onChange(target.checked)}
            />
          </label>
          {problem && <small className="auto-problem">{problem}</small>}
          <button className="link manage" onClick={onSettings}>
            {t("Hesapları yönet…")}
          </button>
        </div>
      )}
      <div className="account-foot">
        <button
          className="account-button"
          aria-expanded={open}
          title={active && [active.email, active.plan].filter(Boolean).join(", ")}
          onClick={() => setOpen(!open)}
        >
          <span className="avatar">
            {active ? active.label[0]?.toLocaleUpperCase(locale()) : "?"}
          </span>
          <span className="account-name">
            <span className="ellipsis">
              {full ? t("Bütün hesaplar dolu") : (active?.label ?? t("Hesap yok"))}
              {problem && (
                <span className="dot attention" role="img" aria-label={problem} title={problem} />
              )}
            </span>
            {full && next.at < Infinity ? (
              <small className="ellipsis">
                {t("Sıradaki: {0}, {1}", dayClock(next.at), next.account.label)}
              </small>
            ) : (
              <span className="usages">
                <TotalUsage
                  name={t("5 saat")}
                  short={amountOf(5, "hour", width)}
                  window="fiveHour"
                  accounts={accounts}
                  now={now}
                />
                <TotalUsage
                  name={t("7 gün")}
                  short={amountOf(7, "day", width)}
                  window="sevenDay"
                  accounts={accounts}
                  now={now}
                />
              </span>
            )}
          </span>
        </button>
        <button
          className="round gear"
          aria-pressed={settingsOpen}
          aria-label={login ? t("Ayarlar, bir hesap giriş bekliyor") : t("Ayarlar")}
          title={t("Ayarlar")}
          onClick={onSettings}
        >
          <SettingsIcon />
          {login && <span className="dot attention" />}
        </button>
      </div>
    </div>
  );
}

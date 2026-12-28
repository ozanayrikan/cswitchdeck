import { t, tr } from "./i18n";
import { useEffect } from "react";
import { useBranch } from "./Branch";
import { useChat, type Chat } from "./chat";
import { sumChanges } from "./details";
import { FolderContext } from "./FileName";
import { compactNumber, dollars, modelName, shortTime } from "./model";
import { FactList, FileList, Lines } from "./TurnFooter";

const CATEGORIES: Record<string, string> = {
  "System prompt": tr("Sistem metni"),
  "System tools": tr("Araçlar"),
  "MCP tools": tr("MCP araçları"),
  "MCP server instructions": tr("MCP yönergeleri"),
  "Custom agents": tr("Ajanlar"),
  "Memory files": tr("Bellek dosyaları"),
  Skills: tr("Beceriler"),
  Messages: tr("Mesajlar"),
  "Autocompact buffer": tr("Özetleme payı"),
  "Free space": tr("Boş"),
};
const SERVER: Record<string, { rank: number; dot: string; text: string }> = {
  failed: { rank: 0, dot: "failed", text: tr("bağlanamadı") },
  "needs-auth": { rank: 1, dot: "attention", text: tr("giriş gerekli") },
  pending: { rank: 2, dot: "working", text: tr("bağlanıyor") },
  connected: { rank: 3, dot: "ready", text: tr("bağlı") },
  disabled: { rank: 4, dot: "", text: tr("kapalı") },
};
const serverState = (status: string) => SERVER[status] ?? { rank: 2, dot: "", text: status };

function Names({ title, names }: { title: string; names: string[] }) {
  if (names.length === 0) return null;
  return (
    <details className="names">
      <summary>
        <span>{title}</span>
        <span>{names.length}</span>
      </summary>
      <ul>
        {names.map((name) => (
          <li key={name} className="ellipsis" title={name}>
            {name}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Everything about the session as a whole. */
export function SessionTab({ chat }: { chat: Chat }) {
  const state = useChat(chat);
  const { facts, contextTokens, compactAt, busy } = state;
  const branch = useBranch(chat);
  const running = facts.version !== null;
  // Also when the process has just started, and after every turn.
  useEffect(() => chat.refreshDetails(), [chat, busy, running]);

  const files = sumChanges(state.items);
  const used = facts.categories.filter(({ kind, tokens }) => kind === "used" && tokens > 0);
  const largest = Math.max(1, ...used.map(({ tokens }) => tokens));
  const full = compactAt ?? facts.maxTokens;
  const servers = facts.servers.toSorted(
    (a, b) => serverState(a.status).rank - serverState(b.status).rank,
  );
  const failedHooks = facts.hooks.filter(({ failures }) => failures > 0);

  return (
    <FolderContext value={chat.folder}>
      <div className="session-tab">
        {!running && (
          <p className="hint">{t("Ayrıntıların bir kısmı, bu sohbete mesaj yazmaya başlayınca gelir.")}</p>
        )}
        <section>
          <h3>{t("Bağlam")}</h3>
          <FactList
            facts={[
              [
                t("Dolu"),
                contextTokens !== null &&
                  (full
                    ? t("{0} / {1} token", compactNumber(contextTokens), compactNumber(full))
                    : t("{0} token", compactNumber(contextTokens))),
              ],
              [t("Özetlenir"), compactAt !== null && t("{0} token dolunca", compactNumber(compactAt))],
            ]}
          />
          <ul className="bars">
            {used
              .toSorted((a, b) => b.tokens - a.tokens)
              .map(({ name, tokens }) => (
                <li key={name}>
                  <span>{t(CATEGORIES[name] ?? name)}</span>
                  <i>
                    <b style={{ width: `${(tokens / largest) * 100}%` }} />
                  </i>
                  <span>{compactNumber(tokens)}</span>
                </li>
              ))}
          </ul>
        </section>
        <section>
          <h3>{t("Kullanım")}</h3>
          <FactList
            facts={[
              [t("Tahmini maliyet"), state.cost > 0 && dollars(state.cost)],
              [t("Model süresi"), facts.apiMs !== null && shortTime(facts.apiMs)],
              [
                t("Satır"),
                facts.added + facts.removed > 0 && `+${facts.added} −${facts.removed}`,
              ],
            ]}
          />
          <p className="hint">
            {t("Sohbet burada son başlatıldığından beri. Maliyet liste fiyatıyla hesaplanır, aboneliğe ayrıca eklenmez.")}
          </p>
        </section>
        {files.length > 0 && (
          <section>
            <h3>
              {t("Değişen dosyalar")}{" "}<Lines changes={files} />
            </h3>
            <FileList files={files} />
          </section>
        )}
        {servers.length > 0 && (
          <section>
            <h3>{t("MCP sunucuları")}</h3>
            <ul className="servers">
              {servers.map(({ name, status }) => (
                <li key={name}>
                  <span className={`dot ${serverState(status).dot}`} />
                  <span className="ellipsis">{name}</span>
                  <small>{t(serverState(status).text)}</small>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h3>{t("Ortam")}</h3>
          <FactList
            facts={[
              [t("Klasör"), chat.folder],
              [t("Dal"), branch],
              [t("Hesap"), facts.account],
              [t("Model"), state.model && modelName(state.model)],
              ["Claude Code", facts.version],
              [t("Yanıt biçimi"), facts.outputStyle],
              [t("Hızlı kip"), facts.fast && (facts.fast === "off" ? t("kapalı") : t("açık"))],
              [t("Oturum no"), chat.id],
            ]}
          />
        </section>
        <section>
          <h3>{t("Yüklenenler")}</h3>
          <Names title={t("Araç")} names={facts.tools} />
          <Names title={t("Bellek dosyası")} names={facts.memory.map(({ path }) => path)} />
          <Names title={t("Beceri")} names={facts.skills} />
          <Names title={t("Eklenti")} names={facts.plugins} />
          <Names
            title={failedHooks.length > 0 ? t("Kanca, {0} tanesi hata verdi", failedHooks.length) : t("Kanca")}
            names={facts.hooks.map(
              ({ name, runs, failures }) =>
                [t("{0}: {1} kez", name, runs), failures > 0 && t("{0} hata", failures)].filter(Boolean).join(", "),
            )}
          />
        </section>
      </div>
    </FolderContext>
  );
}

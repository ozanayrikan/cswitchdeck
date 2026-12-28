import { t } from "./i18n";
import { createContext, useEffect, useState } from "react";
import { runningTools, type Conversation, type Item, type Phase } from "./conversation";
import { isAgent, toolName } from "./Messages";
import { compactNumber, elapsed, shortTime } from "./model";

/** Conversations at work outside this window, such as in a terminal. */
export const ElsewhereContext = createContext<string[]>([]);

const phaseText = (phase: Phase) =>
  phase.kind === "retry"
    ? t("Yeniden deneniyor ({0}/{1})", phase.attempt, phase.max)
    : phase.kind === "compacting"
      ? t("Sohbet özetleniyor")
      : t("Düşünüyor");

/** Says in words what goes on. */
export function activity({ items, phase }: Pick<Conversation, "items" | "phase">): string {
  if (phase && phase.kind !== "requesting") return phaseText(phase);
  const long = longRunning(items);
  if (long.length > 1) return t("{0} iş sürüyor", long.length);
  if (long[0]) return isAgent(long[0]) ? t("Alt ajan çalışıyor") : t("Komut çalışıyor");
  const tools = runningTools(items).map(({ name }) => name);
  if (tools.length === 0) {
    if (phase) return phaseText(phase);
    const last = items.findLast(({ kind }) => kind !== "user");
    return last?.kind === "text" && last.streaming ? t("Yazıyor") : t("Düşünüyor");
  }
  return [...new Set(tools.map(toolName))].join(", ");
}

/** Work that takes its time. */
const longRunning = (items: Item[]) =>
  runningTools(items).filter((tool) => tool.name === "Bash" || isAgent(tool));

/** What goes on under a conversation that is being answered. */
export function Working({ state }: { state: Conversation }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const { turn, phase } = state;
  const tokens = turn ? turn.written + turn.writing : 0;
  return (
    <div className="at-work">
      <div className="working-line">
        <div className="thinking-dots" aria-hidden>
          <i />
          <i />
          <i />
        </div>
        <span role="status" className={phase?.kind === "retry" ? "ellipsis bad" : "ellipsis"}>
          {activity(state)}
        </span>
        {turn && (
          <small>
            <span className="more">
              {turn.firstMs !== null && t("ilk yanıt {0}", shortTime(turn.firstMs)) + ", "}
              {turn.thinking > 0 && t("düşünme {0} token", compactNumber(turn.thinking)) + ", "}
            </span>
            {tokens > 0 && <span className="tokens">{t("↓ {0} token", compactNumber(tokens))}, </span>}
            {elapsed(turn.startedAt, now)}
          </small>
        )}
      </div>
    </div>
  );
}

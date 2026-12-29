import { t } from "./i18n";
import { createContext, useEffect, useState } from "react";
import { runningTools, type Conversation, type Draft, type Item, type Phase } from "./conversation";
import { Markdown } from "./Markdown";
import { isAgent, toolName, toolSubject } from "./Messages";
import { compactNumber, elapsed, shortTime } from "./model";

/** Conversations at work outside this window, such as in a terminal. */
export const ElsewhereContext = createContext<string[]>([]);

const phaseText = (phase: Phase) =>
  phase.kind === "retry"
    ? t("Yeniden deneniyor ({0}/{1})", phase.attempt, phase.max)
    : phase.kind === "compacting"
      ? t("Sohbet özetleniyor")
      : t("Modelin yanıtı bekleniyor");

/** Silence shorter than this is usual. */
const QUIET_MS = 15_000;

/** How long nothing has come, when that is worth telling; a tool that runs has its own line. */
export function quietFor({ heardAt, turn, items }: Conversation, now: number): number | null {
  if (heardAt === null || !turn || runningTools(items).length > 0) return null;
  const quiet = now - Math.max(heardAt, turn.startedAt);
  return quiet >= QUIET_MS ? quiet : null;
}

/** Only whole texts with valid escapes, so that each can be parsed. */
const SUBJECT =
  /"(file_path|description|pattern|query|url)"\s*:\s*("(?:[^"\\\p{Cc}]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")/gu;

/** What a call is about, from the part of its input that is written. */
export function draftSubject({ json }: Extract<Draft, { kind: "tool" }>): string {
  const fields = json.slice(0, 4000).matchAll(SUBJECT);
  return toolSubject(Object.fromEntries(Array.from(fields, ([, name, text]) => [name, JSON.parse(text ?? '""')])));
}

/** The first line of a command, or what an agent was asked for. */
const workSubject = ({ name, input }: ReturnType<typeof runningTools>[number]) =>
  name === "Bash" && typeof input.command === "string"
    ? (input.command.trim().split("\n")[0] ?? "")
    : toolSubject(input);

const about = (what: string, subjects: string[]) => [what, subjects.filter(Boolean).join(", ")].filter(Boolean).join(": ");

/** Says in words what goes on. */
export function activity({ items, phase, draft }: Pick<Conversation, "items" | "phase" | "draft">): string {
  if (phase && phase.kind !== "requesting") return phaseText(phase);
  if (draft?.kind === "thinking") return t("Düşünüyor");
  if (draft) return [t("Hazırlanıyor: {0}", toolName(draft.name)), draftSubject(draft)].filter(Boolean).join(", ");
  const long = longRunning(items);
  if (long.length > 1) return about(t("{0} iş sürüyor", long.length), long.map(workSubject));
  if (long[0]) return about(isAgent(long[0]) ? t("Alt ajan çalışıyor") : t("Komut çalışıyor"), [workSubject(long[0])]);
  const tools = runningTools(items);
  if (tools.length === 0) {
    if (phase) return phaseText(phase);
    const last = items.findLast(({ kind }) => kind !== "user");
    return last?.kind === "text" && last.streaming ? t("Yazıyor") : t("Düşünüyor");
  }
  const names = [...new Set(tools.map(({ name }) => toolName(name)))].join(", ");
  return about(names, tools.map(({ input }) => toolSubject(input)));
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
  const { turn, phase, draft } = state;
  const quiet = quietFor(state, now);
  const tokens = turn ? turn.written + turn.writing : 0;
  return (
    <div className="at-work">
      {draft?.kind === "thinking" && draft.text.trim() && (
        <div className="thought">
          <Markdown text={draft.text} />
        </div>
      )}
      <div className="working-line">
        <div className="thinking-dots" aria-hidden>
          <i />
          <i />
          <i />
        </div>
        <span role="status" title={activity(state)} className={phase?.kind === "retry" ? "ellipsis bad" : "ellipsis"}>
          {activity(state)}
        </span>
        {turn && (
          <small>
            <span className="more">
              {turn.firstMs !== null && t("ilk yanıt {0}", shortTime(turn.firstMs)) + ", "}
              {!draft && turn.thinking > 0 && t("düşünme {0} token", compactNumber(turn.thinking)) + ", "}
            </span>
            {quiet !== null && <span className="bad">{t("{0} süredir yeni bir şey gelmedi", elapsed(0, quiet))}, </span>}
            {draft?.kind === "thinking" && turn.thinking > 0 && t("düşünme {0} token", compactNumber(turn.thinking)) + ", "}
            {draft?.kind === "tool" && draft.json && t("{0} karakter yazıldı", compactNumber(draft.json.length)) + ", "}
            {tokens > 0 && <span className="tokens">{t("↓ {0} token", compactNumber(tokens))}, </span>}
            {elapsed(turn.startedAt, now)}
          </small>
        )}
      </div>
    </div>
  );
}

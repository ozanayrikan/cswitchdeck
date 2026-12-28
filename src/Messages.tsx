import { t, tr } from "./i18n";
import { Fragment, use, memo, useState } from "react";
import { groupSteps, type Item, type Json, type Step } from "./conversation";
import { FileName, TextWithFiles } from "./FileName";
import { clock, modelName, shortTime } from "./model";
import { Lines, TurnFooter } from "./TurnFooter";
import { LiveContext, LiveLine } from "./Live";
import { CheckIcon, CrossIcon } from "./icons";
import { Chart } from "./Chart";
import { CHART } from "./toolNames";
import { AgentsContext, recipient } from "./agents";
import { Gallery, Thumb } from "./Thumbs";
import { imagesIn, isNameOf, stepImage } from "./images";
import { splitPictures } from "./pictures";
import { Markdown } from "./Markdown";

const TOOL_NAMES: Record<string, string> = {
  Bash: tr("Komut"),
  Read: tr("Oku"),
  Edit: tr("Düzenle"),
  MultiEdit: tr("Düzenle"),
  Write: tr("Yaz"),
  Grep: tr("Ara"),
  Glob: tr("Dosya bul"),
  WebSearch: tr("Web'de ara"),
  WebFetch: tr("Sayfa oku"),
  Agent: tr("Alt ajan"),
  Task: tr("Alt ajan"),
  TodoWrite: tr("Yapılacaklar"),
  TaskCreate: tr("Göreve ekle"),
  TaskUpdate: tr("Görevi güncelle"),
  TaskList: tr("Görevlere bak"),
  ToolSearch: tr("Araç bul"),
  TaskGet: tr("Göreve bak"),
  TaskStop: tr("İşi durdur"),
  TaskOutput: tr("İşin çıktısına bak"),
  SendMessage: tr("Ajana mesaj"),
  ListAgents: tr("Ajanları listele"),
  Skill: tr("Beceri"),
  Monitor: tr("İzle"),
  LSP: tr("Kod bilgisi"),
  NotebookEdit: tr("Not defterini düzenle"),
  ScheduleWakeup: tr("Sonra devam et"),
  CronCreate: tr("Zamanla"),
  CronDelete: tr("Zamanlamayı sil"),
  CronList: tr("Zamanlamalara bak"),
  PushNotification: tr("Bildirim gönder"),
  ReportFindings: tr("Bulguları bildir"),
  EnterPlanMode: tr("Plana geç"),
  EnterWorktree: tr("Worktree'ye geç"),
  ExitWorktree: tr("Worktree'den çık"),
  ExitPlanMode: tr("Plan"),
  AskUserQuestion: tr("Soru"),
  mcp__shiftdeck__show_chart: tr("Grafik"),
  mcp__shiftdeck__show_page: tr("Sayfa göster"),
  mcp__shiftdeck__browser_open: tr("Tarayıcıda aç"),
  mcp__shiftdeck__browser_read: tr("Sayfayı oku"),
  mcp__shiftdeck__browser_click: tr("Sayfada tıkla"),
  mcp__shiftdeck__browser_type: tr("Sayfaya yaz"),
  mcp__shiftdeck__browser_screenshot: tr("Ekran görüntüsü"),
  mcp__shiftdeck__browser_run: tr("Sayfada kod çalıştır"),
};
export function toolName(name: string): string {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  const known = TOOL_NAMES[name];
  if (known) return t(known);
  return server && tool ? `${server}: ${tool.replaceAll("_", " ")}` : name;
}

const SUBJECT_FIELDS = [
  "description",
  "subject",
  "summary",
  "file_path",
  "command",
  "pattern",
  "query",
  "url",
  "path",
  "skill",
  "prompt",
  "message",
  "reason",
];
const text = (value: unknown) => (typeof value === "string" ? value : null);

const TASK_NEWS: Record<string, string> = {
  pending: tr("bekliyor"),
  in_progress: tr("başladı"),
  completed: tr("bitti"),
  deleted: tr("silindi"),
};

export function toolSubject(input: Json): string {
  if (typeof input.taskId === "string" && !text(input.subject)) {
    const news = TASK_NEWS[String(input.status)];
    return news ? t("{0}. görev {1}", input.taskId, t(news)) : t("{0}. görev", input.taskId);
  }
  const question = Array.isArray(input.questions) ? (input.questions[0] as Json | undefined) : null;
  if (text(question?.question)) return String(question?.question);
  for (const field of SUBJECT_FIELDS) {
    const value = text(input[field]);
    if (value) return value.split("\n")[0] ?? "";
  }
  return "";
}

/** Whether the subject is the name of a file. */
const isFile = (input: Json) => text(input.file_path) !== null && !text(input.description);

function Diff({ before, after }: { before: string; after: string }) {
  return (
    <pre className="diff">
      {before && before.split("\n").map((line, i) => <del key={i}>{`- ${line}\n`}</del>)}
      {after && after.split("\n").map((line, i) => <ins key={i}>{`+ ${line}\n`}</ins>)}
    </pre>
  );
}

/** Fields each built-in tool's own view shows; the rest is listed below it. */
const SHOWN_FIELDS: Record<string, string[]> = {
  Edit: ["file_path", "old_string", "new_string"],
  Write: ["file_path", "content"],
  Bash: ["command", "description"],
  ExitPlanMode: ["plan"],
};

function MainInput({ name, input }: { name: string; input: Json }) {
  switch (name) {
    case "Edit":
      return (
        <>
          <div className="tool-path">
            <FileName name={text(input.file_path) ?? ""} />
          </div>
          <Diff before={text(input.old_string) ?? ""} after={text(input.new_string) ?? ""} />
        </>
      );
    case "Write":
      return (
        <>
          <div className="tool-path">
            <FileName name={text(input.file_path) ?? ""} />
          </div>
          <Diff before="" after={text(input.content) ?? ""} />
        </>
      );
    case "Bash":
      return <pre>{text(input.command)}</pre>;
    case "ExitPlanMode":
      return <Markdown text={text(input.plan) ?? ""} />;
    default:
      return null;
  }
}

/** Everything a tool is about to do or did; approvals depend on it. */
export function ToolInput({ name, input }: { name: string; input: Json }) {
  const shown = (SHOWN_FIELDS[name] ?? []).filter((field) => text(input[field]) !== null);
  const rest = Object.entries(input).filter(([field]) => !shown.includes(field));
  return (
    <>
      <MainInput name={name} input={input} />
      {rest.length > 0 && <pre>{JSON.stringify(Object.fromEntries(rest), null, 2)}</pre>}
    </>
  );
}

/** How long it took, what it changed, and who allowed it. */
function ToolMeta({ item }: { item: Extract<Item, { kind: "tool" }> }) {
  const { startedAt, endedAt, failed, result, changes, permission, steps } = item;
  const ms = startedAt !== null && endedAt !== null ? endedAt - startedAt : null;
  const exit = failed && /^Exit code (\d+)/.exec(result ?? "")?.[1];
  return (
    <span className="tool-meta">
      {permission && <span className="by">{permission}</span>}
      {steps.length > 0 && <span>{t("{0} işlem", steps.length)}</span>}
      {exit && <span className="bad">{t("çıkış {0}", exit)}</span>}
      <Lines changes={changes} />
      {ms !== null && <time className={ms < 1000 ? "by" : undefined}>{shortTime(ms)}</time>}
    </span>
  );
}

/** What a subagent did, one line for each call. */
export function InnerSteps({ steps }: { steps: Step[] }) {
  return (
    <ul className="inner-steps">
      {steps.map(({ key, name, input, done }) => (
        <li key={key} className="ellipsis">
          <span className={done ? "dot" : "dot working"} /> {toolName(name)} {toolSubject(input)}
        </li>
      ))}
    </ul>
  );
}

function Said({ item }: { item: Extract<Item, { kind: "user" }> }) {
  const { text, paths } = splitPictures(item.text);
  return (
    <div className="bubble">
      {item.command ? (
        <>
          <span className="command">{text.split(/\s/, 1)[0]}</span>
          {text.replace(/^\S+/, "")}
        </>
      ) : (
        <TextWithFiles text={text} />
      )}
      {paths.length > 0 && (
        <div className={paths.length === 1 ? "gallery single" : "gallery"}>
          {paths.map((path, i) => (
            <Thumb key={path} folder="/" name={path} alt={t("Gönderilen görsel {0}", i + 1)} />
          ))}
        </div>
      )}
      {item.images > 0 && <small>{t("{0} görsel", item.images)}</small>}
    </div>
  );
}

type Tool = Extract<Item, { kind: "tool" }>;
export const isAgent = ({ name }: Tool) => name === "Agent" || name === "Task";

/** One line that stays in its place: it says how the work goes, then how it went. */
function ToolRow({ item, current }: { item: Tool; current: boolean }) {
  // What an earlier turn left open does not run any more.
  const live = use(LiveContext) !== null && current;
  const { name, input, result, failed, steps } = item;
  const letter = name === "SendMessage" ? text(input.message) : null;
  const to = recipient(input, use(AgentsContext));
  const running = result === null && live;
  const [state, sign] = running
    ? [t("Sürüyor"), <span className="dot working" />]
    : result === null
      ? [t("Sonuç yok"), <span className="dot" />]
      : failed
        ? [t("Hata"), <CrossIcon />]
        : [t("Tamamlandı"), <CheckIcon />];
  return (
    <details className={`tool${running ? " running" : ""}${letter ? " letter" : ""}`}>
      <summary>
        <span className={failed ? "sign bad" : "sign"} role="img" aria-label={state} title={state}>
          {sign}
        </span>
        <strong>{letter && to ? t("{0} ajanına mesaj", to) : toolName(name)}</strong>
        <span className="ellipsis">
          {isFile(input) ? (
            // Looked for again once the tool may have written it.
            <FileName key={String(result === null)} name={toolSubject(input)} />
          ) : (
            toolSubject(input)
          )}
        </span>
        {running ? <LiveLine tool={item} /> : <ToolMeta item={item} />}
        {letter && <span className="letter-start">{letter}</span>}
      </summary>
      <div className="tool-body">
        {letter ? (
          <Markdown text={letter} />
        ) : (
          <ToolInput key={String(result === null)} name={name} input={input} />
        )}
        {steps.length > 0 && <InnerSteps steps={steps} />}
        {result && (!letter || failed) && <pre className={failed ? "failed" : ""}>{result}</pre>}
      </div>
    </details>
  );
}

const ItemView = memo(function ItemView({ item, current }: { item: Item; current: boolean }) {
  switch (item.kind) {
    case "user":
      return <Said item={item} />;
    case "text":
      return item.text ? <Markdown text={item.text} /> : null;
    case "thinking":
      return (
        <div className="thought">
          {item.text.trim() ? <Markdown text={item.text} /> : <span>{t("Düşündü")}</span>}
          {item.ms !== null && item.ms >= 1000 && (
            <time title={t("{0} düşündü", shortTime(item.ms))}>{shortTime(item.ms)}</time>
          )}
        </div>
      );
    case "tool":
      return item.name === CHART && !item.failed ? (
        <Chart input={item.input} />
      ) : (
        <ToolRow item={item} current={current} />
      );
    case "turn":
      return <TurnFooter at={item.at} summary={item.summary} />;
    case "notice":
      return <p className={`note ${item.tone}`}>{item.text}</p>;
  }
});

/** When it was said and by which model; shown while the pointer is on it. */
function Stamp({ item }: { item: Item }) {
  if ((item.kind !== "user" && item.kind !== "text") || !item.at) return null;
  const model = item.kind === "text" ? item.model : null;
  return (
    <small className="stamp">
      {[clock(item.at), model && modelName(model)].filter(Boolean).join(", ")}
    </small>
  );
}

function Row({ item, marked, seen, current = false }: { item: Item; marked: boolean; /** Of the turn that goes on, or was the last. */ current?: boolean; /** Images that the steps show already. */ seen?: string[] }) {
  const named = item.kind === "text" && !item.streaming ? imagesIn(item.text) : [];
  const images = named.filter((name) => !seen?.some((path) => isNameOf(name, path)));
  return (
    <div className={`item ${item.kind}`} data-marked={marked ? "" : undefined}>
      <ItemView item={item} current={current} />
      {images.length > 0 && <Gallery names={images} />}
      <Stamp item={item} />
    </div>
  );
}

/** Steps in a row: only thoughts and the latest show until the user asks for the rest, or for `all`. */
const LONG_THOUGHT_MS = 10_000;
/** What was thought is not always told; that alone is worth a line only when it took long. */
const isTold = (item: Item) =>
  item.kind !== "thinking" || item.text.trim() !== "" || (item.ms ?? 0) >= LONG_THOUGHT_MS;

function Steps({ steps: every, marked, all }: { steps: Item[]; marked?: string; all: boolean }) {
  const steps = every.filter(isTold);
  const isMarked = (item: Item) => marked !== undefined && item.uuid === marked;
  const [open, setOpen] = useState(() => steps.some(isMarked));
  const isShown = (item: Item, i: number) =>
    i === steps.length - 1 || (item.kind === "thinking" && item.text.trim() !== "");
  const hidden = steps.filter((item, i) => !isShown(item, i));
  if (steps.length === 0) return null;
  const shown = open || all ? steps : steps.filter(isShown);
  const failed = hidden.filter((item) => item.kind === "tool" && item.failed).length;
  return (
    <div className="steps">
      {!all && hidden.length > 0 && (
      <button className="steps-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={open ? "chevron open" : "chevron"} aria-hidden>
          ›
        </span>
        {open ? t("Önceki işlemleri gizle") : t("{0} önceki işlem", hidden.length)}
        {!open && failed > 0 && ", "}
        {!open && failed > 0 && t("{0} hatalı", failed)}
      </button>
      )}
      {shown.map((item, i) => {
        const image = stepImage(item);
        // Images of steps in a row stand together, below the last of them.
        const next = shown[i + 1];
        const ends = image !== null && !(next && stepImage(next));
        let first = i;
        while (ends && first > 0 && stepImage(shown[first - 1] as Item)) first -= 1;
        const names = ends ? shown.slice(first, i + 1).flatMap((step) => stepImage(step) ?? []) : [];
        return (
          <Fragment key={item.key}>
            <Row item={item} marked={isMarked(item)} current={all} />
            {ends && <Gallery names={[...new Set(names)]} />}
          </Fragment>
        );
      })}
    </div>
  );
}

/** The part of `items` from `from` up to `to`. */
export function Messages({
  items,
  from,
  to,
  marked,
  openFrom = items.length,
}: {
  items: Item[];
  from: number;
  to: number;
  marked?: string;
  /** What came on the screen in this turn stays there. */
  openFrom?: number;
}) {
  let end = 0;
  const seen = items.slice(openFrom).flatMap((item) => stepImage(item) ?? []);
  // Grouped before cutting, so that a group keeps its key as the range moves.
  return groupSteps(items).map((group) => {
    const start = end;
    end += group.length;
    const [first] = group;
    if (!first || end <= from || start >= to) return null;
    return (first.kind === "tool" && first.name !== CHART) || first.kind === "thinking" ? (
      <Steps key={first.key} steps={group} marked={marked} all={start >= openFrom} />
    ) : (
      <Row key={first.key} item={first} marked={marked !== undefined && first.uuid === marked} seen={start >= openFrom ? seen : undefined} />
    );
  });
}

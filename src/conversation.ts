/** Turns Claude Code's JSON events into what the chat shows. */

import { t, tr } from "./i18n";
import { CHART } from "./toolNames";
import { readChanges, readPermission, sumChanges, type Change } from "./details";

export type Json = Record<string, unknown>;

/** A tool call inside a subagent. */
export type Step = { key: string; name: string; input: Json; done: boolean };

/** What a finished turn took; null for what stored conversations do not tell. */
export type TurnSummary = {
  ms: number;
  apiMs: number | null;
  firstMs: number | null;
  steps: number;
  input: number | null;
  /** Share of the input that came from the cache, 0 to 1. */
  cached: number | null;
  output: number;
  thinking: number;
  cost: number | null;
  model: string | null;
  files: Change[];
  denied: number;
  /** Why it stopped, when that is unusual. */
  stop: string | null;
};

export type Item =
  | { kind: "turn"; key: string; uuid?: string; at: number | null; summary: TurnSummary }
  | { kind: "user"; key: string; uuid?: string; at?: number | null; text: string; images: number; command?: boolean }
  | { kind: "text"; key: string; uuid?: string; at?: number | null; model?: string | null; text: string; streaming: boolean }
  | { kind: "thinking"; key: string; uuid?: string; text: string; ms: number | null }
  | {
      kind: "tool";
      key: string;
      uuid?: string;
      name: string;
      input: Json;
      result: string | null;
      failed: boolean;
      startedAt: number | null;
      endedAt: number | null;
      permission: string | null;
      changes: Change[];
      /** What a subagent did. */
      steps: Step[];
    }
  | { kind: "notice"; key: string; uuid?: string; text: string; tone: "info" | "error" };

export type Permission = {
  requestId: string;
  tool: string;
  input: Json;
  reason: string | null;
  suggestions: unknown[];
};

export type SlashCommand = {
  name: string;
  description: string;
  /** Which arguments it takes. */
  hint: string;
  aliases: string[];
  /** Belongs to the project, so other folders do not have it. */
  local?: boolean;
  /** Can also be named in the middle of a message. */
  skill?: boolean;
  /** Not a command, but something the message can ask to use. */
  kind?: "agent" | "tool";
};

export type Model = {
  /** What `set_model` takes. */
  value: string;
  /** Full id, as events name it. */
  id: string;
  name: string;
  efforts: string[];
};

/** A command or agent that runs beside the conversation. */
export type Task = {
  id: string;
  /** The tool call that started it. */
  call: string | null;
  agent: boolean;
  title: string;
  detail: string | null;
  state: "running" | "done" | "failed" | "stopped";
  startedAt: number;
  endedAt: number | null;
  /** File with what it wrote so far. */
  output: string | null;
  /** The conversation waits for it. */
  foreground: boolean;
  /** What a subagent is at. */
  step: string | null;
  tokens: number | null;
  tools: number | null;
};

/** What holds up the answer before anything of it is there. */
export type Phase =
  | { kind: "requesting" | "compacting" }
  | { kind: "retry"; attempt: number; max: number };

/** What the model is at that is no item yet. */
export type Draft =
  | { kind: "thinking"; text: string }
  /** `json` is the input as far as it is written. */
  | { kind: "tool"; name: string; json: string };

export type Hook = { name: string; runs: number; failures: number };
/** About the session as a whole. */
export type Facts = {
  version: string | null;
  account: string | null;
  outputStyle: string | null;
  fast: string | null;
  tools: string[];
  servers: { name: string; status: string; tools: string[] }[];
  agents: { name: string; description: string }[];
  skills: string[];
  plugins: string[];
  hooks: Hook[];
  memory: { path: string; tokens: number }[];
  categories: { name: string; tokens: number; kind: string }[];
  maxTokens: number | null;
  apiMs: number | null;
  added: number;
  removed: number;
};

/** The answer being worked on, or the last one. */
export type Turn = {
  startedAt: number;
  /** Tokens written in messages that are complete. */
  written: number;
  /** The message being written, and its tokens so far. */
  message: string | null;
  writing: number;
  thinking: number;
  /** Time to the first word of the answer. */
  firstMs: number | null;
};
export const newTurn = (startedAt: number): Turn => ({
  startedAt,
  written: 0,
  message: null,
  writing: 0,
  thinking: 0,
  firstMs: null,
});

export type Conversation = {
  phase: Phase | null;
  draft: Draft | null;
  /** When the process last said anything; null for one that is not ours. */
  heardAt: number | null;
  facts: Facts;
  /** Estimated cost since the process started, in dollars. */
  cost: number;
  /** Time spent in the model since the process started. */
  apiTotal: number;
  /** Key of the last item that is not part of the present turn. */
  turnAfter: string | null;
  turn: Turn | null;
  items: Item[];
  busy: boolean;
  /** Shells and agents that run on, also between turns. */
  background: number;
  /** Also the finished ones, oldest first. */
  tasks: Task[];
  permissions: Permission[];
  commands: SlashCommand[];
  models: Model[];
  model: string | null;
  effort: string | null;
  permissionMode: string | null;
  /** Tokens the last request put in front of the model. */
  contextTokens: number | null;
  /** Tokens at which the conversation is summarised; null when unknown or off. */
  compactAt: number | null;
};

export const emptyConversation: Conversation = {
  phase: null,
  draft: null,
  heardAt: null,
  facts: {
    version: null,
    account: null,
    outputStyle: null,
    fast: null,
    tools: [],
    servers: [],
    agents: [],
    skills: [],
    plugins: [],
    hooks: [],
    memory: [],
    categories: [],
    maxTokens: null,
    apiMs: null,
    added: 0,
    removed: 0,
  },
  cost: 0,
  apiTotal: 0,
  turnAfter: null,
  turn: null,
  items: [],
  busy: false,
  background: 0,
  tasks: [],
  permissions: [],
  commands: [],
  models: [],
  model: null,
  effort: null,
  permissionMode: null,
  contextTokens: null,
  compactAt: null,
};

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const object = (value: unknown): Json => (isObject(value) ? value : {});
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);
const string = (value: unknown): string | null => (typeof value === "string" ? value : null);
const number = (value: unknown): number => (typeof value === "number" ? value : 0);

const nameList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map((entry) => (typeof entry === "string" ? entry : String(object(entry).name)))
    : [];
function timeOf(event: Json): number | null {
  const at = Date.parse(string(event.timestamp) ?? "");
  return Number.isNaN(at) ? null : at;
}

function contentBlocks(event: Json): Json[] {
  const content = object(event.message).content;
  return typeof content === "string" ? [{ type: "text", text: content }] : objects(content);
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  return objects(content)
    .map((block) => string(block.text) ?? (block.type === "image" ? "[görsel]" : ""))
    .filter(Boolean)
    .join("\n");
}

/** What the user typed, without the tags Claude Code wraps around it. */
type UserText = { text: string; notice: boolean; command?: boolean };

export function readUserText(raw: string): UserText {
  const command = /<command-name>([\s\S]*?)<\/command-name>/.exec(raw)?.[1];
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw)?.[1] ?? "";
    return { text: `${command.trim()} ${args.trim()}`.trim(), notice: false, command: true };
  }
  const output = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(raw)?.[1];
  if (output !== undefined) return { text: output.trim(), notice: true };
  if (raw.startsWith("[Request interrupted")) return { text: t("Durduruldu."), notice: true };
  if (raw.startsWith("<task-notification>")) return { text: "", notice: true };
  return {
    text: raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim(),
    notice: false,
  };
}

const push = (state: Conversation, ...items: Item[]): Conversation =>
  items.length === 0 ? state : { ...state, items: [...state.items, ...items] };

/** Changes the newest item that matches; older ones are never touched. */
function changeLast<K extends Item["kind"]>(
  state: Conversation,
  kind: K,
  matches: (item: Extract<Item, { kind: K }>) => boolean,
  change: (item: Extract<Item, { kind: K }>) => Item,
): Conversation | null {
  const index = state.items.findLastIndex(
    (item) => item.kind === kind && matches(item as Extract<Item, { kind: K }>),
  );
  if (index < 0) return null;
  const items = state.items.slice();
  items[index] = change(items[index] as Extract<Item, { kind: K }>);
  return { ...state, items };
}

/** A message is reported in parts, each with its tokens so far. */
function count(
  state: Conversation,
  id: string | null,
  tokens: number,
  at = Date.now(),
): Conversation {
  const turn = state.turn ?? newTurn(at);
  const same = id === null || id === turn.message;
  return {
    ...state,
    turn: {
      ...turn,
      written: same ? turn.written : turn.written + turn.writing,
      message: id ?? turn.message,
      writing: same ? Math.max(turn.writing, tokens) : tokens,
    },
  };
}

/** What runs right now: tools of the latest step without a result. */
export function runningTools(items: Item[]): Extract<Item, { kind: "tool" }>[] {
  // Messages that wait in line may already stand below them.
  const end = items.findLastIndex(({ kind }) => kind !== "user") + 1;
  const start = items.slice(0, end).findLastIndex(({ kind }) => kind === "turn" || kind === "user");
  return items
    .slice(start + 1, end)
    .flatMap((item) => (item.kind === "tool" && item.result === null ? [item] : []));
}

function onAssistant(state: Conversation, event: Json): Conversation {
  const uuid = string(event.uuid) ?? undefined;
  const usage = object(object(event.message).usage);
  const tokens =
    number(usage.input_tokens) +
    number(usage.cache_read_input_tokens) +
    number(usage.cache_creation_input_tokens);
  const model = string(object(event.message).model);
  let next =
    tokens > 0 ? { ...state, contextTokens: tokens, model: model ?? state.model } : state;
  next = count({ ...next, draft: null }, string(object(event.message).id), number(usage.output_tokens), timeOf(event) ?? undefined);
  const at = timeOf(event);
  const thought = event.thinking_duration_ms ?? event.thinkingDurationMs;
  const ms = typeof thought === "number" ? thought : null;
  contentBlocks(event).forEach((block, i) => {
    const key = `${uuid ?? state.items.length}-${i}`;
    if (block.type === "text") {
      const text = string(block.text) ?? "";
      if (!text.trim()) return;
      next =
        changeLast(
          next,
          "text",
          (item) => item.streaming,
          (item) => ({ ...item, uuid, at, model, text, streaming: false }),
        ) ?? push(next, { kind: "text", key, uuid, at, model, text, streaming: false });
    } else if (block.type === "thinking") {
      const text = string(block.thinking) ?? "";
      if (text.trim() || (ms ?? 0) >= 1000) next = think(next, { kind: "thinking", key, uuid, text, ms });
    } else if (block.type === "tool_use") {
      next = push(next, {
        kind: "tool",
        key: string(block.id) ?? key,
        uuid,
        name: string(block.name) ?? "?",
        input: object(block.input),
        result: null,
        failed: false,
        startedAt: at,
        endedAt: null,
        permission: null,
        changes: [],
        steps: [],
      });
    }
  });
  return next;
}

function onUser(state: Conversation, event: Json): Conversation {
  const uuid = string(event.uuid) ?? undefined;
  const blocks = contentBlocks(event);
  let next = state;
  for (const block of blocks) {
    if (block.type !== "tool_result") continue;
    next =
      changeLast(
        next,
        "tool",
        (item) => item.key === block.tool_use_id,
        (item) => ({
          ...item,
          result: resultText(block.content),
          endedAt: timeOf(event),
          // Those of a subagent's own steps are there already.
          changes: [
            ...item.changes,
            ...readChanges(event.tool_use_result ?? event.toolUseResult, item.input),
          ],
          permission: readPermission(
            event.permissionDecision ??
              objects(event.tool_result_meta).find(({ id }) => id === item.key)?.permission_decision,
          ),
          failed: block.is_error === true,
        }),
      ) ?? next;
    const output = OUTPUT_FILE.exec(resultText(block.content))?.[1];
    const task = output && next.tasks.find(({ call }) => call === block.tool_use_id);
    if (task) next = changeTask(next, task.id, () => ({ output }));
  }
  const images = blocks.filter((block) => block.type === "image").length;
  const raw = blocks
    .filter((block) => block.type === "text")
    .map((block) => string(block.text) ?? "")
    .join("\n");
  const key = uuid ?? `user-${state.items.length}`;
  if (event.isCompactSummary === true) {
    return push(next, { kind: "notice", key, uuid, text: t("Sohbet özetlendi."), tone: "info" });
  }
  const { text, notice, command } = readUserText(raw);
  // Text that a skill adds is not the user's.
  if ((!text && images === 0) || event.isSynthetic === true) return next;
  if (!notice) {
    next = { ...next, turn: newTurn(timeOf(event) ?? Date.now()), turnAfter: key };
  }
  return push(
    next,
    notice
      ? { kind: "notice", key, uuid, text, tone: "info" }
      : { kind: "user", key, uuid, at: timeOf(event), text, images, command },
  );
}

function onStream(state: Conversation, event: Json): Conversation {
  const inner = object(event.event);
  if (inner.type === "message_start") {
    const next = count(
      { ...state, busy: true, phase: null, draft: null },
      string(object(inner.message).id),
      0,
    );
    if (!next.turn || next.turn.firstMs !== null || typeof event.ttft_ms !== "number") return next;
    return { ...next, turn: { ...next.turn, firstMs: event.ttft_ms } };
  }
  if (inner.type === "message_delta") {
    return count(state, null, number(object(inner.usage).output_tokens));
  }
  if (inner.type === "content_block_stop") return state.draft ? { ...state, draft: null } : state;
  if (inner.type === "content_block_start") {
    const { type, name } = object(inner.content_block);
    if (type === "text") {
      const key = `stream-${string(event.uuid) ?? state.items.length}`;
      return push(state, { kind: "text", key, text: "", streaming: true });
    }
    if (type === "thinking") return { ...state, draft: { kind: "thinking", text: "" } };
    if (type === "tool_use") {
      return { ...state, draft: { kind: "tool", name: string(name) ?? "?", json: "" } };
    }
    return state;
  }
  if (inner.type === "content_block_delta") {
    const { thinking, partial_json, text: said } = object(inner.delta);
    const { draft } = state;
    if (draft?.kind === "thinking" && string(thinking)) {
      return { ...state, draft: { ...draft, text: draft.text + string(thinking) } };
    }
    if (draft?.kind === "tool" && string(partial_json)) {
      return { ...state, draft: { ...draft, json: draft.json + string(partial_json) } };
    }
    const text = string(said);
    if (!text) return state;
    return (
      changeLast(
        state,
        "text",
        (item) => item.streaming,
        (item) => ({ ...item, text: item.text + text }),
      ) ?? state
    );
  }
  return state;
}

const TASK_STATES: Record<string, Task["state"]> = {
  completed: "done",
  failed: "failed",
  killed: "stopped",
  stopped: "stopped",
};

function changeTask(state: Conversation, id: unknown, change: (task: Task) => Partial<Task>) {
  return {
    ...state,
    tasks: state.tasks.map((task) => (task.id === id ? { ...task, ...change(task) } : task)),
  };
}

function onTask(state: Conversation, event: Json): Conversation {
  const id = string(event.task_id);
  if (id === null) return state;
  if (event.subtype === "task_started") {
    const task: Task = {
      id,
      call: string(event.tool_use_id),
      agent: event.task_type === "local_agent",
      title: string(event.description) || t("Adsız iş"),
      detail: string(event.prompt),
      state: "running",
      startedAt: Date.now(),
      endedAt: null,
      output: null,
      foreground: event.is_backgrounded === false,
      step: null,
      tokens: null,
      tools: null,
    };
    return { ...state, tasks: [...state.tasks.filter((other) => other.id !== id), task] };
  }
  const patch = object(event.patch);
  const usage = object(event.usage);
  const known = (value: unknown, before: number | null) =>
    typeof value === "number" ? value : before;
  const ended = TASK_STATES[string(event.status ?? patch.status) ?? ""];
  return changeTask(state, id, (task) => ({
    output: string(event.output_file) || task.output,
    foreground: task.foreground && patch.is_backgrounded !== true,
    step: event.subtype === "task_progress" ? string(event.description) : task.step,
    tokens: known(usage.total_tokens, task.tokens),
    tools: known(usage.tool_uses, task.tools),
    ...(ended && { state: ended, endedAt: task.endedAt ?? Date.now() }),
  }));
}

/** Where a started command or agent writes, as its tool result tells. */
const OUTPUT_FILE = /(?:written to|output_file): *(.+?\.output)\b/;

/** What still ran has ended together with the process. */
export const endTasks = (tasks: Task[]): Task[] =>
  tasks.map((task) =>
    task.state === "running" ? { ...task, state: "stopped", endedAt: Date.now() } : task,
  );

const readServers = (value: unknown): Facts["servers"] =>
  objects(value).map(({ name, status, tools }) => ({ name: String(name), status: String(status), tools: nameList(tools) }));

/** Follows what a subagent does, at the call that started it. */
function onSubagent(state: Conversation, parent: string, event: Json): Conversation {
  const blocks = contentBlocks(event);
  const started = blocks.flatMap((block): Step[] =>
    block.type === "tool_use"
      ? [{ key: String(block.id), name: String(block.name), input: object(block.input), done: false }]
      : [],
  );
  const ended = blocks.flatMap((block) => (block.type === "tool_result" ? [block.tool_use_id] : []));
  if (started.length === 0 && ended.length === 0) return state;
  return (
    changeLast(
      state,
      "tool",
      (item) => item.key === parent,
      (item) => ({
        ...item,
        changes: [
          ...item.changes,
          ...item.steps
            .filter(({ key }) => ended.includes(key))
            .flatMap(({ input }) => readChanges(event.tool_use_result, input)),
        ],
        steps: [...item.steps, ...started].map((step) =>
          ended.includes(step.key) ? { ...step, done: true } : step,
        ),
      }),
    ) ?? state
  );
}

function onSystem(state: Conversation, event: Json): Conversation {
  const next = {
    ...state,
    permissionMode: string(event.permissionMode) ?? state.permissionMode,
    model: string(event.model) ?? state.model,
  };
  switch (event.subtype) {
    case "init":
      return {
        ...next,
        commands: next.commands.map((command) =>
          names(command).some((name) => nameList(event.skills).includes(name))
            ? { ...command, skill: true }
            : command,
        ),
        facts: {
          ...next.facts,
          version: string(event.claude_code_version),
          outputStyle: string(event.output_style),
          fast: string(event.fast_mode_state),
          tools: nameList(event.tools),
          servers: next.facts.servers.length > 0 ? next.facts.servers : readServers(event.mcp_servers),
          skills: nameList(event.skills),
          plugins: nameList(event.plugins),
        },
      };
    case "hook_response": {
      const name = string(event.hook_name) ?? "?";
      const failed = event.outcome === "error" || number(event.exit_code) !== 0;
      const { hooks } = next.facts;
      const old = hooks.find((hook) => hook.name === name) ?? { name, runs: 0, failures: 0 };
      const hook = { name, runs: old.runs + 1, failures: old.failures + (failed ? 1 : 0) };
      const rest = hooks.filter((other) => other.name !== name);
      return { ...next, facts: { ...next.facts, hooks: [...rest, hook] } };
    }
    case "status": {
      const { status } = event;
      const phase = status === "requesting" || status === "compacting" ? { kind: status } : null;
      return { ...next, phase: phase as Phase | null, draft: null };
    }
    case "api_retry": {
      const [attempt, max] = [number(event.attempt), number(event.max_retries)];
      return { ...next, phase: { kind: "retry", attempt, max }, draft: null };
    }
    case "thinking_tokens": {
      const turn = next.turn ?? newTurn(Date.now());
      const thinking = turn.thinking + number(event.estimated_tokens_delta);
      return { ...next, turn: { ...turn, thinking } };
    }
    case "turn_duration":
      return finishTurn(next, event);
  }
  if (event.subtype === "compact_boundary") {
    const key = `compact-${string(event.uuid) ?? state.items.length}`;
    return push(next, { kind: "notice", key, text: t("Sohbet özetlendi."), tone: "info" });
  }
  return next;
}

const STOPS: Record<string, string> = {
  max_tokens: tr("Yanıt yarıda kaldı: token sınırı"),
  model_context_window_exceeded: tr("Yanıt yarıda kaldı: bağlam doldu"),
  refusal: tr("Model yanıtlamayı reddetti"),
};

const stopText = (reason: string) => {
  const text = STOPS[reason];
  return text ? t(text) : null;
};

/** Puts what the turn took below it; `event` tells of its end. */
export function finishTurn(state: Conversation, event: Json): Conversation {
  const last = state.items.findLastIndex(({ key }) => key === state.turnAfter);
  // Messages that wait for the next turn stay below.
  let end = state.items.length;
  while (end > last + 1 && state.items[end - 1]?.kind === "user") end -= 1;
  const items = state.items.slice(last + 1, end);
  const steps = items.filter(({ kind }) => kind === "tool").length;
  const known = (value: unknown) => (typeof value === "number" ? value : null);
  // The process reports the sums of all its turns; they can start again at zero.
  const since = (total: number | null, before: number) =>
    total === null ? null : total < before ? total : total - before;
  const total = known(event.total_cost_usd);
  const apiTotal = known(event.duration_api_ms);
  const next = {
    ...state,
    cost: total ?? state.cost,
    apiTotal: apiTotal ?? state.apiTotal,
    turn: null,
    turnAfter: items.at(-1)?.key ?? state.turnAfter,
  };
  if (steps === 0 && !items.some(({ kind }) => kind === "text")) return next;
  const usage = object(event.usage);
  const cached = number(usage.cache_read_input_tokens);
  const input = number(usage.input_tokens) + number(usage.cache_creation_input_tokens) + cached;
  const { turn } = state;
  const summary: TurnSummary = {
    ms: number(event.duration_ms ?? event.durationMs),
    apiMs: since(apiTotal, state.apiTotal),
    firstMs: turn?.firstMs ?? null,
    steps,
    input: input || null,
    cached: input ? cached / input : null,
    output: number(usage.output_tokens) || (turn ? turn.written + turn.writing : 0),
    thinking: turn?.thinking ?? 0,
    cost: since(total, state.cost),
    model: state.model,
    files: sumChanges(items),
    denied: objects(event.permission_denials).length,
    stop: stopText(string(event.stop_reason) ?? ""),
  };
  const key = `turn-${string(event.uuid) ?? state.items.length}`;
  const item: Item = { kind: "turn", key, at: timeOf(event) ?? timeOf({ timestamp: event.written_at }), summary };
  return { ...next, turnAfter: key, items: state.items.toSpliced(end, 0, item) };
}

/** Ends whatever was in progress. */
export function settle(state: Conversation, problem?: string): Conversation {
  const next = {
    ...state,
    busy: false,
    phase: null,
    draft: null,
    permissions: [],
    items: state.items
      .filter((item) => item.kind !== "text" || !item.streaming || item.text !== "")
      .map((item) => (item.kind === "text" && item.streaming ? { ...item, streaming: false } : item)),
  };
  if (!problem) return next;
  const key = `problem-${state.items.length}`;
  return push(next, { kind: "notice", key, text: problem, tone: "error" });
}

export function resultProblem(event: Json): string | undefined {
  if (event.subtype === "success" && event.is_error !== true) return undefined;
  const errors = Array.isArray(event.errors) ? event.errors.map(String).join("\n") : "";
  return errors || string(event.result) || string(event.subtype) || t("Bilinmeyen hata");
}

const readCommands = (value: unknown): SlashCommand[] =>
  objects(value).flatMap(({ name, description, argumentHint, aliases, source }) =>
    typeof name === "string"
      ? [
          {
            name,
            description: string(description) ?? "",
            hint: string(argumentHint) ?? "",
            aliases: Array.isArray(aliases) ? aliases.map(String) : [],
            local: /project|local/i.test(string(source) ?? ""),
            skill: source === "user" || source === "synced" || name.includes(":"),
          },
        ]
      : [],
  );

const readModels = (value: unknown): Model[] =>
  objects(value).flatMap(({ value, resolvedModel, displayName, supportedEffortLevels }) =>
    typeof value === "string" && value !== "default"
      ? [
          {
            value,
            id: string(resolvedModel) ?? value,
            name: string(displayName) ?? value,
            efforts: Array.isArray(supportedEffortLevels) ? supportedEffortLevels.map(String) : [],
          },
        ]
      : [],
  );

/** Answers to our own requests; each is recognised by what it holds. */
function onControlResponse(state: Conversation, event: Json): Conversation {
  const outer = object(event.response);
  if (outer.subtype === "error") {
    const key = `refused-${string(outer.request_id) ?? state.items.length}`;
    const what = key.startsWith("refused-stop_task") ? t("İş durdurulamadı")
      : /^refused-(mcp_status|get_usage)/.test(key)
        ? t("Oturum ayrıntısı alınamadı")
        : t("Ayar uygulanamadı");
    const text = `${what}: ${string(outer.error) ?? t("bilinmeyen neden")}`;
    return push(state, { kind: "notice", key, text, tone: "error" });
  }
  const response = object(outer.response);
  if (response.mcpServers) {
    return { ...state, facts: { ...state.facts, servers: readServers(response.mcpServers) } };
  }
  if (response.session) {
    const session = object(response.session);
    return {
      ...state,
      facts: {
        ...state.facts,
        apiMs: number(session.total_api_duration_ms),
        added: number(session.total_lines_added),
        removed: number(session.total_lines_removed),
      },
    };
  }
  if (response.commands) {
    const { email, subscriptionType } = object(response.account);
    return {
      ...state,
      facts: {
        ...state.facts,
        version: string(response.claude_code_version) ?? state.facts.version,
        agents: objects(response.agents).map(({ name, description }) => ({
          name: String(name),
          description: string(description) ?? "",
        })),
        account: [email, subscriptionType].filter(Boolean).join(", ") || null,
      },
      commands: readCommands(response.commands),
      models: readModels(response.models),
    };
  }
  if (response.applied) {
    const { model, effort } = object(response.applied);
    return { ...state, model: string(model) ?? state.model, effort: string(effort) };
  }
  if (typeof response.totalTokens === "number") {
    const { isAutoCompactEnabled, autoCompactThreshold } = response;
    const compacts = isAutoCompactEnabled === true && typeof autoCompactThreshold === "number";
    return {
      ...state,
      contextTokens: response.totalTokens,
      facts: {
        ...state.facts,
        maxTokens: typeof response.maxTokens === "number" ? response.maxTokens : null,
        categories: objects(response.categories).map(({ name, tokens, kind }) => ({
          name: String(name),
          tokens: number(tokens),
          kind: String(kind),
        })),
        memory: objects(response.memoryFiles).map(({ path, tokens }) => ({
          path: String(path),
          tokens: number(tokens),
        })),
      },
      compactAt: compacts ? autoCompactThreshold : null,
    };
  }
  return state;
}

export function applyEvent(state: Conversation, event: Json): Conversation {
  if (typeof event.parent_tool_use_id === "string") {
    return onSubagent(state, event.parent_tool_use_id, event);
  }
  switch (event.type) {
    case "assistant":
      return onAssistant(state, event);
    case "user":
      return onUser(state, event);
    case "stream_event":
      return onStream(state, event);
    case "system":
      if (event.subtype === "commands_changed") {
        return { ...state, commands: readCommands(event.commands) };
      }
      if (event.subtype === "background_tasks_changed") {
        return { ...state, background: objects(event.tasks).length };
      }
      if (String(event.subtype).startsWith("task_")) return onTask(state, event);
      return onSystem(state, event);
    case "result":
      return settle(finishTurn(state, event), resultProblem(event));
    case "control_response":
      return onControlResponse(state, event);
    case "conversation_reset":
      return {
        ...state,
        items: [
          {
            kind: "notice",
            key: `reset-${string(event.uuid) ?? ""}`,
            text: t("Yeni sohbet başladı. Önceki, kenar çubuğunda duruyor."),
            tone: "info",
          },
        ],
        contextTokens: null,
      };
    case "control_request": {
      const request = object(event.request);
      if (request.subtype !== "can_use_tool") return state;
      const permission: Permission = {
        requestId: string(event.request_id) ?? "",
        tool: string(request.tool_name) ?? "?",
        input: object(request.input),
        reason: string(request.decision_reason),
        suggestions: Array.isArray(request.permission_suggestions)
          ? request.permission_suggestions
          : [],
      };
      return { ...state, permissions: [...state.permissions, permission] };
    }
    case "control_cancel_request":
      return removePermission(state, string(event.request_id) ?? "");
    default:
      return state;
  }
}

export const removePermission = (state: Conversation, requestId: string): Conversation => ({
  ...state,
  permissions: state.permissions.filter((permission) => permission.requestId !== requestId),
});

type Thought = Extract<Item, { kind: "thinking" }>;
/** Claude Code tells how long a thought took apart from what it was; here they are one. */
function think(state: Conversation, thought: Thought): Conversation {
  const last = state.items.at(-1);
  if (last?.kind !== "thinking") return push(state, thought);
  const joined: Thought = {
    ...last,
    uuid: thought.text.trim() ? thought.uuid : last.uuid,
    text: [last.text, thought.text].filter((text) => text.trim()).join("\n\n"),
    ms: last.ms === null && thought.ms === null ? null : (last.ms ?? 0) + (thought.ms ?? 0),
  };
  return { ...state, items: [...state.items.slice(0, -1), joined] };
}

/** Index from which on the items belong to the turn that goes on, or was the last. */
export function latestTurn({ items, busy, turnAfter }: Conversation): number {
  if (busy && turnAfter !== null) {
    // Not found means that nothing came before it.
    return items.findIndex(({ key }) => key === turnAfter) + 1;
  }
  const end = items.findLastIndex(({ kind }) => kind !== "user") + 1;
  return items.slice(0, end).findLastIndex(({ kind }) => kind === "user") + 1;
}

/** Splits items so that steps in a row (tools and thoughts) stay together. */
export function groupSteps(items: Item[]): Item[][] {
  // A chart is part of the answer.
  const isStep = (item: Item | undefined) =>
    (item?.kind === "tool" && item.name !== CHART) || item?.kind === "thinking";
  const groups: Item[][] = [];
  for (const item of items) {
    const group = groups.at(-1);
    if (group && isStep(item) && isStep(group[0])) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

/** What "do not ask again" would allow, in words. */
export function describeSuggestion(suggestion: unknown): string {
  const { type, rules, behavior, mode, directories, destination } = object(suggestion);
  const scope = destination === "session" ? t("bu oturumda") : t("kalıcı olarak");
  if (type === "addRules" && behavior === "allow") {
    const names = objects(rules).map(({ toolName, ruleContent }) =>
      ruleContent ? `${String(toolName)}(${String(ruleContent)})` : String(toolName),
    );
    return t("{0} izni, {1}", names.join(", "), scope);
  }
  if (type === "addDirectories" && Array.isArray(directories)) {
    return t("{0} klasörüne erişim, {1}", directories.map(String).join(", "), scope);
  }
  if (type === "setMode") return t("İzin modu \"{0}\" olur, {1}", String(mode), scope);
  return JSON.stringify(suggestion);
}

const MAX_MATCHES = 60;

export const names = ({ name, aliases }: SlashCommand) => [name, ...aliases];

/** Commands for a text that so far is only "/" and part of a name. */
export function matchCommands(text: string, commands: SlashCommand[]): SlashCommand[] {
  const start = /^\/(\S*)$/.exec(text)?.[1];
  const typed = (start ?? /\s\/([^\s/]*)$/.exec(text)?.[1])?.toLowerCase();
  if (typed === undefined) return [];
  const usable = commands.filter(({ skill, kind }) => start !== undefined || skill || kind);
  const has = (test: (name: string) => boolean) => (command: SlashCommand) =>
    names(command).some((name) => test(name.toLowerCase()));
  const exact = usable.filter(has((name) => name === typed));
  const first = usable.filter(has((name) => name.startsWith(typed)));
  const others = usable.filter(has((name) => name.includes(typed)));
  // Someone who looks for "excel" may not know what it is called.
  const about =
    typed.length < 3
      ? []
      : usable.filter(({ description }) => description.toLowerCase().includes(typed));
  return [...new Set([...exact, ...first, ...others, ...about])].slice(0, MAX_MATCHES);
}

/** Agents and tools that a message can ask for by name. */
export function helpers({ agents, tools, servers }: Facts): SlashCommand[] {
  const tool = (name: string, description: string): SlashCommand => ({
    name,
    description,
    hint: "",
    aliases: [],
    kind: "tool",
  });
  const plain = (name: string) => name.replace(/[^\w-]/g, "_");
  const served = servers.flatMap((server) =>
    server.tools.map((name) => tool(`mcp__${plain(server.name)}__${name}`, `MCP, ${server.name}`)),
  );
  const known = new Set(served.map(({ name }) => name));
  return [
    ...agents.map(({ name, description }) => ({
      ...tool(name, description),
      kind: "agent" as const,
    })),
    ...tools.filter((name) => !known.has(name)).map((name) => tool(name, "")),
    ...served,
  ];
}

/** The command a message runs, if there is one of that name. */
export function findCommand(text: string, commands: SlashCommand[]): SlashCommand | undefined {
  const typed = /^\/(\S+)/.exec(text)?.[1];
  return typed ? commands.find((command) => names(command).includes(typed)) : undefined;
}

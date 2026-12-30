import { explain, t } from "./i18n";
import { PictureDraft } from "./pictures";
import { useSyncExternalStore } from "react";
import * as api from "./api";
import {
  applyEvent,
  endTasks,
  emptyConversation,
  findCommand,
  finishTurn,
  helpers,
  runningTools,
  newTurn,
  removePermission,
  resultProblem,
  settle,
  type Conversation,
  type Item,
  type Json,
  type Permission,
} from "./conversation";
import { mayGoOn, type AccountMode, type LimitHit } from "./model";
import { getSettings } from "./settings";
import type { Notice } from "./notify";
import type { Recall } from "./promptHistory";
import * as catalog from "./catalog";
import { closePage } from "./browser";
import * as browserTools from "./browserTools";
import { Runs } from "./runs";
import { Shell } from "./terminal";
import { ensureTrusted, isTrusted } from "./trust";

export type ChatOptions = {
  cwd: string;
  mode: AccountMode;
  /** Conversation to continue; a new one starts without it. */
  id: string | null;
  worktree: boolean;
  model: string | null;
  effort: string | null;
  /** A turn ended, so lists of sessions and usage have changed. */
  onTurnEnd: () => void;
  /** The conversation got its id, so it can now be listed. */
  /** Also when `/clear` goes on in a new conversation. */
  onNewId: (previous: string | null, id: string) => void;
  /** Something happened that the user may want to know when looking elsewhere. */
  onNotice: (notice: Notice) => void;
  /** Whether a turn goes on in a stored conversation, whoever runs it. */
  isAtWork: (id: string) => boolean;
  /** Something is to be seen in the side panel. */
  onPanel: (tab: "session" | "terminal" | "browser") => void;
};

export type ChatSnapshot = Conversation & {
  loading: boolean;
  /** The conversation belongs to another account and needs consent to go on. */
  needsAccountSwitch: boolean;
  /** It finished, and the user has not turned to it since. */
  awaitsReply: boolean;
  /** Messages the user sent that wait for the present answer to end. */
  queued: Queued[];
  /** A limit ended the last turn. */
  limit: LimitHit | null;
  /** Messages wait because the conversation is at work somewhere else. */
  waitsElsewhere: boolean;
};

const OTHER_ACCOUNT = "--allow-account-switch";
const ENDED = "Bu oturum artık çalışmıyor.";
const hasEnded = (reason: unknown) => [ENDED, "Oturum kapanıyor."].includes(String(reason));

/** `place` within `before`, in the messages read anew: their keys can differ from when they arrived. */
function sameItem(place: string, before: Item[], now: Item[]) {
  const old = before.find(({ key }) => place.startsWith(`${key}/`));
  if (!old || now.some(({ key }) => key === old.key)) return place;
  if (!("text" in old)) return null;
  const same = now.findLast(
    (item) => item.kind === old.kind && "text" in item && item.text === old.text,
  );
  return same ? same.key + place.slice(old.key.length) : null;
}

/** A message and the key of its bubble. */
export type Queued = { key: string; text: string };

/** A message of the user that the conversation can go back to. */
export type Earlier = {
  uuid: string;
  text: string;
  at?: number | null;
  /** The last message before it; null when the conversation begins with it. */
  before: string | null;
};

const FOLLOW_MS = 2000;
/** Older than any list of the conversations at work. */
const STALE_MS = 8000;

/**
 * One conversation and the Claude Code process behind it. The process starts
 * with the first message, and again after it has ended. It lives outside
 * React, so moving a card does not disturb it.
 */
export class Chat {
  id: string | null;
  private cwd: string;
  /** Names this chat's page in the browser panel. */
  readonly browserId = crypto.randomUUID();
  private ownShell: Shell | null = null;
  /** Commands started from messages; they show their output there. */
  readonly runs = new Runs(
    this.browserId,
    () => this.cwd,
    () => this.options.onPanel("terminal"),
    (command) => {
      this.options.onPanel("terminal");
      this.shell.run(command);
    },
  );
  /** Key of the running process; the conversation id can change under it. */
  private process: string | null = null;
  /** Counts started processes, to ignore what an earlier one still reports. */
  private run = 0;
  /** Its exit was already reported. */
  private exited = false;
  /** It has taken a message, so it accepted the conversation. */
  private accepted = false;
  /** Messages not handed to a process yet. */
  private outbox: Queued[] = [];
  /** Handed over, but the process has not begun on them. */
  private sent: (Queued & { uuid: string })[] = [];
  /** Questions to the process that something here waits for, by request. */
  private questions = new Map<string, (answer: Json | null) => void>();
  /** The process has something to answer. */
  private turn = false;
  /** The old process is being replaced; nothing may start before it is gone. */
  private switching = false;
  /** A process that is on its way. */
  private starting: Promise<void> | null = null;
  private delivering = false;
  /** What the user is still writing; outlives the view. */
  draft = "";
  /** The earlier message that is shown in the composer, with the draft it took the place of. */
  recall: Recall | null = null;
  /** What was cleared from the composer last. */
  cleared: string | null = null;
  readonly pictureDraft = new PictureDraft();
  private wantedMode = getSettings().permissionMode;
  /** When the limit that refused the running turn is over. */
  private limitUntil: number | null = null;
  /** A limit ended the running turn. */
  private limited = false;
  private turnFrom = 0;
  /** The mode Claude Code last reported, for when it refuses a new one. */
  private confirmedMode = "default";
  private wantedModel: string | null;
  private wantedEffort: string | null;
  private prepared = false;
  /** This turn's message came back; some commands never do. */
  private begun = false;
  /** This turn started with none of our messages, such as after background work. */
  private ownAccord = false;
  private requests = 0;
  /** The latest question about settings, unless they were changed since. */
  private settingsAsked: string | null = null;
  private switchAllowed = false;
  /** The user went back to this message. What is stored shows it only after the next one. */
  private upTo: string | null = null;
  /** The conversation that the user went back to the very start of. */
  private left: string | null = null;
  private closed = false;
  /** How far the stored conversation is shown; null when our own process wrote to it. */
  private readTo: number | null = null;
  private following = false;
  private wroteLast = false;
  /** Our idle process is being stopped, as the conversation goes on elsewhere. */
  private leaving = false;
  private idleSince = 0;
  private readonly follower = setInterval(() => void this.follow(), FOLLOW_MS);
  /** The user pressed stop, so the turn ending early is not news. */
  private interrupted = false;
  private listeners = new Set<() => void>();
  private snapshot: ChatSnapshot;

  constructor(private readonly options: ChatOptions) {
    this.id = options.id;
    this.cwd = options.cwd;
    this.wantedModel = options.model;
    this.wantedEffort = options.effort;
    const models = catalog.knownModels();
    const model = models.find(({ value }) => value === options.model)?.id ?? options.model;
    this.snapshot = {
      ...emptyConversation,
      commands: catalog.knownCommands(options.cwd),
      models,
      permissionMode: this.wantedMode,
      model,
      effort: options.effort,
      loading: options.id !== null,
      needsAccountSwitch: false,
      awaitsReply: false,
      queued: [],
      limit: null,
      waitsElsewhere: false,
    };
    if (options.id !== null) void this.load(options.id);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getSnapshot = () => this.snapshot;

  /** What is stored says less than we know: our process runs, or was the last to write. */
  get isOurs() {
    return this.process !== null || this.wroteLast;
  }

  /**
   * Running a second process beside it would split the conversation in two. The
   * list of those at work is some seconds old, so our own turn must be over for longer.
   */
  private isElsewhere() {
    if (this.id === null || !this.options.isAtWork(this.id)) return false;
    if (!this.process) return !this.wroteLast;
    const { busy, background } = this.snapshot;
    return !busy && !this.turn && background === 0 && Date.now() - this.idleSince > STALE_MS;
  }

  /** Where it works; a worktree has its own. */
  get folder() {
    return this.cwd;
  }

  /** Asks for what is only of interest while the details are looked at. */
  refreshDetails() {
    const { process } = this;
    if (!process) return;
    this.control(process, { subtype: "mcp_status" })
      .then(() => this.control(process, { subtype: "get_usage" }))
      .then(() => this.control(process, { subtype: "get_context_usage" }))
      .catch((reason: unknown) => {
        // The turn goes on without them.
        if (hasEnded(reason)) return;
        const key = `details-${crypto.randomUUID()}`;
        const text = t("Oturum ayrıntısı alınamadı: {0}", String(reason));
        this.set({ items: [...this.snapshot.items, { kind: "notice", key, text, tone: "error" }] });
      });
  }

  showDetails = () => this.options.onPanel("session");

  /** The terminal in the panel: a command that was opened there, or the chat's own. */
  get shell() {
    return this.runs.get().opened?.shell ?? this.typingShell;
  }

  /** Made when it is first needed. */
  private get typingShell() {
    this.ownShell ??= new Shell(() => this.cwd);
    return this.ownShell;
  }

  private set(change: Partial<ChatSnapshot>) {
    const begins = change.busy === true && !this.snapshot.busy;
    if (change.busy === false && this.snapshot.busy) this.idleSince = Date.now();
    const { waitsElsewhere } = this.snapshot;
    this.snapshot = { ...this.snapshot, ...change, queued: this.queued() };
    if (this.snapshot.waitsElsewhere !== waitsElsewhere) this.reportWaiting(!waitsElsewhere);
    if (begins) {
      this.snapshot.turn = newTurn(Date.now());
      this.snapshot.turnAfter = this.withoutWaiting().at(-1)?.key ?? "";
    }
    for (const listener of this.listeners) listener();
  }

  /** Quitting the app would lose the message, so it has to know. */
  private reportWaiting(waits: boolean) {
    api.chatWaits(this.browserId, waits).catch(this.fail);
  }

  /** Before a turn has begun, the first in line is the one being answered. */
  private queued(): Queued[] {
    const waiting = [...this.sent, ...this.outbox].map(({ key, text }) => ({ key, text }));
    return this.begun || this.ownAccord ? waiting : waiting.slice(1);
  }

  private withoutWaiting() {
    const waiting = new Set([...this.sent, ...this.outbox].map(({ key }) => key));
    return this.snapshot.items.filter(({ key }) => !waiting.has(key));
  }

  /** Messages of ours that wait stay below what others wrote. */
  private applyStored(events: Json[]) {
    if (events.length === 0) return;
    const items = this.withoutWaiting();
    const waiting = this.snapshot.items.filter((item) => !items.includes(item));
    const next = events.reduce(applyEvent, { ...this.snapshot, items });
    this.set({ ...next, items: [...next.items, ...waiting], limit: null });
  }

  private async load(id: string) {
    try {
      const { events, end } = await api.readConversation(id, 0);
      this.readTo = end;
      const past = events.reduce(applyEvent, emptyConversation);
      this.set({
        items: [...past.items, ...this.snapshot.items],
        turn: this.snapshot.turn ?? past.turn,
        turnAfter: this.snapshot.turnAfter ?? past.items.at(-1)?.key ?? null,
        model: this.snapshot.model ?? past.model,
        contextTokens: this.snapshot.contextTokens ?? past.contextTokens,
        compactAt: this.snapshot.compactAt ?? catalog.knownCompactAt(this.snapshot.model ?? past.model),
        loading: false,
      });
    } catch (reason) {
      this.set({ ...settle(this.snapshot, explain(reason)), loading: false });
    }
  }

  /** Shows what is added elsewhere, such as in a terminal, while no process of ours runs. */
  private async follow() {
    if (this.switching) return;
    // A message that waits needs what the turn elsewhere added, which our process does not know.
    const waits = this.snapshot.waitsElsewhere && !this.snapshot.busy && !this.turn;
    if (this.process && (waits || this.isElsewhere())) return this.giveWay();
    const { id, run } = this;
    const idle = () =>
      !this.process &&
      !this.delivering &&
      !this.closed &&
      !this.switching &&
      !this.leaving &&
      run === this.run;
    if (id === null || this.following || this.snapshot.loading || !idle()) return;
    this.following = true;
    try {
      const { events, end } = await api.readConversation(id, this.readTo);
      if (!idle() || id !== this.id) return;
      this.readTo = end;
      // They went on from the end, not from where the user went back to here.
      if (events.length > 0 && this.upTo !== null) return await this.giveWay();
      if (events.length > 0) this.wroteLast = false;
      this.applyStored(events);
      if (this.snapshot.waitsElsewhere && !this.isElsewhere() && this.isAnswered()) this.sendNow();
    } catch (reason) {
      // Tried again shortly; a new conversation may not be stored yet.
      console.warn(reason);
    } finally {
      this.following = false;
    }
  }

  /** A long silence does not mean that the turn elsewhere is over. */
  private isAnswered() {
    const items = this.withoutWaiting();
    return runningTools(items).length === 0 && items.at(-1)?.kind !== "user";
  }

  /** The whole conversation as it is stored, in place of what is shown. */
  private showStored(events: Json[]) {
    const items = this.withoutWaiting();
    const waiting = this.snapshot.items.filter((item) => !items.includes(item));
    const past = events.reduce(applyEvent, emptyConversation);
    this.set({
      items: [...past.items, ...waiting],
      turn: past.turn,
      turnAfter: past.turnAfter,
      limit: null,
    });
    this.runs.rehome((place) => sameItem(place, items, past.items));
  }

  /** Someone goes on with the conversation elsewhere; our idle process does not know of it. */
  private async giveWay() {
    const { id } = this;
    this.leaving = true;
    this.wroteLast = false;
    this.upTo = null;
    try {
      await this.stopProcess();
      if (id === null || this.closed) return;
      const { events, end } = await api.readConversation(id, 0);
      if (this.process || this.delivering || id !== this.id) return;
      this.readTo = end;
      this.prepared = false;
      this.showStored(events);
    } catch (reason) {
      this.fail(reason);
    } finally {
      this.leaving = false;
    }
    // What the user did not want to wait for.
    await this.deliver();
  }

  /** What was written elsewhere since the last look, before our own process goes on. */
  private async catchUp() {
    const { id, readTo } = this;
    if (id === null || readTo === null) return;
    const { events, end } = await api.readConversation(id, readTo);
    if (id !== this.id || this.readTo !== readTo) return;
    if (events.length > 0 && this.upTo !== null) {
      // As in `follow`: what they added counts, so nothing is gone back from.
      const whole = await api.readConversation(id, 0);
      this.upTo = null;
      this.readTo = whole.end;
      this.showStored(whole.events);
    } else {
      this.readTo = end;
      this.applyStored(events);
    }
    if (events.length > 0 && this.snapshot.busy) {
      this.set({
        turn: newTurn(Date.now()),
        turnAfter: this.withoutWaiting().at(-1)?.key ?? "",
      });
    }
  }

  private onEvent = (event: Json) => {
    if (event.type === "process_exit") return this.onExit(event);
    if (this.closed) return;
    if (event.type === "system" && event.subtype === "init") {
      if (typeof event.cwd === "string") this.cwd = event.cwd;
      if (typeof event.session_id === "string") this.moveTo(event.session_id);
    }
    if (event.type === "conversation_reset") {
      if (typeof event.new_conversation_id === "string") this.moveTo(event.new_conversation_id);
      // All but the command itself wait for the new conversation.
      const command = this.sent.find(({ text }) => text.startsWith("/"));
      const waiting = new Set([...this.sent, ...this.outbox].map(({ key }) => key));
      if (command) waiting.delete(command.key);
      const kept = this.snapshot.items.filter(({ key }) => waiting.has(key));
      const next = applyEvent(this.snapshot, event);
      this.set({ ...next, items: [...next.items, ...kept] });
      this.runs.rehome(() => null);
      return;
    }
    if (event.type === "stream_event" && (event.event as Json).type === "message_start") {
      // Also when a background task made it go on without a message.
      if (typeof event.parent_tool_use_id !== "string") {
        this.turn = true;
        if (!this.begun && !this.sent[0]?.text.startsWith("/")) this.ownAccord = true;
      }
    }
    // Our own message coming back means that the process begins on it.
    if (event.type === "user" && event.isReplay === true) {
      this.accepted = true;
      this.begun = true;
      this.turn = true;
      this.turnFrom = Date.now();
      this.upTo = null;
      this.sent = this.sent.filter(({ uuid }) => uuid !== event.uuid);
      this.set({});
      return;
    }
    if (event.type === "result") return this.onResult(event);
    if (event.type === "control_request") this.refuseUnknown(event);
    if (event.type === "control_response") this.hearAnswer(event.response as Json);
    const waiting = this.snapshot.permissions.length;
    const before = this.snapshot;
    this.set(applyEvent(this.snapshot, event));
    // An answer to our own question tells nothing about the model.
    if (event.type !== "control_response") this.set({ heardAt: Date.now() });
    this.adopt(event);
    this.remember(before);
    if (this.snapshot.permissions.length > waiting) this.options.onNotice("waiting");
  };

  private moveTo(id: string) {
    if (id === this.id) return;
    const previous = this.id ?? this.left;
    this.id = id;
    this.left = null;
    this.upTo = null;
    if (this.process) api.conversationChanged(this.process, id).catch(this.fail);
    this.options.onNewId(previous, id);
  }

  /**
   * Settings can also change inside the conversation, or be refused. What is in
   * force is what a restarted process should get.
   */
  private adopt(event: Json) {
    const response = event.response as Json | undefined;
    if (event.type === "system" && typeof event.permissionMode === "string") {
      this.confirmedMode = event.permissionMode;
      this.wantedMode = event.permissionMode;
    } else if (
      response?.subtype === "error" &&
      String(response.request_id).startsWith("set_permission_mode")
    ) {
      this.wantedMode = this.confirmedMode;
      this.set({ permissionMode: this.confirmedMode });
    }
    // An answer from before the user's latest choice says nothing about it.
    if (!response || response.request_id !== this.settingsAsked) return;
    const applied = (response.response as Json | undefined)?.applied as Json | undefined;
    if (!applied) return;
    const { model, models } = this.snapshot;
    const wanted = models.find(({ value }) => value === this.wantedModel)?.id ?? this.wantedModel;
    if (this.wantedModel && model && model !== wanted) this.wantedModel = model;
    if (typeof applied.effort === "string") this.wantedEffort = applied.effort;
  }

  /** Keeps what the process told for chats that have none yet. */
  private remember(before: ChatSnapshot) {
    const { commands, models, model, compactAt } = this.snapshot;
    if (commands !== before.commands) catalog.rememberCommands(this.options.cwd, commands);
    if (models !== before.models) catalog.rememberModels(models);
    const { facts } = this.snapshot;
    if (facts.servers !== before.facts.servers) catalog.rememberHelpers(helpers(facts));
    if (model && compactAt && compactAt !== before.compactAt) {
      catalog.rememberCompactAt(model, compactAt);
    }
  }

  private noteLimit(event: Json) {
    if (event.type === "rate_limit_event") {
      const { resetsAt, status } = (event.rate_limit_info ?? {}) as Json;
      // Others only warn, maybe of another limit.
      if (status === "rejected") this.limitUntil = typeof resetsAt === "number" ? resetsAt * 1000 : null;
    } else if (event.type === "assistant" && event.error === "rate_limit") {
      this.limited = true;
      this.set({ limit: { since: this.turnFrom, at: Date.now(), until: this.limitUntil } });
    }
  }

  /** After a limit. */
  goOn = () => this.send(t("Kaldığın yerden devam et."));

  /** Without the user, once it can and nobody else goes on with it. */
  goOnAfterLimit(now: number, switchedAt: number | null) {
    const { busy, limit } = this.snapshot;
    if (limit && !busy && !this.isElsewhere() && mayGoOn(limit, now, switchedAt)) this.goOn();
  }

  /** The agent calls a tool of ours. */
  private async answerTool(process: string, event: Json) {
    const { message } = event.request as { message: Json };
    const mcp_response = await browserTools.answer(message, this.browserId, () =>
      this.options.onPanel("browser"),
    );
    // The process may have ended or been replaced in the meantime.
    if (this.process !== process) return;
    await api.sendToSession(process, {
      type: "control_response",
      response: { subtype: "success", request_id: event.request_id, response: { mcp_response } },
    });
  }

  /** Without a reply, the turn would wait for one forever. */
  private refuseUnknown(event: Json) {
    const { subtype, server_name } = event.request as Json;
    if (subtype === "mcp_message" && server_name === browserTools.SERVER && this.process) {
      this.answerTool(this.process, event).catch(this.fail);
      return;
    }
    if (subtype === "can_use_tool" || !this.process) return;
    const error = `CSwitchDeck does not support ${String(subtype)}`;
    api
      .sendToSession(this.process, {
        type: "control_response",
        response: { subtype: "error", request_id: event.request_id, error },
      })
      .catch(this.fail);
  }

  private takeBackSent() {
    this.outbox = [...this.sent, ...this.outbox];
    this.sent = [];
  }

  private askAccountSwitch() {
    // Both the result and the exit report the refusal.
    if (this.snapshot.needsAccountSwitch) return;
    this.takeBackSent();
    // Only prepared for typing; the question comes with the first message.
    if (this.outbox.length === 0) return;
    this.turn = false;
    this.set({ ...settle(this.snapshot), needsAccountSwitch: true });
    this.options.onNotice("waiting");
  }

  private onResult(event: Json) {
    const problem = resultProblem(event);
    if (problem?.includes(OTHER_ACCOUNT)) return this.askAccountSwitch();
    this.accepted = true;
    // Also after a command that is never echoed.
    if (!problem) this.upTo = null;
    // A turn without our message was a command that is never echoed, or one that
    // Claude Code began itself; messages still in line stay there.
    if (!this.begun && !this.ownAccord && this.sent[0]?.text.startsWith("/")) this.sent.shift();
    this.begun = false;
    this.ownAccord = false;
    if (!problem && !this.limited) this.set({ limit: null });
    this.limited = false;
    this.limitUntil = null;
    const { process } = this;
    if (process) {
      this.askState(process)
        .then(() => this.askTools(process))
        .catch(this.fail);
    }
    const stopped = this.interrupted;
    if (stopped) {
      this.interrupted = false;
      this.set(settle(finishTurn(this.snapshot, event)));
    } else {
      this.set(applyEvent(this.snapshot, event));
      this.options.onNotice(problem ? "failed" : "done");
    }
    this.turn = this.sent.length > 0;
    // Messages that waited for this turn are answered next.
    if (this.turn || this.outbox.length > 0) this.set({ busy: true });
    else if (!stopped) this.set({ awaitsReply: true });
    this.options.onTurnEnd();
  }

  /** Leaves nothing behind that only the ended process could finish. */
  private processGone(problem?: string) {
    this.process = null;
    for (const tell of this.questions.values()) tell(null);
    this.questions.clear();
    this.readTo = null;
    this.turn = false;
    this.begun = false;
    this.ownAccord = false;
    this.interrupted = false;
    const tasks = endTasks(this.snapshot.tasks);
    this.set({ ...settle(this.snapshot, problem), background: 0, tasks, cost: 0, apiTotal: 0, heardAt: null });
    this.set({ turnAfter: this.withoutWaiting().at(-1)?.key ?? null });
  }

  private onExit(event: Json) {
    this.exited = true;
    const stderr = String(event.stderr ?? "");
    const refused = stderr.includes(OTHER_ACCOUNT);
    // It ended just as a message was on its way; `deliver` starts a new one.
    const replaced = this.delivering && this.accepted && !this.closed;
    // Ending between turns is normal; the next message starts it again.
    const cutOff = this.snapshot.busy && (!this.interrupted || this.sent.length > 0);
    if (this.closed || refused || replaced || !cutOff) {
      this.processGone();
      if (replaced) this.set({ busy: true });
      if (refused && !this.closed) this.askAccountSwitch();
    } else {
      this.outbox = [];
      this.sent = [];
      this.processGone(stderr || t("Claude Code kapandı (kod {0}).", String(event.code)));
      this.options.onNotice("failed");
    }
    this.options.onTurnEnd();
  }

  private start() {
    const starting = this.launch().finally(() => {
      this.starting = null;
    });
    this.starting = starting;
    return starting;
  }

  /** A failure is told by who started it. */
  private async started() {
    await this.starting?.catch(() => {});
  }

  private async launch() {
    await ensureTrusted(this.cwd);
    await this.catchUp();
    this.run += 1;
    const { run } = this;
    this.accepted = false;
    this.begun = false;
    this.ownAccord = false;
    this.exited = false;
    const allowAccountSwitch = this.switchAllowed;
    this.switchAllowed = false;
    const process = await api.startSession(
      {
        cwd: this.cwd,
        mode: this.options.mode,
        resume: this.id,
        allowAccountSwitch,
        upTo: this.upTo,
        // After going back to the start it is in its worktree already.
        worktree: this.options.worktree && this.id === null && this.left === null,
        model: this.wantedModel,
      },
      (event) => {
        if (run !== this.run) return;
        this.noteLimit(event);
        this.onEvent(event);
      },
    );
    if (this.closed) {
      await api.stopSession(process);
      throw new Error(t("Oturum kapatıldı."));
    }
    if (this.exited) throw ENDED;
    this.process = process;
    this.wroteLast = true;
    await this.control(process, {
      subtype: "initialize",
      hooks: null,
      sdkMcpServers: [browserTools.SERVER],
    });
    await this.requestMode(process, this.wantedMode);
    if (this.wantedModel) await this.requestModel(process, this.wantedModel);
    if (this.wantedEffort) await this.requestEffort(process, this.wantedEffort);
    await this.askState(process);
    await this.askTools(process);
  }

  /** MCP servers connect some time after the start. */
  private askTools = (process: string) => this.control(process, { subtype: "mcp_status" });

  private control(process: string, request: Json) {
    this.requests += 1;
    const request_id = `${String(request.subtype)}-${this.requests}`;
    return api.sendToSession(process, { type: "control_request", request_id, request });
  }

  private requestMode = (process: string, mode: string) =>
    this.control(process, { subtype: "set_permission_mode", mode });

  private requestModel = (process: string, model: string) =>
    this.control(process, { subtype: "set_model", model });

  private requestEffort = (process: string, effortLevel: string) =>
    this.control(process, { subtype: "apply_flag_settings", settings: { effortLevel } });

  /** Model, effort and how full the context is; the answers come as events. */
  private async askState(process: string) {
    const asked = this.control(process, { subtype: "get_settings" });
    this.settingsAsked = `get_settings-${this.requests}`;
    await asked;
    await this.control(process, { subtype: "get_context_usage" });
  }

  /**
   * Starts the process while the user is still typing: it knows the commands,
   * and the answer comes sooner. Leaves the question of trust to sending.
   */
  async prepare() {
    if (this.prepared || this.process || this.delivering || this.leaving) return;
    if (this.snapshot.waitsElsewhere || this.isElsewhere()) return;
    this.prepared = true;
    try {
      if (!(await isTrusted(this.cwd))) return;
      if (this.process || this.delivering || this.closed || this.switching || this.leaving) return;
      this.delivering = true;
      try {
        await this.start();
      } finally {
        this.delivering = false;
      }
    } catch (reason) {
      this.fail(reason);
    }
    await this.deliver();
  }

  private fail = (reason: unknown) => {
    // The exit event tells why, and settles things.
    if (hasEnded(reason)) return;
    this.set(settle(this.snapshot, explain(reason)));
  };

  private canDeliver = () =>
    this.outbox.length > 0 &&
    !this.closed &&
    !this.switching &&
    !this.leaving &&
    !this.snapshot.waitsElsewhere &&
    !this.snapshot.needsAccountSwitch;

  /** Hands over waiting messages one at a time, which keeps their order. */
  private async deliver() {
    if (!this.canDeliver()) return;
    this.set({ busy: true });
    if (this.delivering) return;
    this.delivering = true;
    try {
      while (this.canDeliver()) {
        if (!this.process) {
          await this.start();
          // Much can happen meanwhile: a stop, a refusal, an exit.
          continue;
        }
        const { process } = this;
        const message = this.outbox.shift();
        if (!message || (await this.handOver(process, message))) continue;
        // A process that never took a message explains itself when it exits.
        if (!this.accepted) break;
        this.run += 1;
        this.takeBackSent();
        this.processGone();
        this.set({ busy: true });
      }
    } catch (reason) {
      if (!hasEnded(reason)) this.outbox = [];
      this.fail(reason);
    } finally {
      this.delivering = false;
    }
  }

  /** Resolves to whether the process was still there to take it. */
  private async handOver(process: string, { key, text }: Queued) {
    const uuid = crypto.randomUUID();
    this.sent.push({ uuid, key, text });
    this.turn = true;
    this.set({ items: this.snapshot.items.map((item) => (item.key === key ? { ...item, uuid } : item)) });
    try {
      await api.sendToSession(process, {
        type: "user",
        uuid,
        message: { role: "user", content: text },
        parent_tool_use_id: null,
        session_id: "",
      });
      return this.process === process;
    } catch (reason) {
      if (hasEnded(reason)) return false;
      this.sent = this.sent.filter((message) => message.uuid !== uuid);
      throw reason;
    }
  }

  /** The user turned to this chat. */
  attend() {
    if (this.snapshot.awaitsReply) this.set({ awaitsReply: false });
  }

  send(text: string) {
    this.attend();
    this.set({ limit: null });
    const key = `sent-${crypto.randomUUID()}`;
    const command = findCommand(text, this.snapshot.commands) !== undefined;
    this.outbox.push({ key, text });
    this.set({ items: [...this.snapshot.items, { kind: "user", key, at: Date.now(), text, images: 0, command }] });
    // Once one waits, those after it do too, and `follow` sends them all.
    const waits = this.snapshot.waitsElsewhere || this.leaving || this.isElsewhere();
    if (waits) this.set({ waitsElsewhere: true });
    else void this.deliver();
  }

  private hearAnswer(answer: Json) {
    const id = String(answer.request_id);
    const tell = this.questions.get(id);
    this.questions.delete(id);
    tell?.(answer);
  }

  /** Resolves to the answer, or null when the process ended without one. */
  private async ask(process: string, request: Json) {
    const asked = this.control(process, request);
    const id = `${String(request.subtype)}-${this.requests}`;
    const answer = new Promise<Json | null>((resolve) => this.questions.set(id, resolve));
    try {
      await asked;
    } catch (reason) {
      this.questions.delete(id);
      throw reason;
    }
    return answer;
  }

  /** Whether the process gave up a message it was handed; it keeps one it has begun on. */
  private async withdraw(process: string, message_uuid: string) {
    const answer = await this.ask(process, { subtype: "cancel_async_message", message_uuid });
    return (answer?.response as Json | undefined)?.cancelled === true;
  }

  /** Going back ends the process, and with it all that it still does. */
  private refuseAtWork() {
    const { busy, background, loading, waitsElsewhere, queued } = this.snapshot;
    const atWork = busy || this.turn || background > 0 || loading || waitsElsewhere || queued.length > 0;
    if (atWork || this.switching || this.leaving || this.closed || this.isElsewhere()) {
      throw new Error(t("Sohbet şu an çalışıyor. Bitince geri alabilirsin."));
    }
  }

  /** The messages that can be gone back to, the latest first. */
  async earlier(): Promise<Earlier[]> {
    this.refuseAtWork();
    if (this.id === null) return [];
    const points = await api.rewindPoints(this.id);
    const known = new Map(points.map((point) => [point.uuid, point]));
    return this.snapshot.items
      .flatMap((item) => {
        const point = item.kind === "user" && item.uuid ? known.get(item.uuid) : undefined;
        if (item.kind !== "user" || !point) return [];
        return { uuid: point.uuid, text: point.long ?? item.text, at: item.at, before: point.before };
      })
      .reverse();
  }

  /** The process that keeps the files of before; only it can put them back. */
  private async keeper() {
    this.refuseAtWork();
    if (!this.process) {
      this.prepared = false;
      await this.prepare();
    }
    await this.started();
    // Much can happen while it starts.
    this.refuseAtWork();
    if (!this.process) throw new Error(t("Dosyalar için oturum başlatılamadı."));
    return this.process;
  }

  private async rewindFiles(process: string, user_message_id: string, dry_run: boolean) {
    const answer = await this.ask(process, { subtype: "rewind_files", user_message_id, dry_run });
    const said = (answer?.response ?? {}) as Json;
    if (said.canRewind === true) return said;
    const reason = String(said.error ?? answer?.error ?? t("Oturum kapandı."));
    throw new Error(
      reason.startsWith("No file checkpoint")
        ? t("Bu mesaj için dosya kaydı tutulmamış.")
        : t("Dosyalar geri alınamıyor: {0}", reason),
    );
  }

  /** The files that differ from how they were before the message. */
  async changedSince({ uuid }: Earlier): Promise<string[]> {
    const { filesChanged } = await this.rewindFiles(await this.keeper(), uuid, true);
    return Array.isArray(filesChanged) ? filesChanged.map(String) : [];
  }

  /** Puts the files, the conversation or both back to how they were before a message. */
  async rewind({ uuid, before }: Earlier, what: { files: boolean; conversation: boolean }) {
    const process = what.files ? await this.keeper() : null;
    this.refuseAtWork();
    if (!this.snapshot.items.some((item) => item.uuid === uuid)) throw new Error(t("Bu mesaj artık sohbette yok."));
    // From here on nothing is sent and no process starts.
    this.switching = true;
    try {
      if (process) await this.rewindFiles(process, uuid, false);
      if (what.conversation) {
        await this.forget(uuid, before).catch((reason: unknown) => {
          if (!what.files) throw reason;
          throw new Error(t("Dosyalar geri alındı, sohbet alınamadı: {0}", explain(reason)));
        });
      }
    } finally {
      this.switching = false;
    }
    await this.deliver();
  }

  private async forget(uuid: string, before: string | null) {
    // One that is on its way knows the whole conversation, and could not be stopped yet.
    await this.started();
    await this.stopProcess();
    const items = this.withoutWaiting();
    const at = items.findIndex((item) => item.uuid === uuid);
    // What was added elsewhere may have taken its place meanwhile.
    if (at < 0) throw new Error(t("Bu mesaj artık sohbette yok."));
    if (before === null) {
      this.left = this.id;
      this.id = null;
      this.readTo = null;
    }
    this.upTo = before;
    this.prepared = false;
    const kept = items.slice(0, at);
    const waiting = this.snapshot.items.filter((item) => !items.includes(item));
    this.set({
      items: [...kept, ...waiting],
      turn: null,
      turnAfter: kept.at(-1)?.key ?? null,
      contextTokens: null,
      limit: null,
      awaitsReply: false,
    });
    this.runs.rehome((place) => (kept.some(({ key }) => place.startsWith(`${key}/`)) ? place : null));
  }

  /** Takes a message out of the line. Resolves to its text, or null when it is too late. */
  async takeBack(key: string): Promise<string | null> {
    const handed = this.sent.find((message) => message.key === key);
    const { process } = this;
    if (handed && process) {
      try {
        if (!(await this.withdraw(process, handed.uuid))) return null;
      } catch (reason) {
        if (!hasEnded(reason)) this.fail(reason);
        return null;
      }
    }
    const message = [...this.sent, ...this.outbox].find((waiting) => waiting.key === key);
    if (!message) return null;
    this.sent = this.sent.filter((waiting) => waiting !== message);
    this.outbox = this.outbox.filter((waiting) => waiting !== message);
    this.set({ items: this.snapshot.items.filter((item) => item.key !== key) });
    if (this.sent.length + this.outbox.length > 0) return message.text;
    if (this.snapshot.waitsElsewhere) this.set({ waitsElsewhere: false });
    // The turn before it ended meanwhile, so nothing is left to answer.
    if (this.snapshot.busy && !this.begun && !this.ownAccord) {
      this.turn = false;
      // A stop has nothing left to end, and must not count for the next turn.
      this.interrupted = false;
      this.set(settle(this.snapshot));
    }
    return message.text;
  }

  /** Takes back messages that wait for the work elsewhere. */
  cancelWaiting() {
    const items = this.withoutWaiting();
    this.outbox = [];
    this.set({ items, waitsElsewhere: false });
  }

  /** Hands over messages that waited for the work elsewhere, or were not to wait for it. */
  sendNow() {
    this.set({ waitsElsewhere: false });
    void this.deliver();
  }

  /** The user agreed to send this conversation with the current account. */
  async continueWithThisAccount() {
    if (this.switching) return;
    this.switching = true;
    this.set({ needsAccountSwitch: false, busy: true });
    try {
      await this.stopProcess();
      this.switchAllowed = true;
    } catch (reason) {
      this.fail(reason);
      this.set({ needsAccountSwitch: true });
    }
    this.switching = false;
    this.set({ busy: this.canDeliver() });
    await this.deliver();
  }

  answer(permission: Permission, response: Json) {
    if (!this.process) return;
    this.set(removePermission(this.snapshot, permission.requestId));
    api
      .sendToSession(this.process, {
        type: "control_response",
        response: { subtype: "success", request_id: permission.requestId, response },
      })
      .catch(this.fail);
  }

  setPermissionMode(mode: string) {
    this.wantedMode = mode;
    this.set({ permissionMode: mode });
    if (this.process) this.requestMode(this.process, mode).catch(this.fail);
  }

  setModel(value: string) {
    this.wantedModel = value;
    this.settingsAsked = null;
    const id = this.snapshot.models.find((model) => model.value === value)?.id ?? value;
    this.set({ model: id, compactAt: catalog.knownCompactAt(id) });
    if (!this.process) return;
    const { process } = this;
    // The effort can depend on the model, so both are read again.
    this.requestModel(process, value)
      .then(() => this.askState(process))
      .catch(this.fail);
  }

  setEffort(effort: string) {
    this.wantedEffort = effort;
    this.settingsAsked = null;
    this.set({ effort });
    if (!this.process) return;
    const { process } = this;
    // Read again, or a late answer from before would show the old one.
    this.requestEffort(process, effort)
      .then(() => this.askState(process))
      .catch(this.fail);
  }

  stopTask(task_id: string) {
    if (this.process) this.control(this.process, { subtype: "stop_task", task_id }).catch(this.fail);
  }

  interrupt() {
    if (!this.snapshot.busy) return;
    if (!this.process || !this.turn) {
      // Nothing was sent yet, so there is nothing to interrupt but us.
      this.outbox = [];
      this.set(settle(this.snapshot, t("Gönderilmeden durduruldu.")));
      return;
    }
    this.interrupted = true;
    this.control(this.process, { subtype: "interrupt" }).catch(this.fail);
  }

  private async stopProcess() {
    const { process } = this;
    if (!process) return;
    this.run += 1;
    this.processGone();
    try {
      await api.stopSession(process);
    } catch (reason) {
      // It may have ended by itself a moment earlier.
      if (!hasEnded(reason)) throw reason;
    }
  }

  async close() {
    this.closed = true;
    clearInterval(this.follower);
    if (this.snapshot.waitsElsewhere) this.reportWaiting(false);
    await Promise.all([
      this.stopProcess(),
      this.ownShell?.close(),
      this.runs.close(),
      closePage(this.browserId),
    ]);
  }
}

export const useChat = (chat: Chat) => useSyncExternalStore(chat.subscribe, chat.getSnapshot);

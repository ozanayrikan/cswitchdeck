import { useSyncExternalStore } from "react";
import * as api from "./api";
import { Shell } from "./terminal";
import type { ScreenText } from "./screenText";

/** More is in the terminal itself. */
const MOST_LINES = 400;
const REDRAW_MS = 80;
/** A question that stands for this long waits for an answer. */
const WAITS_MS = 2000;
/** A second click sooner than this is a double click, not a wish to use force. */
const FORCE_AFTER_MS = 1000;

type Listener = () => void;

/** Tells those who look at it that it has changed. */
class Store<T> {
  private readonly listeners = new Set<Listener>();
  constructor(protected value: T) {}
  readonly get = () => this.value;
  readonly subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  protected set(value: T) {
    this.value = value;
    this.listeners.forEach((listener) => listener());
  }
}

export type RunState = "running" | "done" | "failed" | "stopped";
export type RunView = ScreenText & {
  state: RunState;
  code: number | null;
  /** It was asked to stop and still runs. */
  stopping: boolean;
  endedAt: number | null;
  /** It asked something and has been still since. */
  waits: boolean;
};

/** A command that was started from a message, and what it writes. */
export class Run extends Store<RunView> {
  readonly key = crypto.randomUUID();
  readonly startedAt = Date.now();
  readonly shell: Shell;
  private stopAskedAt = 0;
  private redraw: ReturnType<typeof setTimeout> | null = null;
  private quiet: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** The part of a message it was started from. */
    public place: string,
    readonly command: string,
    chat: string,
    folder: () => string,
    /** It began to stop, or ended. */
    private readonly onChange: () => void,
  ) {
    super({
      state: "running",
      code: null,
      stopping: false,
      endedAt: null,
      waits: false,
      text: "",
      cut: false,
      whole: false,
      asks: false,
    });
    this.shell = new Shell(folder, {
      chat,
      command,
      onChange: () => {
        this.redraw ??= setTimeout(this.draw, REDRAW_MS);
      },
      onEnd: this.end,
    });
    this.shell.start();
  }

  private draw = () => {
    this.redraw = null;
    clearTimeout(this.quiet);
    if (this.value.state !== "running") return;
    const screen = this.shell.read(MOST_LINES);
    this.set({ ...this.value, ...screen, waits: false });
    if (screen.asks) {
      this.quiet = setTimeout(() => this.set({ ...this.value, waits: true }), WAITS_MS);
    }
  };

  private end = (code: number | null) => {
    this.cancelTimers();
    const state = code === 0 ? "done" : this.value.stopping ? "stopped" : "failed";
    this.set({
      ...this.shell.read(MOST_LINES),
      state,
      code,
      stopping: false,
      endedAt: Date.now(),
      waits: false,
    });
    this.onChange();
  };

  private cancelTimers() {
    if (this.redraw !== null) clearTimeout(this.redraw);
    clearTimeout(this.quiet);
  }

  /** Asks it to end; the second time, it has to. */
  async stop() {
    if (this.value.state !== "running") return;
    const force = this.value.stopping;
    if (force && Date.now() - this.stopAskedAt < FORCE_AFTER_MS) return;
    if (!force) {
      this.stopAskedAt = Date.now();
      this.set({ ...this.value, stopping: true });
      this.onChange();
    }
    await this.shell.stop(force);
  }

  async close() {
    this.cancelTimers();
    await this.shell.close();
  }
}

export type RunList = {
  runs: readonly Run[];
  /** Shown in the terminal panel, in place of the chat's own shell. */
  opened: Run | null;
};

/** Not tried on Windows yet, so there a command is typed into the terminal panel. */
const canRunHere = () => !navigator.userAgent.includes("Windows");

/** The commands of a chat. They live outside React, like the chat. */
export class Runs extends Store<RunList> {
  /** Something may have been left for the next command. */
  private used = false;

  constructor(
    private readonly chat: string,
    private readonly folder: () => string,
    private readonly onOpen: () => void,
    private readonly onType: (command: string) => void,
  ) {
    super({ runs: [], opened: null });
  }

  /** Runs `command` below `place`, in place of an earlier run of the same. */
  start(place: string, command: string) {
    if (!canRunHere()) return this.onType(command);
    const { runs, opened } = this.value;
    const earlier = this.find(place, command);
    if (earlier?.get().state === "running") return;
    this.used = true;
    const run = new Run(place, command, this.chat, this.folder, () => this.set({ ...this.value }));
    this.set({
      runs: earlier ? runs.map((other) => (other === earlier ? run : other)) : [...runs, run],
      opened: opened === earlier ? null : opened,
    });
    if (earlier) void earlier.close().catch(console.error);
  }

  find(place: string, command: string) {
    return this.value.runs.find((run) => run.place === place && run.command === command);
  }

  /** Goes on with it in the terminal panel, where it can be typed to. */
  open(run: Run) {
    this.set({ ...this.value, opened: run });
    this.onOpen();
    run.shell.focus();
  }

  /** The panel shows the chat's own shell again. */
  leave = () => this.set({ ...this.value, opened: null });

  remove(run: Run) {
    const { runs, opened } = this.value;
    this.set({
      runs: runs.filter((other) => other !== run),
      opened: opened === run ? null : opened,
    });
    void run.close().catch(console.error);
  }

  isBusy = () => this.value.runs.some((run) => run.get().state === "running");

  /**
   * After the messages have changed, `placeNow` tells where a place is. What has
   * none any more is ended, as nobody could see or stop it.
   */
  rehome(placeNow: (place: string) => string | null) {
    for (const run of this.value.runs) {
      const place = placeNow(run.place);
      if (place === null) this.remove(run);
      else run.place = place;
    }
    this.set({ ...this.value });
  }

  async close() {
    if (!this.used) return;
    try {
      await Promise.all(this.value.runs.map((run) => run.close()));
    } finally {
      await api.closeRuns(this.chat);
    }
  }
}

export const useStore = <T>(store: Store<T>) => 
  useSyncExternalStore(store.subscribe, store.get, store.get);

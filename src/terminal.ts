import { explain, t } from "./i18n";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import * as api from "./api";
import { readScreen } from "./screenText";

const THEME = {
  background: "#00000000",
  foreground: "#f2f0ea",
  cursor: "#5bb594",
  cursorAccent: "#1a1a19",
  selectionBackground: "#5bb59455",
  black: "#3a3936",
  red: "#ee8a7c",
  green: "#5bb594",
  yellow: "#e0b872",
  blue: "#6aa7f0",
  magenta: "#c79bd8",
  cyan: "#74c3c9",
  white: "#d8d5cc",
  brightBlack: "#7d7a72",
  brightRed: "#f5a99e",
  brightGreen: "#74caa9",
  brightYellow: "#eccb91",
  brightBlue: "#8bbdf2",
  brightMagenta: "#d9b5e6",
  brightCyan: "#93d6db",
  brightWhite: "#ffffff",
};

/** For a shell that runs a single command. */
export type Single = {
  chat: string;
  command: string;
  /** The screen has changed. */
  onChange: () => void;
  /** Once, with null when it could not be started. */
  onEnd: (code: number | null) => void;
};

/** Wide enough for tables; what does not fit where it is shown is wrapped there. */
const SINGLE_COLS = 100;

/** A shell and its screen. Lives outside React, so hiding it loses nothing. */
export class Shell {
  private readonly element = document.createElement("div");
  private readonly screen = new Terminal({
    cols: SINGLE_COLS,
    allowTransparency: true,
    cursorBlink: true,
    fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace',
    fontSize: 12.5,
    lineHeight: 1.25,
    scrollback: 5000,
    theme: THEME,
  });
  private readonly fit = new FitAddon();
  private id: Promise<string> | null = null;
  private opened = false;
  private closed = false;
  private wantsFocus = false;
  /** Writes follow each other in the order they were typed. */
  private line: Promise<void> = Promise.resolve();

  constructor(
    private readonly folder: () => string,
    private readonly single: Single | null = null,
  ) {
    this.element.className = "terminal-screen";
    this.screen.loadAddon(this.fit);
    this.screen.onData((text) => {
      // After the end, any key starts a new shell.
      if (this.id) this.write(text);
      else if (!single) this.start();
    });
    this.screen.onResize(({ cols, rows }) => {
      this.id?.then((id) => api.resizeTerminal(id, cols, rows)).catch(this.fail);
    });
  }

  private fail = (reason: unknown) => {
    if (!this.closed) this.show(`${this.single ? "" : "\r\n"}${explain(reason)}\r\n`);
  };

  private show(output: string | Uint8Array, then?: () => void) {
    this.screen.write(output, () => {
      this.single?.onChange();
      then?.();
    });
  }

  start() {
    if (this.id || this.closed) return;
    const { cols, rows } = this.screen;
    const { single } = this;
    const onOutput = (output: ArrayBuffer | api.TerminalEnd) => {
      if (!("exit" in output)) return this.show(new Uint8Array(output));
      this.id = null;
      // Once all that came before is on the screen.
      if (single) this.show("", () => single.onEnd(output.exit));
      else this.show(t("\r\n[Kapandı. Yenisi için bir tuşa bas.]\r\n"));
    };
    const run = single && { chat: single.chat, command: single.command };
    const id = api.openTerminal(this.folder(), cols, rows, onOutput, run);
    this.id = id;
    id.catch((reason) => {
      this.id = null;
      this.fail(reason);
      if (single) this.show("", () => single.onEnd(null));
    });
  }

  private write(text: string) {
    const { id } = this;
    if (!id) return;
    this.line = this.line.then(async () => api.writeTerminal(await id, text)).catch(this.fail);
  }

  /** Shows it in `place` until the returned function is called. */
  attach(place: HTMLElement) {
    place.append(this.element);
    if (!this.opened) {
      this.opened = true;
      this.screen.open(this.element);
    }
    const observer = new ResizeObserver(() => {
      if (place.clientWidth > 0 && place.clientHeight > 0) this.fit.fit();
    });
    this.fit.fit();
    observer.observe(place);
    if (!this.single) this.start();
    if (this.wantsFocus) this.focus();
    return () => {
      observer.disconnect();
      this.element.remove();
    };
  }

  run(command: string) {
    this.start();
    this.write(`${command.replaceAll("\n", "\r")}\r`);
    this.focus();
  }

  /** The screen as text: at most the last `most` lines. */
  read(most: number) {
    return readScreen(this.screen.buffer.active, most);
  }

  /** Resolves when it has ended. */
  async stop(force: boolean) {
    const id = await this.id;
    if (id) await api.stopTerminal(id, force);
  }

  /** Typing goes here, once it is shown. */
  focus() {
    this.wantsFocus = !this.element.isConnected;
    this.screen.focus();
  }

  async close() {
    this.closed = true;
    const id = await this.id?.catch(() => null);
    if (id) await api.closeTerminal(id);
    this.screen.dispose();
  }
}

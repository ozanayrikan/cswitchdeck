import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Json } from "./conversation";
import { getSettings } from "./settings";
import type { Account, AccountMode, SearchHit, Session } from "./model";

export type StartRequest = {
  cwd: string;
  mode: AccountMode;
  resume: string | null;
  allowAccountSwitch: boolean;
  /** The last message that stays of the conversation to continue. */
  upTo: string | null;
  worktree: boolean;
  model: string | null;
};

export const listAccounts = () => invoke<Account[]>("list_accounts");
export const switchAccount = (number: number) => invoke<void>("switch_account", { number });
export type AccountChange =
  { kind: "rename"; name: string | null } | { kind: "rotation"; on: boolean };
export const changeAccount = (number: number, change: AccountChange) =>
  invoke<void>("change_account", { number, change });
export type SwitchRules = Record<string, string | number | null>;
export const switchRules = () => invoke<SwitchRules>("switch_rules");
export const setSwitchRule = (key: string, value: string | null) =>
  invoke<void>("set_switch_rule", { key, value });
export type Tool = { name: "claude" | "cswap"; path: string | null; version: string | null };
export const listTools = () => invoke<Tool[]>("list_tools");
/** For the menu and the question at the end, which are not part of the page. */
export const setTexts = (translated: Record<string, string>) =>
  invoke<void>("set_texts", { translated });
export const setAutoSwitch = (on: boolean) => invoke<void>("set_auto_switch", { on });
export type AutoSwitchReport = { switchedTo: number | null; problem: string | null };
export const onAutoSwitch = (handle: (report: AutoSwitchReport) => void) =>
  listen<AutoSwitchReport>("auto-switch", ({ payload }) => handle(payload));
export const listSessions = () => invoke<Session[]>("list_sessions");
/** Ids of conversations in which a turn is going on, also outside the app. */
export const workingSessions = () => invoke<string[]>("working_sessions");
export const projectKinds = (paths: string[]) =>
  invoke<Record<string, string>>("project_kinds", { paths });
/** Searches everywhere when no project is given; `sessions` are searched besides them. */
export const searchMessages = (query: string, projects: string[], sessions: string[]) =>
  invoke<SearchHit[]>("search_messages", { query, projects, sessions });
/** What was written from the byte `from` on; with null only where the end is. */
export const readConversation = (id: string, from: number | null) =>
  invoke<{ events: Json[]; end: number }>("read_conversation", { id, from });
/** The user's messages that can be gone back to, with the last message before each. */
export const rewindPoints = (id: string) =>
  invoke<{ uuid: string; before: string | null; /** Its text, when `readConversation` cuts it. */ long: string | null }[]>("rewind_points", { id });
export const isTrusted = (folder: string) => invoke<boolean>("is_trusted", { folder });

/** Resolves to the key that the calls below expect. */
export function startSession(request: StartRequest, onEvent: (event: Json) => void) {
  const events = new Channel<Json>();
  events.onmessage = onEvent;
  return invoke<string>("start_session", { request, events });
}
export const sendToSession = (id: string, message: Json) =>
  invoke<void>("send_to_session", { id, message });
export const conversationChanged = (id: string, conversation: string) =>
  invoke<void>("conversation_changed", { id, conversation });
export const stopSession = (id: string) => invoke<void>("stop_session", { id });

export const locateFile = (folder: string, name: string) =>
  invoke<string | null>("locate_file", { folder, name });
export type FilePreview = { path: string; size: number } & (
  | { kind: "text"; text: string; cut: boolean }
  | { kind: "image" | "folder" | "other" }
);
export const previewFile = (folder: string, name: string) =>
  invoke<FilePreview>("preview_file", { folder, name });
export const readImage = (folder: string, name: string) =>
  invoke<ArrayBuffer>("read_image", { folder, name });
export const openFile = (folder: string, name: string) =>
  invoke<void>("open_file", { folder, name });
/** Keeps a picture as a temporary file and tells where. */
export const savePicture = (bytes: Uint8Array) => invoke<string>("save_picture", bytes);
/** Keeps a copy of a file as a temporary file and tells where. */
export const saveFile = (name: string, bytes: Uint8Array) => {
  const head = new TextEncoder().encode(`${name}\0`);
  const body = new Uint8Array(head.length + bytes.length);
  body.set(head);
  body.set(bytes, head.length);
  return invoke<string>("save_file", body);
};
/** Where the files of the current drop are; empty when the system does not tell. */
export const droppedPaths = () => invoke<string[]>("dropped_paths");
export const scratchFolder = () => invoke<{ path: string; isNew: boolean }>("scratch_folder");
/** Where a running command writes; null when that cannot be told. */
export const taskOutput = (session: string, task: string) =>
  invoke<string | null>("task_output", { session, task });
export const gitBranch = (folder: string) => invoke<string | null>("git_branch", { folder });
/** The end of a command's or agent's output. */
export const readTail = (path: string) => invoke<string>("read_tail", { path });

/** `exit` is its code; null when nobody knows how it ended. */
export type TerminalEnd = { exit: number | null };
/**
 * `run` is a single command of a chat; without it, the shell is there to type in.
 * Resolves to the key that the calls below expect.
 */
export function openTerminal(
  folder: string,
  cols: number,
  rows: number,
  onOutput: (output: ArrayBuffer | TerminalEnd) => void,
  run: { chat: string; command: string } | null = null,
) {
  const output = new Channel<ArrayBuffer | TerminalEnd>();
  output.onmessage = onOutput;
  return invoke<string>("open_terminal", { folder, cols, rows, run, output });
}
export const writeTerminal = (id: string, text: string) =>
  invoke<void>("write_terminal", { id, text });
export const resizeTerminal = (id: string, cols: number, rows: number) =>
  invoke<void>("resize_terminal", { id, cols, rows });
/** Resolves when it has ended. */
export const stopTerminal = (id: string, force: boolean) =>
  invoke<void>("stop_terminal", { id, force });
/** Ends the commands of a chat and forgets the folder and variables they left. */
export const closeRuns = (chat: string) => invoke<void>("close_runs", { chat });
export const closeTerminal = (id: string) => invoke<void>("close_terminal", { id });

export type Bounds = { x: number; y: number; width: number; height: number };
export const browserOpen = (id: string, url: string) => invoke<void>("browser_open", { id, url });
export const browserPlace = (id: string, bounds: Bounds | null) =>
  invoke<void>("browser_place", { id, bounds });
/** Resolves to the result as JSON. */
export const browserRun = (id: string, script: string) =>
  invoke<string>("browser_run", { id, script });
export const browserPicture = (id: string) => invoke<ArrayBuffer>("browser_picture", { id });
export const browserClose = (id: string) => invoke<void>("browser_close", { id });
type BrowserNews = { id: string; url: string; loading: boolean };
export const onBrowser = (handle: (news: BrowserNews) => void) =>
  getCurrentWebview().listen<BrowserNews>("browser", ({ payload }) => handle(payload));

export const openLink = (url: string) => invoke<void>("open_link", { url, chrome: getSettings().links === "chrome" });
/** A message of this chat waits for work elsewhere and is not sent yet. */
export const chatWaits = (id: string, waits: boolean) => invoke<void>("chat_waits", { id, waits });
export const pageLoaded = () => invoke<void>("page_loaded");
export const openWindow = () => invoke<void>("open_window");
/** Resolves to the number of a newer version, if there is one. */
export const checkUpdate = () => invoke<string | null>("check_update");
type Progress = { done: number; total: number | null };
export function downloadUpdate(onProgress: (progress: Progress) => void) {
  const progress = new Channel<Progress>();
  progress.onmessage = onProgress;
  return invoke<void>("download_update", { progress });
}
/** What would be lost if the app ended now, in all windows. */
export const openWork = () => invoke<{ running: number; waiting: number }>("open_work");
/** The app starts anew in the course of it. */
export const installUpdate = () => invoke<void>("install_update");
/** `chat` comes back through `onNotificationClick`. */
export const notify = (chat: string, title: string, body: string) =>
  invoke<void>("notify", { chat, title, body });
export const onNotificationClick = (handle: (chat: string) => void) =>
  getCurrentWebview().listen<string>("notification", ({ payload }) => handle(payload));

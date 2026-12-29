/** What the user set in the settings; shared by all windows. */

import { useSyncExternalStore } from "react";

export const ACCENTS = {
  green: "#5bb594",
  blue: "#6aa7f0",
  violet: "#a894f0",
  amber: "#dba94f",
  rose: "#e58aa4",
};

export const DEFAULT_SETTINGS = {
  /** A language code, or "system". */
  language: "system",
  links: "chrome" as "chrome" | "browser",
  sendWith: "enter" as "enter" | "mod",
  permissionMode: "auto",
  textSize: 15,
  font: "reading" as "reading" | "system" | "serif",
  accent: "green" as keyof typeof ACCENTS,
  motion: "system" as "system" | "none",
  snow: true,
  thoughts: true,
  /** Closing a card of the board goes on to a smaller layout. */
  shrinkBoard: false,
  /** Goes on by itself when the limit that stopped a chat is over. */
  goOn: false,
  notifyWaiting: true,
  notifyDone: true,
  notifyFailed: true,
  sound: true,
  /** Of 100. */
  volume: 60,
};
export type Settings = typeof DEFAULT_SETTINGS;

const KEY = "shiftdeck.settings";
const listeners = new Set<() => void>();
let current: Settings | null = null;

const read = (): Settings => ({
  ...DEFAULT_SETTINGS,
  ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>),
});
const tell = () => {
  current = null;
  for (const listener of listeners) listener();
};

export const getSettings = (): Settings => (current ??= read());

/** Only what differs from the defaults is stored, so that better defaults reach everyone. */
export function changeSettings(change: Partial<Settings>) {
  const next = { ...read(), ...change };
  const own = Object.entries(next).filter(
    ([key, value]) => value !== DEFAULT_SETTINGS[key as keyof Settings],
  );
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(own)));
  tell();
}

export function resetSettings() {
  localStorage.removeItem(KEY);
  tell();
}

export function subscribeSettings(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}
const onStorage = ({ key }: StorageEvent) => {
  if (key === KEY) tell();
};

export const isStill = () =>
  getSettings().motion === "none" || matchMedia("(prefers-reduced-motion: reduce)").matches;

const FONTS = {
  reading: "var(--reading-own)",
  system: '-apple-system, "SF Pro Text", "Segoe UI", system-ui, sans-serif',
  serif: 'ui-serif, "New York", Georgia, serif',
};

/** The style sheet does the rest. */
export function applyLook() {
  const { accent, font, motion, textSize, thoughts } = getSettings();
  const { dataset, style } = document.documentElement;
  dataset.motion = motion;
  dataset.thoughts = thoughts ? "on" : "off";
  style.setProperty("--accent", ACCENTS[accent]);
  style.setProperty("--reading", FONTS[font]);
  style.setProperty("--reading-size", `${textSize}px`);
}

/** Whether Enter is meant to send, and not to begin a line. */
export function isSend(event: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey">) {
  if (event.key !== "Enter" || event.shiftKey) return false;
  return getSettings().sendWith === "enter" || event.metaKey || event.ctrlKey;
}

export const useSettings = () => useSyncExternalStore(subscribeSettings, getSettings);

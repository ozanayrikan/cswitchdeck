import { beforeEach, expect, it, vi } from "vitest";
import { changeSettings, DEFAULT_SETTINGS, getSettings, isSend, resetSettings } from "./settings";

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
  removeItem: (key: string) => stored.delete(key),
});

beforeEach(resetSettings);

it("stores only what differs from the defaults", () => {
  changeSettings({ snow: false, volume: DEFAULT_SETTINGS.volume });
  expect(getSettings().snow).toBe(false);
  expect(stored.get("shiftdeck.settings")).toBe('{"snow":false}');
  resetSettings();
  expect(getSettings()).toEqual(DEFAULT_SETTINGS);
});

it("sends with the chosen key", () => {
  const enter = { key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false };
  expect(isSend(enter)).toBe(true);
  expect(isSend({ ...enter, shiftKey: true })).toBe(false);
  changeSettings({ sendWith: "mod" });
  expect(isSend(enter)).toBe(false);
  expect(isSend({ ...enter, metaKey: true })).toBe(true);
});

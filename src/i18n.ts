/**
 * The interface in several languages. Texts stand in the code in Turkish and
 * are the keys of the catalogs in `locales`.
 */

import { useSyncExternalStore } from "react";
import { getSettings, subscribeSettings } from "./settings";

export const LANGUAGES = {
  tr: "Türkçe",
  en: "English",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  it: "Italiano",
  ja: "日本語",
  ko: "한국어",
  nl: "Nederlands",
  pl: "Polski",
  pt: "Português (Brasil)",
  ru: "Русский",
  uk: "Українська",
  zh: "简体中文",
};
export type Language = keyof typeof LANGUAGES;
export type Texts = Record<string, string>;

const LOCALES: Partial<Record<Language, string>> = { pt: "pt-BR", zh: "zh-CN" };
const isLanguage = (code: string): code is Language => Object.hasOwn(LANGUAGES, code);

let current: Language = "tr";
let texts: Texts = {};
const listeners = new Set<() => void>();

export const language = () => current;
/** For numbers, dates and letter case. */
export const locale = () => LOCALES[current] ?? current;

export function applyTexts(next: Language, catalog: Texts) {
  current = next;
  texts = catalog;
  for (const listener of listeners) listener();
}

/** The one that was chosen, or the first of the system's that there is. */
export function wantedLanguage(chosen: string, system: readonly string[]): Language {
  if (isLanguage(chosen)) return chosen;
  return system.map((tag) => tag.slice(0, 2).toLowerCase()).find(isLanguage) ?? "en";
}

const catalogs = import.meta.glob<{ default: Texts }>("./locales/*.json");

async function load() {
  const wanted = wantedLanguage(getSettings().language, navigator.languages);
  if (wanted === current) return;
  const catalog = wanted === "tr" ? {} : (await catalogs[`./locales/${wanted}.json`]?.())?.default;
  // Another choice may have been made meanwhile.
  if (wanted !== wantedLanguage(getSettings().language, navigator.languages)) return;
  if (!catalog) throw new Error(`Dil dosyası yok: ${wanted}`);
  applyTexts(wanted, catalog);
  document.documentElement.lang = locale();
}

/** Resolves once texts can be shown. */
export async function startLanguage() {
  await load();
  subscribeSettings(() => void load().catch(console.error));
}

export const onLanguage = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** Draws the component again when the language changes. */
export const useLanguage = () => useSyncExternalStore(onLanguage, language);

/**
 * Forms stand side by side, as in `{0} day|{0} days`, in the order one, few,
 * many; the last is also for all others.
 */
function form(text: string, values: unknown[]): string {
  const forms = text.split("|");
  if (forms.length === 1) return text;
  const count = values.find((value) => typeof value === "number") ?? 0;
  const kind = new Intl.PluralRules(locale()).select(count);
  const at = { one: 0, few: 1, many: 2 }[kind as "one" | "few" | "many"] ?? forms.length - 1;
  return forms[Math.min(at, forms.length - 1)] ?? text;
}

const shown = (value: unknown) =>
  typeof value === "number" ? value.toLocaleString(locale()) : String(value);

/** The text in the language of the interface, with its values put in. */
export const t = (text: string, ...values: unknown[]): string =>
  form(texts[text] ?? text, values).replace(/\{(\d)\}/g, (place, at: string) =>
    // The app's other half fills in what is left open here.
    Number(at) in values ? shown(values[Number(at)]) : place,
  );

/** Marks a text that is kept and only later shown through `t`. */
export const tr = (text: string): string => text;

export const percent = (value: number) =>
  (value / 100).toLocaleString(locale(), { style: "percent" });

type Unit = "second" | "minute" | "hour" | "day";
export const amountOf = (value: number, unit: Unit, unitDisplay: "long" | "short" | "narrow") =>
  value
    .toLocaleString(locale(), { style: "unit", unit, unitDisplay, maximumFractionDigits: 1 })
    .replace(/\.$/, "");

/** A failure as the app's other half tells it: a text, or a text and a reason after a colon. */
export function explain(reason: unknown): string {
  const text = reason instanceof Error ? reason.message : String(reason);
  if (texts[text]) return t(text);
  const [, what, why] = /^(.+?): (.+)$/s.exec(text) ?? [];
  return what && why !== undefined && texts[`${what}: {0}`] ? t(`${what}: {0}`, why) : text;
}

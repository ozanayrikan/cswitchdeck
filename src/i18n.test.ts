import { afterEach, expect, it, vi } from "vitest";
import { amountOf, applyTexts, explain, LANGUAGES, percent, t, wantedLanguage, type Texts } from "./i18n";
import * as api from "./api";
import { FAILURES, translateOutside } from "./native";

vi.mock("./api", () => ({ setTexts: vi.fn() }));

const catalogs = import.meta.glob<Texts>("./locales/*.json", { eager: true, import: "default" });
const sources = import.meta.glob<string>(["./*.ts", "./*.tsx", "!./*.test.ts", "!./*.test.tsx"], {
  eager: true,
  query: "?raw",
  import: "default",
});

/** Every text given to `t` or `tr` in the code. */
const keys = new Set(
  Object.values(sources).flatMap((source) =>
    Array.from(source.matchAll(/\btr?\(\s*("(?:[^"\\]|\\.)*")/g), ([, text]) => JSON.parse(text ?? "") as string),
  ),
);
const places = (text: string) => [...new Set(text.match(/\{\d\}/g))].sort().join();

afterEach(() => applyTexts("tr", {}));

it("has a catalog for every language but the one of the code", () => {
  const names = Object.keys(LANGUAGES).filter((name) => name !== "tr");
  expect(Object.keys(catalogs).sort()).toEqual(names.map((name) => `./locales/${name}.json`).sort());
});

it.each(Object.entries(catalogs))("%s has every text and nothing else", (_, texts) => {
  expect(Object.keys(texts).filter((key) => !keys.has(key))).toEqual([]);
  expect([...keys].filter((key) => !texts[key])).toEqual([]);
  const wrong = Object.entries(texts).filter(([key, text]) =>
    text.split("|").some((form) => places(form) !== places(key)),
  );
  expect(wrong).toEqual([]);
});

it("chooses the form by the number", () => {
  applyTexts("ru", { "{0} gün": "{0} день|{0} дня|{0} дней" });
  expect([1, 3, 5].map((days) => t("{0} gün", days))).toEqual(["1 день", "3 дня", "5 дней"]);
  applyTexts("en", { "{0} gün": "{0} day|{0} days" });
  expect(t("{0} gün", 2000)).toBe("2,000 days");
});

it("writes numbers the way of the language", () => {
  expect(percent(40)).toBe("%40");
  expect(amountOf(3, "minute", "long")).toBe("3 dakika");
  applyTexts("de", {});
  expect(percent(40).replace(/\s/, " ")).toBe("40 %");
});

it("explains failures with their reason", () => {
  applyTexts("en", { "Dosya bulunamadı: {0}": "File not found: {0}" });
  expect(explain("Dosya bulunamadı: a: b.txt")).toBe("File not found: a: b.txt");
  expect(explain(new Error("cswap: no such account"))).toBe("cswap: no such account");
});

it("follows the system unless a language is chosen", () => {
  expect(wantedLanguage("system", ["ar-EG", "pt-PT"])).toBe("pt");
  expect(wantedLanguage("system", ["ar"])).toBe("en");
  expect(wantedLanguage("ja", ["tr"])).toBe("ja");
});

it("leaves the counts open for the question before the end", () => {
  applyTexts("en", catalogs["./locales/en.json"] ?? {});
  void translateOutside();
  const texts = Object.values(vi.mocked(api.setTexts).mock.lastCall?.[0] ?? {});
  expect(texts).toContain("Quit CSwitchDeck");
  expect(texts.find((text) => text.includes("{0}"))).toContain("{1}");
});

it("knows every failure that the app's other half tells", () => {
  const rust = import.meta.glob<string>("../src-tauri/src/*.rs", { eager: true, query: "?raw", import: "default" });
  const told = Object.values(rust)
    .map((source) => source.split("#[cfg(test)]\nmod tests")[0] ?? "")
    .flatMap((source) =>
      Array.from(
        source.matchAll(/(?:Err\(|ok_or\(|ENDED: &str = |map_err\(\|[^|]*\|\s*|format!\(\s*)"([^"]*[çğışöüÇĞİŞÖÜ][^"]*)"/g),
        ([, text = ""]) => text.replace(/: \{.*$/, ": {0}"),
      ),
    );
  expect(told.length).toBeGreaterThan(40);
  expect([...new Set(told)].filter((text) => !FAILURES.includes(text))).toEqual([]);
});

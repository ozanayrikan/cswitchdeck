import { expect, it } from "vitest";
import { placeOf, roomFor, staysAtEnd, wantsUp } from "./following";

const at = (scrollTop: number, scrollHeight = 1000) =>
  placeOf({ scrollTop, scrollHeight, clientHeight: 400 });

it("stays at the end while text is added", () => {
  expect(staysAtEnd(true, at(600), at(600))).toBe(true);
  expect(staysAtEnd(true, at(600), at(600, 1300))).toBe(true);
});

it("stops when the user scrolls up, even a little and while text is added", () => {
  expect(staysAtEnd(true, at(600), at(590))).toBe(false);
  expect(staysAtEnd(true, at(600), at(500, 1300))).toBe(false);
});

it("leaves the view alone until the user is back at the end", () => {
  expect(staysAtEnd(false, at(200), at(200, 1300))).toBe(false);
  expect(staysAtEnd(false, at(200), at(300))).toBe(false);
  expect(staysAtEnd(false, at(300), at(560))).toBe(true);
  expect(staysAtEnd(false, at(300), at(600))).toBe(true);
});

it("goes on when the text gets shorter and the browser moves the view", () => {
  expect(staysAtEnd(true, at(600), at(450, 850))).toBe(true);
});

it("goes on when text arrives while the view bounces back from its end", () => {
  expect(staysAtEnd(true, at(620), at(610, 1100))).toBe(true);
});

it("does not take a view that moves with what grows above it for the user's wish", () => {
  expect(staysAtEnd(false, at(550), at(650, 1100))).toBe(false);
});

it("makes room for an output only when it does not fit, and keeps its command in view", () => {
  expect(roomFor({ top: 200, bottom: 400 }, 600)).toBe(0);
  expect(roomFor({ top: 500, bottom: 640 }, 600)).toBe(40);
  expect(roomFor({ top: 100, bottom: 900 }, 600)).toBe(28);
  expect(roomFor({ top: 20, bottom: 900 }, 600)).toBe(0);
});

it("knows a wish to go up before the view has moved", () => {
  expect([{ deltaY: -1 }, { deltaY: 0 }, { deltaY: 3 }].map(wantsUp)).toEqual([true, false, false]);
  const key = (key: string, shiftKey = false) => wantsUp({ key, shiftKey });
  expect([key("PageUp"), key(" ", true), key(" "), key("End")]).toEqual([true, true, false, false]);
});

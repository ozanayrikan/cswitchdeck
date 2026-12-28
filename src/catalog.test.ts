import { expect, it } from "vitest";
import { offered } from "./catalog";

const models = [
  { value: "opus", id: "o", name: "Opus", efforts: ["low", "high"] },
  { value: "haiku", id: "h", name: "Haiku", efforts: [] },
];

it("starts with what was picked, as far as it is still offered", () => {
  const pick = (model: string, effort: string) => {
    const found = offered({ model, effort }, models);
    return [found.model?.value, found.effort];
  };
  expect(pick("opus", "high")).toEqual(["opus", "high"]);
  expect(pick("opus", "max")).toEqual(["opus", "low"]);
  expect(pick("haiku", "high")).toEqual(["haiku", null]);
  expect(pick("gone", "high")).toEqual(["opus", "high"]);
});

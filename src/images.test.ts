import { expect, it } from "vitest";
import { imagesIn, isNameOf, placeLook, stepImage } from "./images";

it("finds images in an answer once", () => {
  const text = "`out/a.png` ve [b](/w/b.JPG), yine out/a.png. https://x.y/c.png a.png.bak";
  expect(imagesIn(text)).toEqual(["out/a.png", "/w/b.JPG"]);
  expect(imagesIn("Grafik out/c.png.")).toEqual(["out/c.png"]);
  expect(isNameOf("./a.png", "/w/a.png")).toBe(true);
  expect(isNameOf("a.png", "/w/data.png")).toBe(false);
});

it("shows images of finished steps only", () => {
  const step = (result: string | null, failed = false, file_path = "/a.png") =>
    ({ kind: "tool", key: "a", input: { file_path }, result, failed }) as never;
  expect(stepImage(step("ok"))).toBe("/a.png");
  expect(stepImage(step(null))).toBeNull();
  expect(stepImage(step("x", true))).toBeNull();
  expect(stepImage(step("ok", false, "/a.ts"))).toBeNull();
});

it("enlarges as far as the window allows, small images too", () => {
  const room = { width: 1400, height: 800 };
  const wide = placeLook({ width: 2800, height: 1400 }, room);
  expect(wide.width).toBeCloseTo(1316);
  expect(wide.left * 2 + wide.width).toBeCloseTo(room.width);
  expect(placeLook({ width: 500, height: 3000 }, room).height).toBeCloseTo(752);
  expect(placeLook({ width: 300, height: 200 }, room)).toMatchObject({ width: 600, height: 400 });
});

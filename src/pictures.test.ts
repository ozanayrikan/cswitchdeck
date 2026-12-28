import { expect, it } from "vitest";
import { pastedPictures, splitPictures, withPictures } from "./pictures";

const paste = (files: { type: string }[], texts: Record<string, string> = {}) =>
  ({ files, getData: (type: string) => texts[type] ?? "" }) as unknown as DataTransfer;
const png = { type: "image/png" };

it("takes pictures from a paste", () => {
  expect(pastedPictures(paste([png, { type: "text/plain" }]))).toEqual([png]);
  // A copied file comes with its name, a picture of a page with its markup.
  expect(pastedPictures(paste([png], { "text/plain": "a.png" }))).toEqual([png]);
  expect(pastedPictures(paste([png], { "text/html": "<img>" }))).toEqual([png]);
});

it("leaves cells and formatted text as text", () => {
  const cells = { "text/html": "<table>", "text/plain": "1\t2" };
  expect(pastedPictures(paste([png], cells))).toEqual([]);
});

it("names pictures in the message and finds them again", () => {
  const paths = ["/var/T/shiftdeck/picture-1.png", "C:\\a b\\shiftdeck\\picture-2.jpg"];
  const message = withPictures("/kontrol bak", paths);
  expect(message.startsWith("/kontrol bak\n\n@/var/T/")).toBe(true);
  expect(splitPictures(message)).toEqual({ text: "/kontrol bak", paths });
  expect(splitPictures(withPictures("", paths))).toEqual({ text: "", paths });
  expect(splitPictures("bak @src/a.png").paths).toEqual([]);
});

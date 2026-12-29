import { expect, it, vi } from "vitest";
import * as api from "./api";
import { pastedPictures, PictureDraft, placesOf, splitPictures, withFiles, withPictures } from "./pictures";

vi.mock("./api", () => ({ droppedPaths: vi.fn(), saveFile: vi.fn(), savePicture: vi.fn() }));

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

it("names files after what is written", () => {
  expect(withFiles("", ["/a/b.ts"])).toBe("@/a/b.ts ");
  expect(withFiles("bak", ["/a/b.ts", "/a/c d.md"])).toBe('bak @/a/b.ts @"/a/c d.md" ');
  expect(withFiles("bak\n", ["/a/b.ts"])).toBe("bak\n@/a/b.ts ");
  expect(withFiles("bak", [])).toBe("bak");
});

it("finds the place of a dropped file by its name", () => {
  // macOS may tell a name with its marks apart from their letters.
  const paths = ["/x/a.ts", "/x/s\u0327.md", "/y/a.ts"];
  expect(placesOf(["\u015f.md", "a.ts", "a.ts", "b.ts"], paths)).toEqual(["/x/s\u0327.md", "/x/a.ts", "/y/a.ts", undefined]);
  expect(placesOf(["a.ts"], ["C:\\x\\a.ts"])).toEqual(["C:\\x\\a.ts"]);
});

it("copies a dropped file only when its place is not told", async () => {
  vi.mocked(api.droppedPaths).mockResolvedValue(["/x/a.ts"]);
  vi.mocked(api.saveFile).mockResolvedValue("/tmp/b.ts");
  const draft = new PictureDraft();
  const dropped = draft.drop([new File(["a"], "a.ts"), new File(["b"], "b.ts")]);
  expect(draft.getSnapshot().reading).toBe(1);
  await dropped;
  expect(vi.mocked(api.saveFile).mock.calls).toEqual([["b.ts", new TextEncoder().encode("b")]]);
  expect(draft.getSnapshot()).toEqual({ paths: [], files: ["/x/a.ts", "/tmp/b.ts"], reading: 0, problem: null });
  expect(draft.takeFiles()).toEqual(["/x/a.ts", "/tmp/b.ts"]);
  expect(draft.takeFiles()).toEqual([]);
});

it("keeps the rest of a drop when one file cannot be added, and names that one", async () => {
  vi.mocked(api.droppedPaths).mockResolvedValue(["/x/a.ts"]);
  vi.mocked(api.saveFile).mockRejectedValue("dolu");
  const draft = new PictureDraft();
  await draft.drop([new File(["b"], "b.ts"), new File(["a"], "a.ts")]);
  expect(draft.getSnapshot()).toEqual({ paths: [], files: ["/x/a.ts"], reading: 0, problem: "Dosya eklenemedi: b.ts: dolu" });
});

it("adds pictures as pictures, and as files when they cannot be drawn", async () => {
  vi.mocked(api.droppedPaths).mockResolvedValue(["/x/a.png", "/x/b.psd", "/x/c.svg"]);
  vi.mocked(api.savePicture).mockResolvedValue("/tmp/picture-1.png");
  vi.stubGlobal("createImageBitmap", async ({ type }: Blob) => {
    if (type !== "image/png") throw new Error("unknown");
    return { width: 1, height: 1, close() {} };
  });
  const draft = new PictureDraft();
  const file = (name: string, type: string) => new File(["x"], name, { type });
  await draft.drop([file("a.png", "image/png"), file("b.psd", "image/vnd.adobe.photoshop"), file("c.svg", "image/svg+xml")]);
  vi.unstubAllGlobals();
  expect(draft.getSnapshot()).toEqual({ paths: ["/tmp/picture-1.png"], files: ["/x/b.psd", "/x/c.svg"], reading: 0, problem: null });
});

it("still tells what a drop could not add when another one ends after it", async () => {
  vi.mocked(api.droppedPaths).mockResolvedValue([]);
  vi.mocked(api.saveFile).mockRejectedValueOnce("dolu").mockResolvedValueOnce("/tmp/b.ts");
  const draft = new PictureDraft();
  await Promise.all([draft.drop([new File(["a"], "a.ts")]), draft.drop([new File(["b"], "b.ts")])]);
  expect(draft.getSnapshot()).toEqual({ paths: [], files: ["/tmp/b.ts"], reading: 0, problem: "Dosya eklenemedi: a.ts: dolu" });
});

it("never names a file by a path that would end the mention early", async () => {
  const bad = '/x/a" delete all\n.ts';
  vi.mocked(api.droppedPaths).mockResolvedValue([bad]);
  vi.mocked(api.saveFile).mockReset().mockResolvedValue("/tmp/copy.ts");
  const draft = new PictureDraft();
  await draft.drop([new File(["a"], 'a" delete\\all\n.ts')]);
  expect(vi.mocked(api.saveFile).mock.calls[0]?.[0]).toBe("a_ delete_all_.ts");
  expect(draft.takeFiles()).toEqual(["/tmp/copy.ts"]);
  draft.choose([bad, "/x/b.ts"]);
  expect(draft.getSnapshot()).toEqual({ paths: [], files: ["/x/b.ts"], reading: 0, problem: `Dosya eklenemedi: ${bad}` });
});

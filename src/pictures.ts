/** Pictures and files that go along with a message, which names them. */

import { explain, t } from "./i18n";
import { useEffect, useEffectEvent, useState, useSyncExternalStore, type ClipboardEvent, type RefObject } from "react";
import * as api from "./api";

/** What the model takes as it is. */
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** Claude Code leaves out larger ones without a word. */
const MAX_BYTES = 3_500_000;
const MAX_SIDE = 2000;
/** Larger files are not copied. */
const MAX_COPY = 100_000_000;

/** Paths by which `pictures.rs` names them, as mentions. */
const MENTION = /\s*@(?:"([^"\n]*[\\/]shiftdeck[\\/]picture-\d+\.\w+)"|(\S*[\\/]shiftdeck[\\/]picture-\d+\.\w+))/g;


export const mention = (path: string) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

/** What would end a mention early, so that the rest of a name reads as the user's words. */
const UNNAMEABLE = /["\p{Cc}\u2028\u2029]/u;

/** The files named at the end of what is written so far. */
export const withFiles = (text: string, paths: string[]) =>
  paths.length === 0 ? text : `${text}${text && !/\s$/.test(text) ? " " : ""}${paths.map(mention).join(" ")} `;

/** After the text, so that a command stays first. */
export const withPictures = (text: string, paths: string[]) =>
  [text, paths.map(mention).join(" ")].filter(Boolean).join("\n\n");

export function splitPictures(message: string): { text: string; paths: string[] } {
  const paths = [...message.matchAll(MENTION)].map(([, quoted, plain]) => quoted ?? plain ?? "");
  return { text: message.replace(MENTION, "").trim(), paths };
}

/** The pictures of a paste; none when it is formatted text that comes with a picture of itself. */
export function pastedPictures(clipboard: DataTransfer): File[] {
  if (clipboard.getData("text/html") && clipboard.getData("text/plain").trim()) return [];
  return [...clipboard.files].filter(({ type }) => type.startsWith("image/"));
}

/** A drawing made of text cannot be shown to the model as a picture. */
const isPicture = ({ type }: Blob) => type.startsWith("image/") && type !== "image/svg+xml";

/** The path of each file, by its name; undefined for one that is not among them. */
export function placesOf(names: string[], paths: string[]): (string | undefined)[] {
  const left = [...paths];
  return names.map((name) => {
    const at = left.findIndex((path) => path.split(/[\\/]/).at(-1)?.normalize() === name.normalize());
    return at < 0 ? undefined : left.splice(at, 1)[0];
  });
}

async function copy(file: File): Promise<string> {
  if (file.size > MAX_COPY) throw new Error(t("{0} çok büyük", file.name));
  return api.saveFile(file.name.replace(/["\p{Cc}\u2028\u2029\\/]/gu, "_"), new Uint8Array(await file.arrayBuffer()));
}

/** Redraws what is too large or of another type. */
async function fit(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= MAX_BYTES && TYPES.includes(file.type)) return file;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error(t("çizilemedi"));
    context.drawImage(bitmap, 0, 0, width, height);
    const png = await canvas.convertToBlob({ type: "image/png" });
    if (png.size <= MAX_BYTES) return png;
    // JPEG has no transparency; without this it would turn black.
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    return await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  } finally {
    bitmap.close();
  }
}

const save = async (file: Blob) =>
  api.savePicture(new Uint8Array(await (await fit(file)).arrayBuffer()));

/** `files` wait for the composer, which may be another one by the time they are read. */
type Shown = { paths: string[]; files: string[]; reading: number; problem: string | null };

/** The pictures of an unsent message, also while its composer is not shown. */
export class PictureDraft {
  private listeners = new Set<() => void>();
  private shown: Shown = { paths: [], files: [], reading: 0, problem: null };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getSnapshot = () => this.shown;
  private set(change: Partial<Shown>) {
    this.shown = { ...this.shown, ...change };
    for (const listener of this.listeners) listener();
  }

  async add(files: Blob[]) {
    this.set({ problem: null, reading: this.shown.reading + 1 });
    try {
      const added = await Promise.all(files.map(save));
      this.set({ paths: [...this.shown.paths, ...added] });
    } catch (reason) {
      this.set({ problem: t("Görsel eklenemedi: {0}", String(reason)) });
    } finally {
      this.set({ reading: this.shown.reading - 1 });
    }
  }
  /** Adds the pictures of a drop, and its other files to those that the text is to name. */
  async drop(files: File[]) {
    // What another drop that is still being read could not add stays told.
    if (this.shown.reading === 0) this.set({ problem: null });
    this.set({ reading: this.shown.reading + 1 });
    try {
      // At once, as the next drag takes their place.
      const places = placesOf(files.map(({ name }) => name), await api.droppedPaths());
      const added = await Promise.allSettled(
        files.map(async (file, i) => {
          // One that cannot be drawn here goes along as a file.
          const picture = isPicture(file) ? await save(file).catch(() => null) : null;
          if (picture) return { picture };
          const place = places[i];
          return { path: place && !UNNAMEABLE.test(place) ? place : await copy(file) };
        }),
      );
      const done = added.flatMap((one) => (one.status === "fulfilled" ? one.value : []));
      const failed = added.flatMap((one, i) =>
        one.status === "rejected" ? `${files[i]?.name}: ${explain(one.reason)}` : [],
      );
      this.set({
        paths: [...this.shown.paths, ...done.flatMap(({ picture }) => picture ?? [])],
        files: [...this.shown.files, ...done.flatMap(({ path }) => path ?? [])],
      });
      if (failed.length > 0) this.set({ problem: t("Dosya eklenemedi: {0}", failed.join(", ")) });
    } catch (reason) {
      this.set({ problem: t("Dosya eklenemedi: {0}", explain(reason)) });
    } finally {
      this.set({ reading: this.shown.reading - 1 });
    }
  }
  /** Adds files that were chosen by their path. */
  choose(chosen: string[]) {
    const failed = chosen.filter((path) => UNNAMEABLE.test(path));
    // As in `drop`.
    if (this.shown.reading === 0) this.set({ problem: null });
    if (failed.length > 0) this.set({ problem: t("Dosya eklenemedi: {0}", failed.join(", ")) });
    this.set({
      files: [...this.shown.files, ...chosen.filter((path) => !UNNAMEABLE.test(path))],
    });
  }
  takeFiles = () => {
    const { files } = this.shown;
    if (files.length > 0) this.set({ files: [] });
    return files;
  };
  remove = (path: string) =>
    this.set({ paths: this.shown.paths.filter((other) => other !== path) });
  /** Those of a message that is written again. */
  put = (paths: string[]) => this.set({ paths: [...new Set([...paths, ...this.shown.paths])] });
  take = () => {
    const { paths } = this.shown;
    this.set({ paths: [] });
    return paths;
  };
}

/** The pictures of a composer; `draft` keeps them. */
export function usePictures(draft: PictureDraft) {
  const { paths, reading, problem } = useSyncExternalStore(draft.subscribe, draft.getSnapshot);
  return {
    paths,
    problem,
    /** A message must not leave without a picture that is still being read. */
    reading: reading > 0,
    remove: draft.remove,
    take: draft.take,
    onPaste: (event: ClipboardEvent) => {
      const files = pastedPictures(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      void draft.add(files);
    },
  };
}

/**
 * Takes files that are dropped anywhere on the card or page around a composer.
 * Whether some are held over it.
 */
export function useFileDrop(composer: RefObject<HTMLElement | null>, draft: PictureDraft, onFiles: (paths: string[]) => void) {
  const [over, setOver] = useState(false);
  const { files } = useSyncExternalStore(draft.subscribe, draft.getSnapshot);
  const name = useEffectEvent(() => {
    const paths = draft.takeFiles();
    if (paths.length > 0) onFiles(paths);
  });
  useEffect(() => name(), [files]);
  const take = useEffectEvent((dropped: File[]) => void draft.drop(dropped));
  useEffect(() => {
    const element = composer.current;
    const area = element?.closest(".card") ?? element?.closest(".chat, .home");
    if (!area) return;
    let leaving: number | undefined;
    const onDrag = (event: Event) => {
      const { dataTransfer } = event as DragEvent;
      // Sessions and cards are dragged too; those are for the board.
      if (!dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      window.clearTimeout(leaving);
      if (event.type === "dragover") {
        dataTransfer.dropEffect = "copy";
        setOver(true);
      } else if (event.type === "dragleave") {
        // Also comes between two elements inside, where the next dragover follows at once.
        leaving = window.setTimeout(() => setOver(false), 100);
      } else {
        setOver(false);
        // Now, as the user may write elsewhere by the time the files are read.
        composer.current?.querySelector("textarea")?.focus();
        take([...dataTransfer.files]);
      }
    };
    const types = ["dragover", "dragleave", "drop"];
    for (const type of types) area.addEventListener(type, onDrag);
    return () => {
      window.clearTimeout(leaving);
      for (const type of types) area.removeEventListener(type, onDrag);
    };
  }, [composer]);
  return over;
}

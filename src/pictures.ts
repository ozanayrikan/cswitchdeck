/** Pictures that go along with a message, as temporary files that it names. */

import { t } from "./i18n";
import { useSyncExternalStore, type ClipboardEvent } from "react";
import * as api from "./api";

/** What the model takes as it is. */
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** Claude Code leaves out larger ones without a word. */
const MAX_BYTES = 3_500_000;
const MAX_SIDE = 2000;

/** Paths by which `pictures.rs` names them, as mentions. */
const MENTION = /\s*@(?:"([^"\n]*[\\/]shiftdeck[\\/]picture-\d+\.\w+)"|(\S*[\\/]shiftdeck[\\/]picture-\d+\.\w+))/g;


export const mention = (path: string) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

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

type Shown = { paths: string[]; reading: number; problem: string | null };

/** The pictures of an unsent message, also while its composer is not shown. */
export class PictureDraft {
  private listeners = new Set<() => void>();
  private shown: Shown = { paths: [], reading: 0, problem: null };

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

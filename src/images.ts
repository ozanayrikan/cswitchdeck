/** Which images a conversation names, and where a larger one goes. */

import type { Item } from "./conversation";

const NAME = /[^\s`"'()<>[\]|*]+\.(?:png|jpe?g|gif|webp|avif|bmp|svg)(?!\w|\.\w)/gi;

/** Images named in a text, each once; addresses are not files. */
export const imagesIn = (text: string): string[] => [
  ...new Set((text.match(NAME) ?? []).filter((name) => !/^\w+:\/\/|^data:/.test(name))),
];

/** Whether a name, as it stands in a text, can mean the file at `path`. */
export function isNameOf(name: string, path: string): boolean {
  const short = name.replace(/^\.\//, "");
  return path === short || path.endsWith(`/${short}`) || path.endsWith(`\\${short}`);
}

/** The image that a finished step read or wrote. */
export function stepImage(item: Item): string | null {
  if (item.kind !== "tool" || item.result === null || item.failed) return null;
  const path = item.input.file_path;
  return typeof path === "string" && /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(path)
    ? path
    : null;
}

export type Size = { width: number; height: number };
export type Box = Size & { left: number; top: number };

/** Of the room, so that it still looks like something lying over the chat. */
const SHARE = 0.94;
/** Small ones grow too, but not until they are a blur. */
const MOST_ZOOM = 2;

/** In the middle of the room, as large as it can be. */
export function placeLook(natural: Size, room: Size): Box {
  const scale = Math.min(
    MOST_ZOOM,
    (room.width * SHARE) / natural.width,
    (room.height * SHARE) / natural.height,
  );
  const width = natural.width * scale;
  const height = natural.height * scale;
  return { left: (room.width - width) / 2, top: (room.height - height) / 2, width, height };
}

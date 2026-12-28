import { explain, locale, t } from "./i18n";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import * as api from "./api";
import { splitPaths } from "./filePaths";

/** Folder that relative names in a conversation start from. */
export const FolderContext = createContext<string | null>(null);

const HOVER_MS = 220;
const GAP = 8;

const found = new Map<string, Promise<string | null>>();
/** Asked once for each name; one that is missing may still be written, so it is asked again. */
export function locate(folder: string, name: string) {
  const key = `${folder}\n${name}`;
  const known = found.get(key);
  if (known) return known;
  const asked = api.locateFile(folder, name);
  found.set(key, asked);
  asked.then(
    (path) => path ?? found.delete(key),
    () => found.delete(key),
  );
  return asked;
}

type Look = api.FilePreview & { image?: string };

const TYPES: Record<string, string> = { svg: "svg+xml", jpg: "jpeg", ico: "x-icon" };
export async function look(folder: string, name: string): Promise<Look> {
  const preview = await api.previewFile(folder, name);
  if (preview.kind !== "image") return preview;
  const extension = preview.path.split(".").at(-1)?.toLowerCase() ?? "";
  const type = `image/${TYPES[extension] ?? extension}`;
  const image = URL.createObjectURL(new Blob([await api.readImage(folder, name)], { type }));
  return { ...preview, image };
}

const fileSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 ** 2
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 ** 2).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB`;

/** Shows what is in the file, beside its name. */
function QuickLook({ folder, name, anchor }: { folder: string; name: string; anchor: DOMRect }) {
  const [shown, setShown] = useState<Look | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    let image: string | undefined;
    look(folder, name).then(
      (result) => {
        image = result.image;
        if (gone) return void (image && URL.revokeObjectURL(image));
        setShown(result);
      },
      (reason) => gone || setProblem(explain(reason)),
    );
    return () => {
      gone = true;
      if (image) URL.revokeObjectURL(image);
    };
  }, [folder, name]);
  if (!shown && !problem) return null;

  // The browser panel lies above everything, so this stays left of it.
  const right =
    document.querySelector(".panel")?.getBoundingClientRect().left ?? window.innerWidth;
  const width = Math.min(520, right - 2 * GAP);
  const below = window.innerHeight - anchor.bottom;
  const above = anchor.top > below;
  return createPortal(
    <div
      className="quick-look glass"
      style={{
        width,
        left: Math.max(GAP, Math.min(anchor.left, right - width - GAP)),
        maxHeight: Math.min(420, (above ? anchor.top : below) - 2 * GAP),
        ...(above
          ? { bottom: window.innerHeight - anchor.top + GAP }
          : { top: anchor.bottom + GAP }),
      }}
    >
      {problem && <p>{problem}</p>}
      {shown && (
        <>
          <div className="quick-look-head">
            <span className="ellipsis">{shown.path.split(/[\\/]/).at(-1)}</span>
            <small>{shown.kind === "folder" ? t("Klasör") : fileSize(shown.size)}</small>
          </div>
          {shown.image && <img src={shown.image} alt="" />}
          {shown.kind === "text" && <pre>{shown.text || t("Dosya boş.")}</pre>}
          {shown.kind === "other" && <p>{t("Önizlemesi yok. Tıklayınca açılır.")}</p>}
        </>
      )}
    </div>,
    document.body,
  );
}

type Props = { name: string; children?: ReactNode; className?: string };

/** The name of a file that exists opens on click and shows its content on hover. */
export function FileName({ name, children = name, className }: Props) {
  const folder = use(FolderContext);
  const [path, setPath] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const timer = useRef(0);

  useEffect(() => {
    if (folder === null) return;
    let gone = false;
    locate(folder, name).then((path) => gone || setPath(path), console.error);
    return () => {
      gone = true;
    };
  }, [folder, name]);

  const leave = () => {
    clearTimeout(timer.current);
    setAnchor(null);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // The text moves away from under a pointer that stays.
  useEffect(() => {
    if (!anchor) return;
    const close = () => setAnchor(null);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [anchor]);

  if (path === null || folder === null) return <span className={className}>{children}</span>;
  const open = () => {
    leave();
    setProblem(null);
    api.openFile(folder, name).catch((reason) => setProblem(explain(reason)));
  };
  return (
    <span
      className={`file-name ${className ?? ""}`}
      role="link"
      tabIndex={0}
      onClick={(event) => {
        // It may lie on something that folds.
        event.preventDefault();
        event.stopPropagation();
        open();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        open();
      }}
      onPointerEnter={({ currentTarget, clientY }) => {
        clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          // A name can run over two lines; the one under the pointer counts.
          const lines = [...currentTarget.getClientRects()];
          const line = lines.find(({ top, bottom }) => clientY >= top && clientY <= bottom);
          setAnchor(line ?? currentTarget.getBoundingClientRect());
        }, HOVER_MS);
      }}
      onPointerLeave={leave}
    >
      {children}
      {problem && <small className="file-problem"> {problem}</small>}
      {anchor && <QuickLook folder={folder} name={name} anchor={anchor} />}
    </span>
  );
}

/** Running text with the names of files in it. */
export function TextWithFiles({ text }: { text: string }) {
  return splitPaths(text).map((piece, i) =>
    piece.path ? <FileName key={i} name={piece.text} /> : piece.text,
  );
}

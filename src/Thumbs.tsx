import { explain, t } from "./i18n";
import { use, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as api from "./api";
import { FolderContext, locate, look } from "./FileName";
import { placeLook, type Box } from "./images";

/** So long that a pointer left there by chance does not fill the window with a picture. */
const HOVER_MS = 1000;
/** More of them stay behind a tile that tells how many. */
const MOST = 6;

/** Where the pointer was last. What scrolls by under it while it rests is not a wish to look. */
let pointer = { x: -1, y: -1 };
const follow = ({ clientX, clientY }: PointerEvent) => {
  pointer = { x: clientX, y: clientY };
};
const hasMoved = ({ clientX, clientY }: { clientX: number; clientY: number }) =>
  clientX !== pointer.x || clientY !== pointer.y;

/** An image from its file, loaded when it comes near the screen. */
export function Thumb({ folder, name, alt }: { folder: string; name: string; alt: string }) {
  const frame = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const timer = useRef(0);

  // The same listener for all of them, which the window keeps only once.
  useEffect(() => window.addEventListener("pointermove", follow), []);
  useEffect(() => {
    if (!frame.current) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && setNear(true),
      { rootMargin: "600px" },
    );
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let left = false;
    let made: string | undefined;
    look(folder, name).then(
      ({ image }) => {
        made = image;
        if (left) return void (image && URL.revokeObjectURL(image));
        if (image) setUrl(image);
        else setProblem(t("Görsel gösterilemiyor."));
      },
      () => left || setProblem(t("Görselin dosyası artık yok.")),
    );
    return () => {
      left = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [near, folder, name]);

  const hide = () => {
    clearTimeout(timer.current);
    timer.current = 0;
    setBox(null);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!box) return;
    // A chat that is being written scrolls all the time; only what left the pointer is over.
    const scrolled = () => frame.current?.matches(":hover, :focus-visible") || hide();
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("keydown", hide, true);
    return () => {
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("keydown", hide, true);
    };
  }, [box]);

  const show = () => {
    timer.current = 0;
    const image = frame.current?.querySelector("img");
    if (!image?.naturalWidth) return;
    // The browser panel lies above everything, so this stays left of it.
    const right = document.querySelector(".panel")?.getBoundingClientRect().left;
    const room = { width: right ?? window.innerWidth, height: window.innerHeight };
    setBox(placeLook({ width: image.naturalWidth, height: image.naturalHeight }, room));
  };
  const point = (event: { clientX: number; clientY: number }) => {
    if (timer.current || box || !hasMoved(event)) return;
    timer.current = window.setTimeout(show, HOVER_MS);
  };

  if (problem) return <small className="thumb-gone">{problem}</small>;
  return (
    <button
      ref={frame}
      type="button"
      className={url ? "thumb" : "thumb waiting"}
      aria-label={t("{0}, aç", alt)}
      onClick={() => {
        hide();
        api.openFile(folder, name).catch((reason) => setProblem(explain(reason)));
      }}
      onPointerEnter={point}
      onPointerMove={point}
      onPointerLeave={hide}
      onFocus={({ currentTarget }) => currentTarget.matches(":focus-visible") && show()}
      onBlur={hide}
    >
      {url && <img src={url} alt={alt} draggable={false} />}
      {url &&
        box &&
        createPortal(<img className="image-look" src={url} alt="" style={box} />, document.body)}
    </button>
  );
}

/** The images that a conversation names, as far as they exist. */
export function Gallery({ names }: { names: string[] }) {
  const folder = use(FolderContext);
  const [found, setFound] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const wanted = names.join("\n");
  useEffect(() => {
    if (folder === null || !wanted) return;
    let gone = false;
    const asked = wanted.split("\n").map(async (name) => ((await locate(folder, name)) ? [name] : []));
    Promise.all(asked).then((lists) => gone || setFound(lists.flat()), console.error);
    return () => {
      gone = true;
    };
  }, [folder, wanted]);
  if (folder === null || found.length === 0) return null;
  const shown = all || found.length <= MOST ? found : found.slice(0, MOST - 1);
  return (
    <div className={found.length === 1 ? "gallery single" : "gallery"}>
      {shown.map((name) => (
        <Thumb key={name} folder={folder} name={name} alt={name.split(/[\\/]/).at(-1) ?? name} />
      ))}
      {shown.length < found.length && (
        <button type="button" className="thumb rest" onClick={() => setAll(true)}>
          +{found.length - shown.length}
        </button>
      )}
    </div>
  );
}

import { explain, t } from "./i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as api from "./api";
import { applyEvent, emptyConversation, type Item } from "./conversation";
import { Messages } from "./Messages";
import {
  baseName,
  fold,
  timeAgo,
  underProjects,
  type Looks,
  type Moved,
  type Project,
  type SearchHit,
} from "./model";
import { ProjectIcon } from "./ProjectIcon";

const DELAY_MS = 150;
const MIN_LENGTH = 2;
const MAX_HITS = 200;
/** Messages shown on each side of the match before asking for more. */
const AROUND = 40;
const HIGHLIGHT = "search-match";

/** Marks every occurrence in `root` without touching what React rendered. */
function highlight(root: Element, query: string): Range[] {
  const needle = fold(query.trim());
  const ranges: Range[] = [];
  const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (needle && nodes.nextNode()) {
    const node = nodes.currentNode;
    const text = fold(node.textContent ?? "");
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
      const range = new Range();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  if ("highlights" in CSS) CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
  return ranges;
}

type ConversationProps = { hit: SearchHit; query: string };

/** The whole conversation around a match. */
function Conversation({ hit, query }: ConversationProps) {
  const [loaded, setLoaded] = useState<{ id: string; items: Item[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setProblem(null);
    api
      .readConversation(hit.id, 0)
      .then(({ events }) => {
        if (!current) return;
        setLoaded({ id: hit.id, items: events.reduce(applyEvent, emptyConversation).items });
      })
      .catch((reason: unknown) => current && setProblem(explain(reason)));
    return () => {
      current = false;
    };
  }, [hit.id]);

  if (problem) return <p className="note error">{problem}</p>;
  if (loaded?.id !== hit.id) return <p className="note info">{t("Sohbet yükleniyor…")}</p>;
  return <Around key={`${hit.id}-${hit.uuid}`} hit={hit} query={query} items={loaded.items} />;
}

/** The messages near the match, scrolled to it; more on request. */
function Around({ hit, query, items }: ConversationProps & { items: Item[] }) {
  const [more, setMore] = useState({ before: AROUND, after: AROUND });
  const scroller = useRef<HTMLDivElement>(null);
  const heightBefore = useRef<number | null>(null);
  const shownHit = useRef<SearchHit | null>(null);

  const found = useMemo(() => items.findIndex((item) => item.uuid === hit.uuid), [items, hit]);
  const position = Math.max(0, found);
  const from = Math.max(0, position - more.before);
  const to = Math.min(items.length, position + more.after);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const ranges = highlight(element, query);
    if (shownHit.current !== hit) {
      shownHit.current = hit;
      const marked = element.querySelector("[data-marked]");
      // The words themselves: a long message may not fit on the screen.
      const target = ranges.find((range) => marked?.contains(range.startContainer)) ?? marked;
      if (target) {
        const { top } = target.getBoundingClientRect();
        const middle = element.getBoundingClientRect().top + element.clientHeight / 2;
        element.scrollTop += top - middle;
      }
    } else if (heightBefore.current !== null) {
      // Keeps the view in place when earlier messages are added above it.
      element.scrollTop += element.scrollHeight - heightBefore.current;
    }
    heightBefore.current = null;
  }, [items, from, to, query, hit]);

  return (
    <div className="messages" ref={scroller} tabIndex={0} aria-label={t("Sohbet")}>
      <div className="messages-column">
        {found < 0 && (
          <p className="note info">{t("Eşleşen mesaj burada gösterilemiyor. Sohbetin başı açıldı.")}</p>
        )}
        {from > 0 && (
          <button
            className="link"
            onClick={() => {
              heightBefore.current = scroller.current?.scrollHeight ?? null;
              setMore({ ...more, before: more.before + AROUND * 2 });
            }}
          >
            {t("Önceki mesajlar")}
          </button>
        )}
        <Messages items={items} from={from} to={to} marked={hit.uuid ?? undefined} />
        {to < items.length && (
          <button
            className="link"
            onClick={() => setMore({ ...more, after: more.after + AROUND * 2 })}
          >
            {t("Sonraki mesajlar")}
          </button>
        )}
      </div>
    </div>
  );
}

type Props = {
  projects: Project[];
  looks: Looks;
  moved: Moved;
  now: number;
  onClose: () => void;
  onOpen: (hit: SearchHit) => void;
};

type Result = { hits: SearchHit[]; error: string | null };

export function SearchDialog({ projects, looks, moved, now, onClose, onOpen }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const folder = looks[project]?.folder;
  const movedIn = useMemo(
    () => Object.keys(moved).filter((id) => moved[id] === project),
    [moved, project],
  );
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    const element = dialog.current;
    // Modal, so focus returns to where it was when it closes.
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (query.trim().length < MIN_LENGTH) {
      setResult(null);
      setBusy(false);
      return;
    }
    let current = true;
    setBusy(true);
    const show = (next: Result) => {
      if (!current) return;
      setResult(next);
      setSelected(0);
      setBusy(false);
    };
    const timer = setTimeout(() => {
      api
        .searchMessages(query, project ? [project, ...(folder ? [folder] : [])] : [], movedIn)
        .then((hits) => show({ hits, error: null }))
        .catch((reason: unknown) => show({ hits: [], error: explain(reason) }));
    }, DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, project, folder, movedIn]);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const hits = useMemo(() => {
    const placed = underProjects(result?.hits ?? [], looks, moved);
    return project ? placed.filter((hit) => hit.project === project) : placed;
  }, [result, looks, moved, project]);
  const hit = hits[selected];

  const status = () => {
    if (result?.error) return result.error;
    if (busy) return t("Aranıyor…");
    if (!result) return t("Tüm projelerdeki mesajlarda arar. En az 2 harf yaz.");
    if (hits.length === 0) return t("Eşleşen mesaj yok.");
    return hits.length === MAX_HITS ? t("En yeni {0} eşleşme", MAX_HITS) : t("{0} eşleşme", hits.length);
  };

  return (
    <dialog
      className="search glass"
      ref={dialog}
      aria-label={t("Sohbetlerde ara")}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === dialog.current) onClose();
      }}
      onKeyDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const next = selected + (event.key === "ArrowDown" ? 1 : -1);
          setSelected(Math.min(Math.max(next, 0), Math.max(hits.length - 1, 0)));
        } else if (event.key === "Enter" && hit) {
          event.preventDefault();
          onOpen(hit);
        }
      }}
    >
      <div className="search-box">
        <div className="search-head">
          <input
            autoFocus
            type="search"
            placeholder={t("Sohbetlerin içinde ara")}
            aria-label={t("Aranacak metin")}
            value={query}
            onChange={({ target }) => setQuery(target.value)}
          />
          <select
            aria-label={t("Kapsam")}
            value={project}
            onChange={({ target }) => setProject(target.value)}
          >
            <option value="">{t("Tüm projeler")}</option>
            {projects.map(({ path, name }) => (
              <option key={path} value={path}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <p className="search-status" role="status">
          {status()}
        </p>
        {hits.length > 0 && (
          <div className="search-hits" ref={list} role="listbox" aria-label={t("Eşleşmeler")}>
            {hits.map((item, index) => (
              <div
                className="hit"
                key={`${item.id}-${item.uuid ?? index}`}
                role="option"
                aria-selected={index === selected}
                onClick={() => setSelected(index)}
                onDoubleClick={() => onOpen(item)}
              >
                <span className="ellipsis">
                  {item.before.slice(-30)}
                  <mark>{item.matched}</mark>
                  {item.after.slice(0, 160)}
                </span>
                <span className="hit-place ellipsis">{projects.find(({ path }) => path === item.project)?.name ??
                    baseName(item.project)}</span>
                <time>{timeAgo(Date.parse(item.timestamp), now)}</time>
              </div>
            ))}
          </div>
        )}
        {hit && (
          <div className="search-preview">
            <div className="preview-head">
              <ProjectIcon path={hit.project} />
              <strong className="ellipsis">{hit.title ?? hit.id.slice(0, 8)}</strong>
              <button className="primary" onClick={() => onOpen(hit)}>
                {t("Sohbeti aç")}
              </button>
            </div>
            <Conversation hit={hit} query={query} />
          </div>
        )}
      </div>
    </dialog>
  );
}

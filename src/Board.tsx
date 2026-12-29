import { t } from "./i18n";
import { useRef, useState, type ComponentProps, type DragEvent, type PointerEvent } from "react";
import { readDrag, startDrag, type Dragged } from "./drag";
import { borderOffset, moveBorder, type Layout } from "./layout";
import { ProjectIcon } from "./ProjectIcon";
import { useChat } from "./chat";
import { ChatView } from "./ChatView";
import { chatStatus, modeLabel, type Tab } from "./tab";

const GAP = 10;
const KEY_STEP = 0.02;

type BorderProps = {
  axis: "columns" | "rows";
  index: number;
  layout: Layout;
  onResize: (layout: Layout) => void;
};

function Border({ axis, index, layout, onResize }: BorderProps) {
  const drag = useRef<{ start: number; tracks: number[]; length: number } | null>(null);
  const tracks = layout[axis];
  const horizontal = axis === "columns";
  const position = (event: PointerEvent) => (horizontal ? event.clientX : event.clientY);
  const resize = (from: number[], delta: number) =>
    onResize({ ...layout, [axis]: moveBorder(from, index, delta) });

  return (
    <div
      className={`border ${axis}`}
      role="separator"
      tabIndex={0}
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-label={horizontal ? t("Sütun genişliği") : t("Satır yüksekliği")}
      aria-valuenow={Math.round((tracks[index] ?? 0) * 100)}
      style={{ [horizontal ? "left" : "top"]: borderOffset(tracks, index, GAP) }}
      onPointerDown={(event) => {
        const board = event.currentTarget.parentElement?.getBoundingClientRect();
        if (!board) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const length = (horizontal ? board.width : board.height) - (tracks.length - 1) * GAP;
        drag.current = { start: position(event), tracks, length };
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        const { start, tracks: from, length } = drag.current;
        resize(from, (position(event) - start) / length);
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={(event) => {
        const [less, more] = horizontal ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
        if (event.key !== less && event.key !== more) return;
        event.preventDefault();
        resize(tracks, event.key === more ? KEY_STEP : -KEY_STEP);
      }}
    />
  );
}

type CardHeadProps = { tab: Tab; onEnlarge: () => void; onClose: () => void };

function CardHead({ tab, onEnlarge, onClose }: CardHeadProps) {
  const status = chatStatus(useChat(tab.chat));
  return (
    <div
      className="card-head"
      draggable
      onDragStart={(event) => startDrag(event, { kind: "card", id: tab.key })}
      onDoubleClick={onEnlarge}
    >
      <ProjectIcon path={tab.projectPath} />
      <div className="card-text">
        <strong className="ellipsis" title={tab.title}>
          {tab.title}
        </strong>
        <div className="card-meta">
          <span className={`dot ${status.kind}`} title={status.text} />
          <span>{status.text}</span>
          <span className="chip ellipsis">{tab.project}</span>
          <span className="chip">{modeLabel(tab.mode)}</span>
        </div>
      </div>
      <button title={t("Büyüt")} aria-label={t("{0}: büyüt", tab.title)} onClick={onEnlarge}>
        ⤢
      </button>
      <button title={t("Kapat")} aria-label={t("{0}: kapat", tab.title)} onClick={onClose}>
        ×
      </button>
    </div>
  );
}

/** Its border tells from afar that the user is waited for. */
function Card({ tab, className, ...rest }: { tab: Tab } & ComponentProps<"article">) {
  const chat = useChat(tab.chat);
  const waits = (chat.awaitsReply && !chat.busy) || chatStatus(chat).kind === "attention";
  return (
    <article
      className={waits ? `${className} waits` : className}
      onPointerDownCapture={() => tab.chat.attend()}
      onKeyDownCapture={() => tab.chat.attend()}
      {...rest}
    />
  );
}

type Props = {
  tabs: Tab[];
  activeKey: string | null;
  layout: Layout;
  onLayout: (layout: Layout) => void;
  onActivate: (key: string) => void;
  onEnlarge: (key: string) => void;
  onClose: (tab: Tab) => void;
  onNew: () => void;
  onDropSession: (id: string) => void;
  onSwap: (from: number, to: number) => void;
};

export function Board(props: Props) {
  const { tabs, layout } = props;
  const [target, setTarget] = useState<number | null>(null);
  const slots = layout.columns.length * layout.rows.length;

  const drop = (dragged: Dragged, slot: number) => {
    if (dragged.kind === "session") return props.onDropSession(dragged.id);
    if (dragged.kind !== "card") return;
    const from = tabs.findIndex((tab) => tab.key === dragged.id);
    props.onSwap(from, slot);
  };
  const dropTarget = (slot: number) => ({
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setTarget(slot);
    },
    onDragLeave: () => setTarget(null),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setTarget(null);
      const dragged = readDrag(event);
      if (dragged) drop(dragged, slot);
    },
  });
  const template = (tracks: number[]) => tracks.map((size) => `minmax(0, ${size}fr)`).join(" ");

  return (
    <div className="board">
      <div
        className="board-grid"
        style={{
          gap: GAP,
          gridTemplateColumns: template(layout.columns),
          gridTemplateRows: template(layout.rows),
        }}
      >
        {tabs.map((tab, slot) => {
          const classes = ["card"];
          if (tab.key === props.activeKey) classes.push("active");
          if (slot === target) classes.push("target");
          return (
            <Card
              tab={tab}
              className={classes.join(" ")}
              key={tab.key}
              onMouseDown={() => props.onActivate(tab.key)}
              onDropCapture={({ dataTransfer }) => dataTransfer.types.includes("Files") && props.onActivate(tab.key)}
              {...dropTarget(slot)}
            >
              <CardHead
                tab={tab}
                onEnlarge={() => props.onEnlarge(tab.key)}
                onClose={() => props.onClose(tab)}
              />
              <ChatView
                chat={tab.chat}
                focused={tab.key === props.activeKey}
                slot={slot}
                arrangement={`${layout.columns.length}x${layout.rows.length}`}
              />
            </Card>
          );
        })}
        {Array.from({ length: slots - tabs.length }, (_, i) => tabs.length + i).map((slot) => (
          <div
            className={slot === target ? "slot target" : "slot"}
            key={`slot-${slot}`}
            {...dropTarget(slot)}
          >
            <span className="slot-number">{slot + 1}</span>
            <p>{t("Soldan bir oturumu buraya sürükle")}</p>
            <button onClick={props.onNew}>{t("+ Yeni ajan")}</button>
          </div>
        ))}
      </div>
      {(["columns", "rows"] as const).flatMap((axis) =>
        layout[axis]
          .slice(1)
          .map((_, index) => (
            <Border
              key={`${axis}-${index}`}
              axis={axis}
              index={index}
              layout={layout}
              onResize={props.onLayout}
            />
          )),
      )}
    </div>
  );
}

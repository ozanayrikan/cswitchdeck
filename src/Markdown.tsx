import { t } from "./i18n";
import { memo, use, useId, useMemo, useState, type ReactNode } from "react";
import * as api from "./api";
import { FileName, TextWithFiles } from "./FileName";
import { PlaceContext, RunButton, RunOutputs } from "./RunOutput";
import { mayBePath, shellBlock, shellCommand } from "./filePaths";
import { ChartFigure } from "./Chart";
import { chartOfTable } from "./chartData";
import { SortableTable } from "./SortableTable";
import { parseBlocks, parseInline, type Block } from "./markdownParser";

function InlineCode({ text }: { text: string }) {
  const command = shellCommand(text);
  return (
    <>
      <code>{mayBePath(text) ? <FileName name={text} /> : text}</code>
      {command && <RunButton command={command} />}
    </>
  );
}

function Spans({ text }: { text: string }) {
  return parseInline(text).map((part, i) => {
    switch (part.kind) {
      case "code":
        return <InlineCode key={i} text={part.text} />;
      case "strong":
        return (
          <strong key={i}>
            <Spans text={part.text} />
          </strong>
        );
      case "em":
        return <em key={i}>{part.text}</em>;
      case "link":
        return /^https?:/.test(part.url) ? (
          <a
            key={i}
            href={part.url}
            title={part.url}
            onClick={(event) => {
              // Following it here would replace the app.
              event.preventDefault();
              api.openLink(part.url).catch(console.error);
            }}
          >
            {part.text}
          </a>
        ) : (
          <code key={i} title={part.url}>
            <FileName name={decodeUrl(part.url)}>{part.text}</FileName>
          </code>
        );
      default:
        return <TextWithFiles key={i} text={part.text} />;
    }
  });
}

/** `src/a%20b.ts#L10` as the name of the file. */
function decodeUrl(url: string) {
  const name = url.replace(/^file:\/\//, "").replace(/#.*$/, "");
  try {
    return decodeURIComponent(name);
  } catch {
    // A percent sign that is part of the name.
    return name;
  }
}

function CodeBlock({ language, text }: { language: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const command = shellBlock(language, text);
  return (
    <div className="code">
      <div className="code-head">
        <span>{language}</span>
        <span className="grow" />
        {command && <RunButton command={command} />}
        <button onClick={() => void copy()}>{copied ? t("Kopyalandı") : t("Kopyala")}</button>
      </div>
      <pre>{text}</pre>
      <RunOutputs />
    </div>
  );
}

/** What is read of a cell, without its marks. */
const plainText = (cell: string): string =>
  parseInline(cell).map(({ kind, text }) => (kind === "strong" ? plainText(text) : text)).join("");

/** A table of amounts is drawn as well; one that still grows stays a table. */
function TableBlock({ head, rows, growing }: { head: string[]; rows: string[][]; growing: boolean }) {
  const chart = useMemo(
    () => (growing ? null : chartOfTable(head.map(plainText), rows.map((row) => row.map(plainText)))),
    [head, rows, growing],
  );
  const table = <SortableTable head={head} rows={rows} cell={(text) => <Spans text={text} />} />;
  return chart ? <ChartFigure data={chart.data} table={table} tableFirst={!chart.plain} /> : table;
}

function BlockView({ block, growing }: { block: Block; growing: boolean }) {
  switch (block.kind) {
    case "heading": {
      const Heading = block.level <= 1 ? "h3" : block.level === 2 ? "h4" : "h5";
      return (
        <>
          <Heading>
            <Spans text={block.text} />
          </Heading>
          <RunOutputs named />
        </>
      );
    }
    case "code":
      return <CodeBlock language={block.language} text={block.text} />;
    case "list":
      return (
        <div className="list" role="list">
          {block.items.map((item, i) => (
            <Place key={i} name={i}>
              <div role="listitem" data-depth={item.depth} style={{ marginLeft: item.depth * 20 }}>
                <span className="marker">{item.marker}</span>
                <div>
                  <Spans text={item.text} />
                  <RunOutputs named />
                </div>
              </div>
            </Place>
          ))}
        </div>
      );
    case "table":
      return (
        <>
          <TableBlock head={block.head} rows={block.rows} growing={growing} />
          <RunOutputs named />
        </>
      );
    case "quote":
      return (
        <blockquote>
          <Spans text={block.text} />
          <RunOutputs named />
        </blockquote>
      );
    case "rule":
      return <hr />;
    case "paragraph": {
      // Only when what is shown is all there is, unlike with the address of a link.
      const plain = parseInline(block.text).every(({ kind }) => kind === "text");
      const command = plain ? shellCommand(block.text) : null;
      return (
        <>
          <p>
            <Spans text={block.text} />
            {command && <RunButton command={command} />}
          </p>
          <RunOutputs named />
        </>
      );
    }
  }
}

/** A part of the place around it. */
function Place({ name, children }: { name: number; children: ReactNode }) {
  const around = use(PlaceContext);
  return <PlaceContext value={`${around}/${name}`}>{children}</PlaceContext>;
}

/** The place around it has a lasting name in a chat, so that a command keeps its output. */
export const Markdown = memo(function Markdown({ text, growing = false }: { text: string; growing?: boolean }) {
  const own = useId();
  const place = use(PlaceContext) || own;
  return (
    <div className="markdown">
      {parseBlocks(text).map((block, i, all) => (
        <PlaceContext key={i} value={`${place}/${i}`}>
          <BlockView block={block} growing={growing && i === all.length - 1} />
        </PlaceContext>
      ))}
    </div>
  );
});

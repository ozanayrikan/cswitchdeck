import { t } from "./i18n";
import { createContext, memo, use, useState } from "react";
import * as api from "./api";
import { FileName, TextWithFiles } from "./FileName";
import { mayBePath, shellBlock, shellCommand } from "./filePaths";
import { SortableTable } from "./SortableTable";
import { parseBlocks, parseInline, type Block } from "./markdownParser";

/** Runs a command in the terminal panel; null where there is none. */
export const ShellContext = createContext<((command: string) => void) | null>(null);

function RunButton({ command }: { command: string }) {
  const run = use(ShellContext);
  return (
    run && (
      <button className="run" title={t("Terminalde çalıştır: {0}", command)} onClick={() => run(command)}>
        {t("Çalıştır")}
      </button>
    )
  );
}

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
    </div>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case "heading": {
      const Heading = block.level <= 1 ? "h3" : block.level === 2 ? "h4" : "h5";
      return (
        <Heading>
          <Spans text={block.text} />
        </Heading>
      );
    }
    case "code":
      return <CodeBlock language={block.language} text={block.text} />;
    case "list":
      return (
        <div className="list" role="list">
          {block.items.map((item, i) => (
            <div key={i} role="listitem" data-depth={item.depth} style={{ marginLeft: item.depth * 20 }}>
              <span className="marker">{item.marker}</span>
              <span>
                <Spans text={item.text} />
              </span>
            </div>
          ))}
        </div>
      );
    case "table":
      return (
        <SortableTable
          head={block.head}
          rows={block.rows}
          cell={(text) => <Spans text={text} />}
        />
      );
    case "quote":
      return (
        <blockquote>
          <Spans text={block.text} />
        </blockquote>
      );
    case "rule":
      return <hr />;
    case "paragraph": {
      // Only when what is shown is all there is, unlike with the address of a link.
      const plain = parseInline(block.text).every(({ kind }) => kind === "text");
      const command = plain ? shellCommand(block.text) : null;
      return (
        <p>
          <Spans text={block.text} />
          {command && <RunButton command={command} />}
        </p>
      );
    }
  }
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      {parseBlocks(text).map((block, i) => (
        <BlockView key={i} block={block} />
      ))}
    </div>
  );
});

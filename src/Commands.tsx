import { t } from "./i18n";
import { useState, type KeyboardEvent } from "react";
import { findCommand, matchCommands, names, type SlashCommand } from "./conversation";

/** Completes slash commands in a text field; keys go through `onKeyDown` first. */
export function useCommands(
  text: string,
  commands: SlashCommand[],
  onComplete: (text: string) => void,
) {
  /** Moved with the arrows; only counts for the text it was moved for. */
  const [picked, setPicked] = useState({ text: "", index: 0 });
  /** Text for which the list was dismissed. */
  const [dismissed, setDismissed] = useState<string | null>(null);
  const matches = dismissed === text ? [] : matchCommands(text, commands);
  const index = Math.min(picked.text === text ? picked.index : 0, matches.length - 1);
  const command = matches[index];
  const complete = ({ name, kind }: SlashCommand) => {
    const before = text.slice(0, text.lastIndexOf("/"));
    const said =
      kind === "agent" ? t("{0} alt ajanıyla", name) : kind === "tool" ? t("{0} aracıyla", name) : `/${name}`;
    onComplete(`${before}${said} `);
  };

  /** Whether the key was for the list. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (!command) return false;
    const whole = !command.kind && names(command).some((name) => text.endsWith(`/${name}`));
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      setPicked({ text, index: (index + step + matches.length) % matches.length });
    } else if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !whole)) {
      complete(command);
    } else if (event.key === "Escape") {
      setDismissed(text);
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  };

  const list = matches.length > 0 && (
    <div className="commands glass" role="listbox" aria-label={t("Komutlar")}>
      {matches.map((match, i) => (
        <div
          key={`${match.kind ?? ""}${match.name}`}
          ref={i === index ? (row) => row?.scrollIntoView({ block: "nearest" }) : undefined}
          role="option"
          aria-selected={i === index}
          onMouseDown={(event) => {
            event.preventDefault();
            complete(match);
          }}
        >
          <strong className="ellipsis">{match.kind ? match.name : `/${match.name}`}</strong>
          <span className="ellipsis">{match.description}</span>
          <small>
            {match.kind === "agent"
              ? t("Alt ajan")
              : match.kind === "tool"
                ? t("Araç")
                : match.skill
                  ? t("Beceri")
                  : t("Komut")}
          </small>
        </div>
      ))}
    </div>
  );
  const typed = findCommand(text, commands);
  const badge = typed && (
    <div className="command-badge">
      <strong>/{typed.name}</strong>
      <span className="ellipsis" title={typed.description}>
        {typed.hint || typed.description}
      </span>
    </div>
  );
  return { list, badge, onKeyDown };
}

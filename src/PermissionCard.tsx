import { t } from "./i18n";
import { useEffect, useState } from "react";
import { describeSuggestion, type Json, type Permission } from "./conversation";
import { ToolInput, toolName } from "./Messages";

type Question = {
  question: string;
  header?: string;
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
};

type Props = { permission: Permission; onAnswer: (response: Json) => void };

const deny = (message: string) => ({ behavior: "deny", message });

type Draft = { chosen: Record<string, string[]>; typed: Record<string, string> };
/** Not given yet, for when the card is drawn anew, such as after a change of the language. */
const drafts = new WeakMap<Permission, Draft>();

function Questions({ permission, onAnswer }: Props) {
  const questions = permission.input.questions as Question[];
  const [chosen, setChosen] = useState(() => drafts.get(permission)?.chosen ?? {});
  const [typed, setTyped] = useState(() => drafts.get(permission)?.typed ?? {});
  useEffect(() => void drafts.set(permission, { chosen, typed }), [permission, chosen, typed]);
  const answers = Object.fromEntries(
    questions.map(({ question }) => [
      question,
      [...(chosen[question] ?? []), (typed[question] ?? "").trim()].filter(Boolean).join(", "),
    ]),
  );
  const reply = (given: Record<string, string>) =>
    onAnswer({ behavior: "allow", updatedInput: { ...permission.input, answers: given } });
  // With a single choice to make, choosing is the answer.
  const only = questions.length === 1 && !questions[0]?.multiSelect ? questions[0] : null;
  return (
    <form
      className="permission questions"
      onSubmit={(event) => {
        event.preventDefault();
        reply(answers);
      }}
    >
      {questions.map(({ question, header, options, multiSelect }) => (
        <fieldset key={question}>
          <legend>
            {header && <small>{header}</small>}
            {question}
          </legend>
          {options.map(({ label, description }, i) =>
            only ? (
              <button key={label} type="button" className="option" onClick={() => reply({ [question]: label })}>
                <kbd>{i + 1}</kbd>
                <span>
                  {label}
                  {description && <small>{description}</small>}
                </span>
              </button>
            ) : (
            <label key={label} className="option">
              <input
                type={multiSelect ? "checkbox" : "radio"}
                name={question}
                checked={chosen[question]?.includes(label) ?? false}
                onChange={({ target }) =>
                  setChosen((all) => {
                    const others = multiSelect
                      ? (all[question] ?? []).filter((other) => other !== label)
                      : [];
                    return { ...all, [question]: target.checked ? [...others, label] : others };
                  })
                }
              />
              <span>
                {label}
                {description && <small>{description}</small>}
              </span>
            </label>
            ),
          )}
          <input
            placeholder={t("Başka bir yanıt yaz")}
            aria-label={t("{0}: başka yanıt", question)}
            value={typed[question] ?? ""}
            onChange={({ target }) => setTyped((all) => ({ ...all, [question]: target.value }))}
          />
        </fieldset>
      ))}
      <div className="permission-actions">
        <button className="primary" disabled={Object.values(answers).some((answer) => !answer)}>
          {t("Yanıtla")}
        </button>
        <button type="button" onClick={() => onAnswer(deny(t("Kullanıcı yanıtlamak istemedi.")))}>
          {t("Geç")}
        </button>
      </div>
    </form>
  );
}

export function PermissionCard({ permission, onAnswer }: Props) {
  if (permission.tool === "AskUserQuestion" && Array.isArray(permission.input.questions)) {
    return <Questions permission={permission} onAnswer={onAnswer} />;
  }
  const allow = { behavior: "allow", updatedInput: permission.input };
  return (
    <div className="permission" role="group" aria-label={t("İzin isteği")}>
      <strong>
        {permission.tool === "ExitPlanMode"
          ? t("Plan hazır. Uygulansın mı?")
          : t("İzin gerekiyor: {0}", toolName(permission.tool))}
      </strong>
      {permission.reason && <small>{permission.reason}</small>}
      <div className="permission-body">
        <ToolInput name={permission.tool} input={permission.input} />
      </div>
      {permission.suggestions.length > 0 && (
        <small>
          {t("Benzerlerini sormazsa: {0}", permission.suggestions.map(describeSuggestion).join("; "))}
        </small>
      )}
      <div className="permission-actions">
        <button className="primary" onClick={() => onAnswer(allow)}>
          {t("İzin ver")}
        </button>
        {permission.suggestions.length > 0 && (
          <button
            onClick={() => onAnswer({ ...allow, updatedPermissions: permission.suggestions })}
          >
            {t("İzin ver, benzerlerini sorma")}
          </button>
        )}
        <button onClick={() => onAnswer(deny(t("Kullanıcı izin vermedi.")))}>{t("Reddet")}</button>
      </div>
    </div>
  );
}

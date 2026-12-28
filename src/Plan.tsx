import { t } from "./i18n";
import { useState } from "react";
import { readPlan } from "./details";
import type { Item } from "./conversation";
import { ChevronIcon } from "./icons";

const MARKS = { pending: "dot pending", in_progress: "dot working", completed: "dot" };

/** The agent's list of tasks, above the composer while there is something left on it. */
export function Plan({ items, busy }: { items: Item[]; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const plan = readPlan(items);
  const done = plan.filter(({ state }) => state === "completed").length;
  if (plan.length === 0 || (done === plan.length && !busy)) return null;
  const now =
    plan.find(({ state }) => state === "in_progress") ??
    plan.find(({ state }) => state === "pending");
  return (
    <div className="plan">
      <button type="button" className="plan-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="plan-count">
          {done}/{plan.length}
        </span>
        <span className="ellipsis">{now ? now.active : t("Hepsi bitti")}</span>
        <span className={open ? "chevron open" : "chevron"} aria-hidden>
          <ChevronIcon />
        </span>
      </button>
      {open && (
        <ol>
          {plan.map(({ id, title, state }) => (
            <li key={id} aria-current={state === "in_progress" ? "step" : undefined}>
              <span className={MARKS[state]} />
              <span className="ellipsis">{title}</span>
              {state === "completed" && <small>{t("bitti")}</small>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

import { createContext, use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { placeOf, staysAtEnd } from "./following";
import { t } from "./i18n";
import { elapsed, shortTime } from "./model";
import { type Run, type Runs } from "./runs";
import { useStore } from "./store";
import { Sign } from "./Sign";

/** The commands of the chat; null where none can be started. */
export const RunsContext = createContext<Runs | null>(null);
/** Names the part of a message below which its commands show what they write. */
export const PlaceContext = createContext("");
/** Called with an output that grew, to keep it in view; `isNew` right after its start. */
export const GrownContext = createContext<(output: HTMLElement, isNew: boolean) => void>(() => {});
const NEW_MS = 500;

export function RunButton({ command }: { command: string }) {
  const runs = use(RunsContext);
  return runs && <KnownRunButton runs={runs} command={command} />;
}

/** One button that stays in its place, so that a second click undoes or repeats the first. */
function KnownRunButton({ runs, command }: { runs: Runs; command: string }) {
  const place = use(PlaceContext);
  useStore(runs);
  const run = runs.find(place, command);
  const view = run?.get();
  if (run && view?.state === "running") {
    return (
      <button
        className="run"
        title={t("{0}: durdur", command)}
        onClick={() => void run.stop().catch(console.error)}
      >
        {view.stopping ? t("Zorla durdur") : t("Durdur")}
      </button>
    );
  }
  return (
    <button
      className="run"
      title={t("Burada çalıştır: {0}", command)}
      onClick={() => runs.start(place, command)}
    >
      {run ? t("Yeniden çalıştır") : t("Çalıştır")}
    </button>
  );
}

/** What the commands of this place write. `named` where the command is not right above. */
export function RunOutputs({ named = false }: { named?: boolean }) {
  const runs = use(RunsContext);
  return runs && <KnownRunOutputs runs={runs} named={named} />;
}

function KnownRunOutputs({ runs, named }: { runs: Runs; named: boolean }) {
  const place = use(PlaceContext);
  return useStore(runs)
    .runs.filter((run) => run.place === place)
    .map((run) => <RunOutput key={run.key} runs={runs} run={run} named={named} />);
}

/** Time since the start, once a second. */
function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <time>{elapsed(since, now)}</time>;
}

function RunOutput({ runs, run, named }: { runs: Runs; run: Run; named: boolean }) {
  const { state, code, stopping, endedAt, waits, text, cut, whole } = useStore(run);
  const box = useRef<HTMLDivElement>(null);
  const output = useRef<HTMLPreElement>(null);
  const follows = useRef(true);
  const seen = useRef({ top: 0, rest: 0, height: 0 });
  const grown = use(GrownContext);

  const look = (element: HTMLElement) => {
    const now = placeOf(element);
    follows.current = staysAtEnd(follows.current, seen.current, now, true);
    seen.current = now;
  };
  useLayoutEffect(() => {
    const element = output.current;
    if (element) {
      look(element);
      if (follows.current) element.scrollTop = element.scrollHeight;
      seen.current = placeOf(element);
    }
    if (box.current) grown(box.current, Date.now() - run.startedAt < NEW_MS);
  }, [run, text, state, waits, whole, grown]);

  const ended = state !== "running";
  return (
    <div className="run-out" ref={box}>
      <div className="run-head">
        <Sign outcome={state} />
        {named && <code className="ellipsis">{run.command}</code>}
        <span role="status">
          {state === "failed" && code !== null ? (
            <span className="bad">{t("çıkış {0}", code)}</span>
          ) : state === "stopped" ? (
            t("Durduruldu")
          ) : stopping ? (
            t("Durduruluyor")
          ) : waits ? (
            t("Girdi bekliyor olabilir")
          ) : (
            state === "done" && <span className="unseen">{t("Tamamlandı")}</span>
          )}
        </span>
        {endedAt === null ? (
          <Clock since={run.startedAt} />
        ) : (
          <time>{shortTime(endedAt - run.startedAt)}</time>
        )}
        <span className="grow" />
        <button onClick={() => runs.open(run)}>{t("Terminalde aç")}</button>
        {ended && <button onClick={() => runs.remove(run)}>{t("Kapat")}</button>}
      </div>
      {whole ? (
        <p>{t("Bu program tam ekran çalışıyor. Kullanmak için terminalde aç.")}</p>
      ) : text ? (
        <pre
          ref={output}
          tabIndex={0}
          role="region"
          aria-label={t("Çıktı: {0}", run.command)}
          onScroll={({ currentTarget }) => look(currentTarget)}
        >
          {cut && `${t("[Öncesi terminalde.]")}\n`}
          {text}
        </pre>
      ) : (
        ended && <p>{t("Çıktı yok.")}</p>
      )}
    </div>
  );
}

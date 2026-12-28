import { percent, t } from "./i18n";
import type { TurnSummary } from "./conversation";
import type { Change } from "./details";
import { FileName } from "./FileName";
import { clock, compactNumber, dollars, modelName, shortTime } from "./model";

export function Lines({ changes }: { changes: Change[] }) {
  const added = changes.reduce((sum, change) => sum + change.added, 0);
  const removed = changes.reduce((sum, change) => sum + change.removed, 0);
  if (added + removed === 0) return null;
  return (
    <span className="line-counts">
      <ins>+{added}</ins> <del>−{removed}</del>
    </span>
  );
}

export function FileList({ files }: { files: Change[] }) {
  return (
    <ul className="file-list">
      {files.map((change) => (
        <li key={change.path}>
          <FileName name={change.path} className="ellipsis">
            {change.path.split(/[\\/]/).at(-1)}
          </FileName>
          <Lines changes={[change]} />
        </li>
      ))}
    </ul>
  );
}

/** Pairs of a name and a value; those without a value are left out. */
export function FactList({ facts }: { facts: [string, string | number | null | false][] }) {
  return (
    <dl className="facts">
      {facts.flatMap(([name, value]) =>
        value === null || value === false || value === ""
          ? []
          : [
              <div key={name}>
                <dt>{name}</dt>
                <dd title={String(value)}>{value}</dd>
              </div>,
            ],
      )}
    </dl>
  );
}

/** One line under a finished answer; more on hover, all of it on click. */
export function TurnFooter({ at, summary }: { at: number | null; summary: TurnSummary }) {
  const { ms, apiMs, firstMs, steps, input, cached, output, thinking, cost, model } = summary;
  const { files, denied, stop } = summary;
  return (
    <>
      {stop && <p className="note warn">{stop}</p>}
      <details className="turn-foot">
        <summary>
          <span>{shortTime(ms)}</span>
          {files.length > 0 && (
            <span>
              {t("{0} dosya", files.length)} <Lines changes={files} />
            </span>
          )}
          {denied > 0 && <span className="bad">{t("{0} izin reddedildi", denied)}</span>}
          <span className="more">
            {[
              steps > 0 && t("{0} işlem", steps),
              t("↓ {0} token", compactNumber(output)),
              model && modelName(model),
              at && clock(at),
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
        </summary>
        <FactList
          facts={[
            [t("İşlem"), steps],
            [t("Yazılan"), t("{0} token", compactNumber(output))],
            [t("Düşünme"), thinking > 0 && t("yaklaşık {0} token", compactNumber(thinking))],
            [t("Okunan"), input !== null && t("{0} token", compactNumber(input))],
            [t("Önbellekten"), cached !== null && percent(Math.round(cached * 100))],
            [t("İlk yanıt"), firstMs !== null && shortTime(firstMs)],
            [t("Model süresi"), apiMs !== null && shortTime(apiMs)],
            [t("Tahmini maliyet"), cost !== null && t("{0} (liste fiyatı)", dollars(cost))],
            [t("Model"), model && modelName(model)],
            [t("Bitiş"), at !== null && clock(at)],
          ]}
        />
        {files.length > 0 && <FileList files={files} />}
      </details>
    </>
  );
}

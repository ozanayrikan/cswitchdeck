import { t } from "./i18n";
import { Thumb } from "./Thumbs";
import type { usePictures } from "./pictures";

/** The pictures that will go along, above the text. */
export function PictureStrip({ from }: { from: ReturnType<typeof usePictures> }) {
  const { paths, problem, reading, remove } = from;
  if (paths.length === 0 && !problem && !reading) return null;
  return (
    <div className="picture-strip">
      {paths.map((path, i) => (
        <div key={path} className="picture">
          <Thumb folder="/" name={path} alt={t("Eklenen görsel {0}", i + 1)} />
          <button
            type="button"
            className="remove"
            aria-label={t("{0}. görseli çıkar", i + 1)}
            title={t("Çıkar")}
            onClick={() => remove(path)}
          >
            ×
          </button>
        </div>
      ))}
      {reading && <small role="status">{t("Görsel okunuyor…")}</small>}
      {problem && (
        <small role="alert" className="bad">
          {problem}
        </small>
      )}
    </div>
  );
}

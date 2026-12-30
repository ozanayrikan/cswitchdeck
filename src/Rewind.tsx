import { useEffect, useRef, useState } from "react";
import type { Chat, Earlier } from "./chat";
import { explain, t } from "./i18n";
import { clock } from "./model";
import { splitPictures } from "./pictures";

type Props = {
  chat: Chat;
  onClose: () => void;
  /** The conversation is as it was before this message. */
  onRewound: (text: string) => void;
};

type Files = { changed: string[] } | { problem: string };

const inside = (folder: string, path: string) =>
  path.startsWith(folder) ? path.slice(folder.length).replace(/^[\\/]/, "") : path;

/** Goes back to before an earlier message: the conversation, the files, or both. */
export function Rewind({ chat, onClose, onRewound }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [messages, setMessages] = useState<Earlier[] | null>(null);
  const [chosen, setChosen] = useState<Earlier | null>(null);
  const [files, setFiles] = useState<Files | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    // Modal, so focus returns to where it was when it closes.
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let current = true;
    chat
      .earlier()
      .then((found) => current && setMessages(found))
      .catch((reason: unknown) => current && setProblem(explain(reason)));
    return () => {
      current = false;
    };
  }, [chat]);

  useEffect(() => {
    if (!chosen) return;
    let current = true;
    setFiles(null);
    chat
      .changedSince(chosen)
      .then((changed) => current && setFiles({ changed }))
      .catch((reason: unknown) => current && setFiles({ problem: explain(reason) }));
    return () => {
      current = false;
    };
  }, [chat, chosen]);

  const rewind = async (message: Earlier, what: { files: boolean; conversation: boolean }) => {
    setWorking(true);
    setProblem(null);
    try {
      await chat.rewind(message, what);
      onClose();
      if (what.conversation) onRewound(message.text);
    } catch (reason) {
      setProblem(explain(reason));
      setWorking(false);
    }
  };

  const changed = files && "changed" in files ? files.changed : [];
  const status = () => {
    if (!files) return t("Dosyalara bakılıyor…");
    if ("problem" in files) return files.problem;
    if (changed.length === 0) return t("Bu mesajdan sonra geri alınacak dosya yok.");
    return t("{0} dosya eski hâline döner:", changed.length);
  };

  return (
    <dialog
      className="rewind glass"
      ref={dialog}
      aria-label={t("Sohbette geri dön")}
      onCancel={(event) => {
        event.preventDefault();
        if (!working) onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === dialog.current && !working) onClose();
      }}
    >
      <div className="rewind-box">
        <strong>{t("Hangi mesajın öncesine dönülsün?")}</strong>
        {messages?.length === 0 && <p className="note info">{t("Dönülebilecek bir mesaj yok.")}</p>}
        {messages && messages.length > 0 && (
          <div className="rewind-messages">
            {messages.map((message, i) => (
              <button
                key={message.uuid}
                autoFocus={i === 0}
                aria-pressed={message === chosen}
                disabled={working}
                onClick={() => setChosen(message)}
              >
                <span className="ellipsis">{splitPictures(message.text).text || t("Görsel")}</span>
                {message.at && <time>{clock(message.at)}</time>}
              </button>
            ))}
          </div>
        )}
        {chosen && (
          <>
            <p role="status">{status()}</p>
            {changed.length > 0 && (
              <>
                <ul className="rewind-files">
                  {changed.map((path) => (
                    <li key={path} className="ellipsis" title={path}>
                      {inside(chat.folder, path)}
                    </li>
                  ))}
                </ul>
                <small>
                  {t("Bu dosyalarda sonradan elle yaptıkların da silinir. Komutların değiştirdikleri geri gelmez.")}
                </small>
              </>
            )}
            {chosen.before === null && (
              <small>{t("Bu ilk mesaj: sohbet yeniden başlar, eskisi listede kalır.")}</small>
            )}
          </>
        )}
        {problem && <p className="note error">{problem}</p>}
        <div className="permission-actions">
          {chosen && changed.length > 0 && (
            <>
              <button
                className="primary"
                disabled={working}
                onClick={() => void rewind(chosen, { files: true, conversation: true })}
              >
                {t("Sohbeti ve dosyaları geri al")}
              </button>
              <button disabled={working} onClick={() => void rewind(chosen, { files: true, conversation: false })}>
                {t("Yalnızca dosyaları")}
              </button>
            </>
          )}
          {chosen && (
            <button disabled={working} onClick={() => void rewind(chosen, { files: false, conversation: true })}>
              {t("Yalnızca sohbeti")}
            </button>
          )}
          <button disabled={working} onClick={onClose}>
            {t("Vazgeç")}
          </button>
        </div>
      </div>
    </dialog>
  );
}

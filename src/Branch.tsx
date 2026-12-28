import { t } from "./i18n";
import { useEffect, useState } from "react";
import * as api from "./api";
import { useChat, type Chat } from "./chat";
import { BranchIcon } from "./icons";

/** The Git branch of the chat's folder; read again after every turn. */
export function useBranch(chat: Chat): string | null {
  const { busy } = useChat(chat);
  const { folder } = chat;
  const [branch, setBranch] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    api.gitBranch(folder).then((found) => gone || setBranch(found), console.error);
    return () => {
      gone = true;
    };
  }, [folder, busy]);
  return branch;
}

export function Branch({ chat }: { chat: Chat }) {
  const branch = useBranch(chat);
  return (
    branch && (
      <span className="branch" title={t("{0}\nDal: {1}", chat.folder, branch)}>
        <BranchIcon />
        {branch}
      </span>
    )
  );
}

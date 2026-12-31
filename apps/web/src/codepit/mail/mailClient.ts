import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import {
  type MailAccount,
  type MailActInput,
  type MailAnswer,
  type MailCall,
  type MailOutgoing,
  type MailRef,
  type MailState,
} from "@codepit/contracts/codepitMail";
import { useEffect } from "react";
import { create } from "zustand";

import { toastManager } from "../../components/ui/toast";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironmentQueryData } from "../../state/query";
import { mailAct, mailCall, mailLive } from "../codepitRpc";
import { readCodepitState, type CodepitWorkspace } from "../codepitStore";
import { failureText, showProblem, useWorkspaceFolders } from "../database/databaseClient";
import { releaseUploads, type WrittenMail } from "./mailFiles";

export function useMailState(environmentId: EnvironmentId | null): MailState | null {
  return useEnvironmentQueryData(
    environmentId === null ? null : mailLive({ environmentId, input: {} }),
  );
}

/** The folders that decide a workspace's account, its own first, as they do for its agents. */
export const useMailFolders = (workspace: CodepitWorkspace | null) =>
  useWorkspaceFolders(workspace).toReversed();

export async function actOnMail(environmentId: EnvironmentId, input: MailActInput) {
  const result = await runAtomCommand(
    appAtomRegistry,
    mailAct,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag === "Success") return true;
  showProblem(
    input.kind === "answer" ? "The email wasn't sent" : "Could not change the email account",
    failureText(result.cause),
  );
  return false;
}

interface Answers {
  readonly folders: "folders";
  readonly list: "messages";
  readonly conversation: "messages";
  readonly read: "message";
  readonly attachment: "attachment";
  readonly send: "sent";
  readonly mark: "done";
  readonly move: "done";
}
type AnswerTo<Op extends MailCall["op"]> = Extract<MailAnswer, { op: Answers[Op] }>;

// oxlint-disable-next-line effecttsgo/extends-native-error -- thrown and caught in plain promises
class MailCallError extends Error {}

export async function callMail<const Call extends MailCall>(
  environmentId: EnvironmentId,
  id: string,
  call: Call,
): Promise<AnswerTo<Call["op"]>> {
  const result = await runAtomCommand(
    appAtomRegistry,
    mailCall,
    { environmentId, input: { id, call } },
    { reportFailure: false },
  );
  if (result._tag === "Success") return result.value as AnswerTo<Call["op"]>;
  throw new MailCallError(failureText(result.cause));
}

export const problemText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export type MailPage =
  | { readonly kind: "list" }
  | { readonly kind: "accounts" }
  | { readonly kind: "message"; readonly at: MailRef }
  | { readonly kind: "write"; readonly draft: string };

export interface MailPanel {
  /** Another account the user is looking at; null shows the workspace's own. */
  readonly accountId: string | null;
  readonly page: MailPage;
  readonly folder: string;
}
const FIRST: MailPanel = { accountId: null, page: { kind: "list" }, folder: "INBOX" };

/** Where the user is in the panel, which goes away whenever another tool is shown. */
const usePanels = create<Readonly<Record<string, MailPanel>>>(() => ({}));
export function useMailPanel(key: string) {
  const panel = usePanels((all) => all[key]) ?? FIRST;
  const show = (patch: Partial<MailPanel>) =>
    usePanels.setState((all) => ({ [key]: { ...(all[key] ?? FIRST), ...patch } }));
  return [panel, show] as const;
}

/** Kept only in this window: mail isn't written to a disk by Codepit. */
export interface MailDraft extends WrittenMail {
  readonly accountId: string;
  readonly title: string;
  /** As it was opened, to tell whether the user wrote something. */
  readonly initial: MailOutgoing;
  readonly sending: boolean;
}
export const useMailDrafts = create<Readonly<Record<string, MailDraft>>>(() => ({}));

export const isTouched = ({ initial, mail, uploads }: MailDraft) =>
  uploads.length > 0 ||
  (["to", "cc", "bcc", "subject", "text", "files"] as const).some(
    (field) => mail[field] !== initial[field],
  );

export const EMPTY_MAIL: MailOutgoing = {
  to: "",
  cc: "",
  bcc: "",
  subject: "",
  text: "",
  files: [],
  reply: null,
};

/** Opens a draft; what the user already wrote under this key stays. */
export function startDraft(key: string, accountId: string, title: string, mail: MailOutgoing) {
  const before = useMailDrafts.getState()[key];
  if (before === undefined || !(before.sending || isTouched(before))) {
    useMailDrafts.setState({
      [key]: { accountId, title, mail, uploads: [], initial: mail, sending: false },
    });
  }
  return key;
}
export function changeDraft(
  key: string,
  patch: Partial<Pick<MailDraft, "mail" | "uploads" | "sending">>,
) {
  const before = useMailDrafts.getState()[key];
  if (before !== undefined) useMailDrafts.setState({ [key]: { ...before, ...patch } });
}
export function dropDraft(key: string) {
  releaseUploads(useMailDrafts.getState()[key]?.uploads ?? []);
  useMailDrafts.setState(
    (all) => Object.fromEntries(Object.entries(all).filter(([each]) => each !== key)),
    true,
  );
}

export const messageKey = (accountId: string, { folder, uid }: MailRef) =>
  `${accountId} ${uid} ${folder}`;

/** Messages on their way to another folder, so they leave the list at once. */
export const useMovedMessages = create<Readonly<Record<string, true>>>(() => ({}));

/** With the inbox's version, since a mailbox that was rebuilt numbers its messages anew. */
export const movedKey = (account: MailAccount, ref: MailRef) =>
  `${account.inbox.split(".")[0]} ${messageKey(account.id, ref)}`;

export async function moveMessage(
  environmentId: EnvironmentId,
  account: MailAccount,
  { folder, uid }: MailRef,
  to: "archive" | "trash" | "inbox",
) {
  const key = movedKey(account, { folder, uid });
  useMovedMessages.setState({ [key]: true });
  try {
    await callMail(environmentId, account.id, { op: "move", folder, uid, to });
  } catch (error) {
    useMovedMessages.setState(
      (all) => Object.fromEntries(Object.entries(all).filter(([each]) => each !== key)),
      true,
    );
    showProblem("Could not move the email", problemText(error));
  }
}

/** Says when an agent waits to send an email, wherever the user is. */
export function useMailRequestToast(environmentId: EnvironmentId | null) {
  const state = useMailState(environmentId);
  const addresses = (state?.accounts ?? [])
    .filter(({ requests }) => requests.length > 0)
    .map(({ address }) => address)
    .join(", ");
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- a toast is raised by the server's state, not by an action here
  useEffect(() => {
    if (addresses === "" || readCodepitState().activeTool === "email") return;
    const id = toastManager.add({
      type: "warning",
      title: `An agent wants to send an email from ${addresses}`,
      actionProps: {
        children: "Look",
        onClick: () => {
          readCodepitState().setActiveTool("email");
          toastManager.close(id);
        },
      },
    });
    return () => toastManager.close(id);
  }, [addresses]);
}

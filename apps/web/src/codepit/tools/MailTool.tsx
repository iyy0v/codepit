import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { EmailContextRecord } from "@codepit/contracts/composerContext";
import { type MailAccount, mailAccountOf, type MailRef } from "@codepit/contracts/codepitMail";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeftIcon, PenLineIcon, UsersRoundIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import type { CodepitWorkspace } from "../codepitStore";
import { useLoaded } from "../database/databaseClient";
import { Choice, Loading } from "../database/DatabaseParts";
import { MAIL_STATUS, MailAccounts } from "../mail/MailAccounts";
import {
  actOnMail,
  callMail,
  EMPTY_MAIL,
  type MailPanel,
  messageKey,
  startDraft,
  useMailDrafts,
  useMailFolders,
  useMailPanel,
  useMailState,
} from "../mail/mailClient";
import { MailList } from "../mail/MailList";
import { MailMessageView } from "../mail/MailMessageView";
import { AgentEmail, MailWrite } from "../mail/MailWrite";
import { addToWorkspaceChat } from "../terminalToAgent";

function NotConnected(props: {
  readonly environmentId: EnvironmentId;
  readonly account: MailAccount;
}) {
  const { account, environmentId } = props;
  if (account.status === "on") return null;
  return (
    <div role="status" className="flex shrink-0 items-start gap-2 border-b border-border px-3 py-2">
      <p className="min-w-0 flex-1 text-xs break-words text-muted-foreground">
        <span className="text-foreground">{MAIL_STATUS[account.status].label}</span>
        {account.detail === null ? "" : `. ${account.detail}`}
      </p>
      {account.status === "connecting" ? null : (
        <Button
          size="xs"
          variant="outline"
          onClick={() => void actOnMail(environmentId, { kind: "connect", id: account.id })}
        >
          Connect
        </Button>
      )}
    </div>
  );
}

/** One account's mail: its list, under what is open. */
function AccountMail(props: {
  readonly environmentId: EnvironmentId;
  readonly account: MailAccount;
  readonly panel: MailPanel;
  readonly show: (patch: Partial<MailPanel>) => void;
  /** The address, or a choice of them. */
  readonly title: ReactNode;
  readonly onAdd: ((record: EmailContextRecord) => void) | null;
}) {
  const { account, environmentId, onAdd, panel, show } = props;
  const { page } = panel;
  const [changes, setChanges] = useState(0);
  const drafts = useMailDrafts();
  const folders =
    useLoaded(`${account.status === "on"}`, async () => {
      if (account.status !== "on") return [];
      return (await callMail(environmentId, account.id, { op: "folders" })).folders;
    }).data ?? [];
  const draft = page.kind === "write" ? drafts[page.draft] : undefined;
  // A draft goes once it is sent or thrown away.
  const isList = page.kind === "list" || (page.kind === "write" && draft === undefined);
  const toList = () => show({ page: { kind: "list" } });
  const write = (key: string) => show({ page: { kind: "write", draft: key } });
  const open = (at: MailRef) => show({ page: { kind: "message", at } });

  return (
    <>
      {isList ? (
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-3">
          <span className="flex min-w-0 flex-1">{props.title}</span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              write(startDraft(`${account.id} new`, account.id, "New email", EMPTY_MAIL))
            }
          >
            <PenLineIcon />
            Write
          </Button>
          <Button size="xs" variant="ghost" onClick={() => show({ page: { kind: "accounts" } })}>
            <UsersRoundIcon />
            Accounts
          </Button>
        </div>
      ) : null}
      <NotConnected environmentId={environmentId} account={account} />
      {account.status === "on" || !isList ? (
        <MailList
          environmentId={environmentId}
          account={account}
          folders={folders}
          folder={panel.folder}
          onFolder={(folder) => show({ folder })}
          shown={isList}
          changes={changes}
          onOpen={open}
          onDraft={write}
          onAdd={onAdd}
        />
      ) : null}
      {page.kind === "message" ? (
        <MailMessageView
          key={messageKey(account.id, page.at)}
          environmentId={environmentId}
          account={account}
          at={page.at}
          inTrash={folders.find(({ path }) => path === page.at.folder)?.role === "trash"}
          onAdd={onAdd}
          onOpen={open}
          onWrite={write}
          onBack={toList}
          onChanged={() => setChanges((before) => before + 1)}
        />
      ) : null}
      {page.kind === "write" && draft !== undefined ? (
        <>
          <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Back, and keep the draft"
              onClick={toList}
            >
              <ArrowLeftIcon />
            </Button>
            <span className="text-xs font-medium">{draft.title}</span>
          </div>
          <MailWrite
            key={page.draft}
            environmentId={environmentId}
            account={account}
            draftKey={page.draft}
            draft={draft}
          />
        </>
      ) : null}
    </>
  );
}

/** Codepit: the workspace's email. Agents only get to it when its account allows them. */
export function MailTool(props: {
  readonly environmentId: EnvironmentId;
  readonly workspace: CodepitWorkspace | null;
}) {
  const { environmentId, workspace } = props;
  const router = useRouter();
  const state = useMailState(environmentId);
  const folders = useMailFolders(workspace);
  const [panel, show] = useMailPanel(`${environmentId} ${workspace?.id ?? ""}`);
  if (state === null) return <Loading />;

  const own = mailAccountOf(state, folders);
  const account = state.accounts.find(({ id }) => id === panel.accountId) ?? own;
  const requests = state.accounts.flatMap((each) =>
    each.requests.map((request) => ({ account: each, request })),
  );
  const isFirst = state.accounts.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {requests.length === 0 ? null : (
        <div className="flex max-h-[70%] shrink-0 flex-col gap-2 overflow-y-auto border-b border-border p-3">
          {requests.map(({ account: sender, request }) => (
            <AgentEmail
              key={request.id}
              environmentId={environmentId}
              account={sender}
              request={request}
            />
          ))}
        </div>
      )}
      {panel.page.kind === "accounts" || isFirst ? (
        <MailAccounts
          environmentId={environmentId}
          state={state}
          folders={folders}
          onBack={isFirst ? null : () => show({ page: { kind: "list" } })}
        />
      ) : account === null ? (
        <div className="flex flex-col items-start gap-3 p-3 text-xs text-muted-foreground">
          <p>
            {workspace === null
              ? "No account is chosen as the default."
              : "This workspace uses no email."}
          </p>
          <Button size="sm" onClick={() => show({ page: { kind: "accounts" } })}>
            Choose an account
          </Button>
        </div>
      ) : (
        <AccountMail
          key={account.id}
          environmentId={environmentId}
          account={account}
          panel={panel}
          show={show}
          onAdd={
            workspace === null
              ? null
              : (record) => void addToWorkspaceChat(router, workspace, record)
          }
          title={
            state.accounts.length === 1 ? (
              <span className="truncate text-xs" title={account.address}>
                {account.address}
              </span>
            ) : (
              <Choice
                fill
                label="Account shown"
                value={account.id}
                options={state.accounts.map(({ address, id }) => ({
                  value: id,
                  label: id === own?.id ? address : `${address} (not used here)`,
                }))}
                onPick={(id) => show({ accountId: id === own?.id ? null : id, folder: "INBOX" })}
              />
            )
          }
        />
      )}
    </div>
  );
}

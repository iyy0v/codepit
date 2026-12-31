import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { EmailContextRecord } from "@codepit/contracts/composerContext";
import type { MailAccount, MailFolder, MailRef, MailSummary } from "@codepit/contracts/codepitMail";
import { FlagIcon, PaperclipIcon, PencilIcon, RefreshCwIcon, ReplyIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useDebouncedValue } from "../../state/queries";
import { showContextMenu } from "../contextMenu";
import { showProblem, useLoaded } from "../database/databaseClient";
import { Choice, Loading, Problem } from "../database/DatabaseParts";
import {
  actOnMail,
  callMail,
  isTouched,
  movedKey,
  moveMessage,
  problemText,
  useMailDrafts,
  useMovedMessages,
} from "./mailClient";
import {
  emailReference,
  folderName,
  fullDate,
  rowDate,
  shortPeople,
  subjectText,
} from "./mailText";

const PAGE = 50;
const ROW =
  "flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-sidebar-row-hover";

/** New mail stops being new once the inbox was on screen. */
function useLooked(environmentId: EnvironmentId, account: MailAccount, isShown: boolean) {
  const { fresh, id } = account;
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- tells the server what the window showed, once the window is visible
  useEffect(() => {
    if (!isShown || fresh === 0) return;
    const look = () => {
      if (document.visibilityState === "visible")
        void actOnMail(environmentId, { kind: "looked", id });
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [environmentId, id, fresh, isShown]);
}

function Row(props: {
  readonly mail: MailSummary;
  readonly now: number;
  /** In folders of the user's own mail the receiver says more than the sender. */
  readonly outgoing: boolean;
  readonly onOpen: () => void;
  readonly menu: Parameters<typeof showContextMenu>[1];
}) {
  const { mail, now, outgoing } = props;
  const people = shortPeople(outgoing ? mail.to : mail.from);
  return (
    <li>
      <button
        type="button"
        className={ROW}
        onClick={props.onOpen}
        onContextMenu={(event) => void showContextMenu(event, props.menu)}
      >
        <span className="flex w-full items-center gap-1.5 text-xs">
          {mail.seen ? null : (
            <span
              role="img"
              aria-label="Unread"
              className="size-1.5 shrink-0 rounded-full bg-info"
            />
          )}
          <span
            dir="auto"
            className={cn("min-w-0 flex-1 truncate", !mail.seen && "font-semibold")}
            title={people}
          >
            {outgoing ? "To " : ""}
            {people || "(nobody)"}
          </span>
          {mail.answered ? (
            <ReplyIcon aria-label="Answered" className="size-3 shrink-0 text-muted-foreground" />
          ) : null}
          {mail.attachments ? (
            <PaperclipIcon
              aria-label="Has attachments"
              className="size-3 shrink-0 text-muted-foreground"
            />
          ) : null}
          {mail.flagged ? (
            <FlagIcon aria-label="Flagged" className="size-3 shrink-0 text-warning" />
          ) : null}
          <span className="shrink-0 text-2xs text-muted-foreground" title={fullDate(mail.at)}>
            {rowDate(mail.at, now)}
          </span>
        </span>
        <span
          dir="auto"
          className={cn(
            "w-full truncate text-xs",
            mail.seen ? "text-muted-foreground" : "text-foreground",
          )}
          title={mail.subject}
        >
          {subjectText(mail.subject)}
        </span>
      </button>
    </li>
  );
}

export function MailList(props: {
  readonly environmentId: EnvironmentId;
  readonly account: MailAccount;
  readonly folders: ReadonlyArray<MailFolder>;
  readonly folder: string;
  readonly onFolder: (path: string) => void;
  /** It stays there under an open email, so its place isn't lost. */
  readonly shown: boolean;
  /** Goes up when an email was changed elsewhere in the panel. */
  readonly changes: number;
  readonly onOpen: (at: MailRef) => void;
  readonly onDraft: (key: string) => void;
  readonly onAdd: ((record: EmailContextRecord) => void) | null;
}) {
  const { account, environmentId, folder, folders, onAdd } = props;
  const [typed, setTyped] = useState("");
  const search = useDebouncedValue(typed.trim(), 300);
  const [pages, setPages] = useState(1);
  const moved = useMovedMessages();
  const drafts = Object.entries(useMailDrafts()).filter(
    ([, draft]) => draft.accountId === account.id && isTouched(draft),
  );
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const current = folders.find(({ path }) => path === folder);
  const isInbox = folder === "INBOX";
  const place = `${folder}\n${search}`;
  const loaded = useLoaded(
    `${place}\n${pages} ${props.changes} ${isInbox ? account.inbox : ""}`,
    async () => {
      const answers = await Promise.all(
        Array.from({ length: pages }, (_, page) =>
          callMail(environmentId, account.id, {
            op: "list",
            folder,
            search,
            offset: page * PAGE,
            limit: PAGE,
          }),
        ),
      );
      // Mail that comes in between moves some to the next page, where they show again.
      const messages = new Map(
        answers.flatMap(({ messages: some }) => some.map((mail) => [mail.uid, mail] as const)),
      );
      return { place, messages: [...messages.values()], more: answers.at(-1)?.more ?? false };
    },
  );
  useLooked(environmentId, account, props.shown && isInbox && search === "");

  // Another folder's mail would only confuse while this one loads.
  const list = loaded.data?.place === place ? loaded.data : null;
  const messages = (list?.messages ?? []).filter(
    ({ uid }) => !(movedKey(account, { folder, uid }) in moved),
  );
  const attempt = (title: string, run: () => Promise<unknown>) =>
    void run().then(loaded.reload, (error: unknown) => showProblem(title, problemText(error)));
  const menuOf = (mail: MailSummary) => {
    const at = { folder, uid: mail.uid };
    const mark = (change: { readonly seen: boolean } | { readonly flagged: boolean }) =>
      attempt("Could not change the email", () =>
        callMail(environmentId, account.id, { op: "mark", ...at, ...change }),
      );
    const move = (to: "archive" | "trash" | "inbox") =>
      void moveMessage(environmentId, account, at, to).then(loaded.reload);
    return [
      ...(onAdd === null
        ? []
        : [
            {
              label: "Add to chat",
              run: () =>
                void callMail(environmentId, account.id, { op: "read", ...at }).then(
                  ({ message }) => onAdd(emailReference(account, message, "")),
                  (error: unknown) => showProblem("Could not read the email", problemText(error)),
                ),
            },
          ]),
      {
        label: mail.seen ? "Mark as unread" : "Mark as read",
        run: () => mark({ seen: !mail.seen }),
      },
      {
        label: mail.flagged ? "Remove the flag" : "Flag",
        run: () => mark({ flagged: !mail.flagged }),
      },
      ...(current?.role === "trash"
        ? [{ label: "Move to the inbox", run: () => move("inbox"), separatorBefore: true }]
        : [
            { label: "Archive", run: () => move("archive"), separatorBefore: true },
            { label: "Move to trash", run: () => move("trash") },
          ]),
    ];
  };

  return (
    <div className={cn("min-h-0 flex-1 flex-col", props.shown ? "flex" : "hidden")}>
      <div className="flex shrink-0 items-center gap-1.5 px-3 py-2">
        <Choice
          label="Folder"
          value={folder}
          options={
            folders.length === 0
              ? [{ value: folder, label: isInbox ? "Inbox" : folder }]
              : folders.map((each) => ({
                  value: each.path,
                  label:
                    each.role === "inbox" && account.unread > 0
                      ? `Inbox (${account.unread})`
                      : folderName(each),
                }))
          }
          onPick={(path) => {
            setPages(1);
            props.onFolder(path);
          }}
        />
        <Input
          size="sm"
          type="search"
          aria-label="Search this folder"
          placeholder="Search"
          value={typed}
          onChange={(event) => {
            setPages(1);
            setTyped(event.currentTarget.value);
          }}
        />
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label="Look for new email"
          disabled={loaded.loading}
          onClick={loaded.reload}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1 pb-2">
        {drafts.length === 0 ? null : (
          <ul aria-label="Drafts in this window" className="flex flex-col">
            {drafts.map(([key, draft]) => (
              <li key={key}>
                <button
                  type="button"
                  className={cn(ROW, "text-xs")}
                  onClick={() => props.onDraft(key)}
                >
                  <span className="flex w-full items-center gap-1.5">
                    <PencilIcon className="size-3 shrink-0 text-muted-foreground" />
                    <span dir="auto" className="min-w-0 flex-1 truncate">
                      {subjectText(draft.mail.subject)}
                    </span>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {draft.sending ? "Sending…" : "Draft"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {list === null && loaded.error !== null && !loaded.loading ? (
          <Problem text={loaded.error} onRetry={loaded.reload} />
        ) : list === null ? (
          <Loading />
        ) : messages.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {search === ""
              ? "Nothing in this folder."
              : "Nothing found. You can also search with from:ann, to:, subject:, is:unread, is:flagged, after:2026-01-31 or before:."}
          </p>
        ) : (
          <>
            <ul className="flex flex-col">
              {messages.map((mail) => (
                <Row
                  key={mail.uid}
                  mail={mail}
                  now={now}
                  outgoing={current?.role === "sent" || current?.role === "drafts"}
                  menu={menuOf(mail)}
                  onOpen={() => props.onOpen({ folder, uid: mail.uid })}
                />
              ))}
            </ul>
            {list.more ? (
              <div className="flex justify-center py-1">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={loaded.loading}
                  onClick={() => setPages(pages + 1)}
                >
                  {loaded.loading ? "Loading…" : "Show older"}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

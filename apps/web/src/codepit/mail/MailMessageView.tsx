import { formatBytes } from "@codepit/shared/formatBytes";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { EmailContextRecord } from "@codepit/contracts/composerContext";
import type {
  MailAccount,
  MailAttachment,
  MailMessage,
  MailRef,
} from "@codepit/contracts/codepitMail";
import { mailText, peopleText } from "@codepit/shared/mail";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  DownloadIcon,
  EllipsisIcon,
  FlagIcon,
  ForwardIcon,
  InboxIcon,
  MessageSquarePlusIcon,
  ReplyAllIcon,
  ReplyIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { showProblem, useLoaded } from "../database/databaseClient";
import { Loading, Problem } from "../database/DatabaseParts";
import {
  callMail,
  EMPTY_MAIL,
  messageKey,
  moveMessage,
  problemText,
  startDraft,
} from "./mailClient";
import { MailHtml } from "./MailHtml";
import {
  answerMail,
  conversationReference,
  emailReference,
  forwardMail,
  fullDate,
  shortPeople,
  subjectText,
} from "./mailText";

function Action(props: {
  readonly label: string;
  readonly onRun: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={props.label}
            // Keeps what is selected in the message.
            onMouseDown={(event) => event.preventDefault()}
            onClick={props.onRun}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

/** Plain text with its web links to click. */
function PlainText({ text }: { readonly text: string }) {
  return (
    <div dir="auto" className="text-sm break-words whitespace-pre-wrap select-text">
      {text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/).map((part, at) =>
        at % 2 === 0 ? (
          part
        ) : (
          <a
            // oxlint-disable-next-line react/no-array-index-key -- the text never changes
            key={at}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            {part}
          </a>
        ),
      )}
    </div>
  );
}

async function download(
  environmentId: EnvironmentId,
  accountId: string,
  { folder, uid }: MailRef,
  { name, part, type }: MailAttachment,
) {
  const { base64 } = await callMail(environmentId, accountId, {
    op: "attachment",
    folder,
    uid,
    part,
  });
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], { type }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function selectedIn(body: HTMLElement | null) {
  if (body === null) return "";
  const framed = body.querySelector("iframe")?.contentWindow?.getSelection()?.toString().trim();
  if (framed) return framed;
  const selection = window.getSelection();
  return selection !== null && body.contains(selection.anchorNode)
    ? selection.toString().trim()
    : "";
}

export function MailMessageView(props: {
  readonly environmentId: EnvironmentId;
  readonly account: MailAccount;
  readonly at: MailRef;
  readonly inTrash: boolean;
  /** Null where there is no chat to add to. */
  readonly onAdd: ((record: EmailContextRecord) => void) | null;
  readonly onOpen: (at: MailRef) => void;
  readonly onWrite: (draft: string) => void;
  readonly onBack: () => void;
  /** It changed on the server, so lists have to look again. */
  readonly onChanged: () => void;
}) {
  const { account, at, environmentId, onAdd, onBack, onWrite } = props;
  const { folder, uid } = at;
  const key = messageKey(account.id, at);
  const body = useRef<HTMLDivElement>(null);
  const [flagged, setFlagged] = useState<boolean | null>(null);
  const loaded = useLoaded(key, async () => {
    const { message } = await callMail(environmentId, account.id, { op: "read", folder, uid });
    if (!message.summary.seen) {
      void callMail(environmentId, account.id, { op: "mark", folder, uid, seen: true }).then(
        props.onChanged,
        () => undefined,
      );
    }
    return message;
  });
  const conversation = useLoaded(key, async () => {
    const { messages } = await callMail(environmentId, account.id, {
      op: "conversation",
      folder,
      uid,
    });
    return messages.filter((other) => other.uid !== uid || other.folder !== folder);
  });

  const attempt = (title: string, run: () => Promise<unknown>) =>
    void run().catch((error: unknown) => showProblem(title, problemText(error)));
  const write = (kind: "reply" | "all" | "forward", message: MailMessage) =>
    onWrite(
      startDraft(
        `${key} ${kind}`,
        account.id,
        kind === "forward" ? "Forward" : "Reply",
        kind === "forward"
          ? forwardMail(message)
          : answerMail(message, account.address, kind === "all"),
      ),
    );
  const move = async (to: "archive" | "trash" | "inbox") => {
    onBack();
    await moveMessage(environmentId, account, at, to);
    props.onChanged();
  };
  const mark = (change: { readonly seen: boolean } | { readonly flagged: boolean }) =>
    attempt("Could not change the email", async () => {
      await callMail(environmentId, account.id, { op: "mark", folder, uid, ...change });
      props.onChanged();
    });

  const message = loaded.data;
  const isFlagged = flagged ?? message?.summary.flagged ?? false;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border px-2">
        <Action label="Back to the list" onRun={onBack}>
          <ArrowLeftIcon />
        </Action>
        {message === null ? null : (
          <>
            <span className="flex-1" />
            <Action label="Reply" onRun={() => write("reply", message)}>
              <ReplyIcon />
            </Action>
            {message.summary.to.length + message.cc.length > 1 ? (
              <Action label="Reply to all" onRun={() => write("all", message)}>
                <ReplyAllIcon />
              </Action>
            ) : null}
            <Action label="Forward" onRun={() => write("forward", message)}>
              <ForwardIcon />
            </Action>
            {onAdd === null ? null : (
              <Action
                label="Add to chat (only what you selected, if anything)"
                onRun={() => onAdd(emailReference(account, message, selectedIn(body.current)))}
              >
                <MessageSquarePlusIcon />
              </Action>
            )}
            {props.inTrash ? (
              <Action label="Move to the inbox" onRun={() => void move("inbox")}>
                <InboxIcon />
              </Action>
            ) : (
              <>
                <Action label="Archive" onRun={() => void move("archive")}>
                  <ArchiveIcon />
                </Action>
                <Action label="Move to trash" onRun={() => void move("trash")}>
                  <Trash2Icon />
                </Action>
              </>
            )}
            <Menu>
              <MenuTrigger
                render={
                  <Button size="icon-xs" variant="ghost-muted" aria-label="More for this email" />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {onAdd === null ? null : (
                  <>
                    <MenuItem
                      onClick={() =>
                        attempt("Could not read the conversation", async () =>
                          onAdd(await conversationReference(environmentId, account, at)),
                        )
                      }
                    >
                      Add the whole conversation to chat
                    </MenuItem>
                    <MenuSeparator />
                  </>
                )}
                <MenuItem onClick={() => void writeTextToClipboard(mailText(message))}>
                  Copy as text
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setFlagged(!isFlagged);
                    mark({ flagged: !isFlagged });
                  }}
                >
                  {isFlagged ? "Remove the flag" : "Flag"}
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    mark({ seen: false });
                    onBack();
                  }}
                >
                  Mark as unread
                </MenuItem>
              </MenuPopup>
            </Menu>
          </>
        )}
      </div>
      {loaded.error !== null ? (
        <Problem text={loaded.error} onRetry={loaded.reload} />
      ) : message === null ? (
        <Loading />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <header className="flex flex-col gap-1.5">
            <h2 dir="auto" className="text-sm font-medium break-words select-text">
              {isFlagged ? (
                <FlagIcon aria-label="Flagged" className="me-1.5 inline size-3.5 text-warning" />
              ) : null}
              {subjectText(message.summary.subject)}
            </h2>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs break-words text-muted-foreground select-text">
              <dt>From</dt>
              <dd dir="auto" className="text-foreground">
                {peopleText(message.summary.from)}
              </dd>
              <dt>To</dt>
              <dd dir="auto">{peopleText(message.summary.to)}</dd>
              {message.cc.length === 0 ? null : (
                <>
                  <dt>Cc</dt>
                  <dd dir="auto">{peopleText(message.cc)}</dd>
                </>
              )}
              <dt>Date</dt>
              <dd>{fullDate(message.summary.at)}</dd>
            </dl>
            {message.attachments.map((attachment) => (
              <Button
                key={attachment.part}
                size="xs"
                variant="outline"
                title={attachment.name}
                onClick={() =>
                  attempt(`Could not download ${attachment.name}`, () =>
                    download(environmentId, account.id, at, attachment),
                  )
                }
              >
                <DownloadIcon />
                <span dir="auto" className="min-w-0 truncate">
                  {attachment.name}
                </span>
                <span className="ms-auto text-muted-foreground">
                  {formatBytes(attachment.bytes)}
                </span>
              </Button>
            ))}
          </header>
          <div ref={body}>
            {message.html === null ? (
              <PlainText text={message.text} />
            ) : (
              <MailHtml
                key={key}
                html={message.html}
                onWriteTo={(to) =>
                  onWrite(
                    startDraft(`${account.id} to ${to}`, account.id, "New email", {
                      ...EMPTY_MAIL,
                      to,
                    }),
                  )
                }
              />
            )}
          </div>
          {message.cut ? (
            <p className="text-xs text-muted-foreground">
              This email is very long, so its end isn&apos;t shown.
            </p>
          ) : null}
          {conversation.data === null || conversation.data.length === 0 ? null : (
            <section className="flex flex-col gap-1 border-t border-border pt-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                Also in this conversation
              </h3>
              <ul className="-mx-2 flex flex-col">
                {conversation.data.map((other) => (
                  <li key={messageKey(account.id, other)}>
                    <button
                      type="button"
                      className="flex w-full min-w-0 cursor-pointer gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-sidebar-row-hover"
                      onClick={() => props.onOpen({ folder: other.folder, uid: other.uid })}
                    >
                      <span dir="auto" className="min-w-0 flex-1 truncate">
                        {shortPeople(other.from)}
                      </span>
                      <span className="shrink-0 text-muted-foreground">{fullDate(other.at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

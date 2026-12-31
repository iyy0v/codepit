// Codepit: the email accounts a workspace works with (web/desktop only).
import * as Schema from "effect/Schema";

import type { FolderChoice } from "./codepit.ts";
import { codepitFolderChoice } from "./codepit.ts";

/** `none` is only for a server on the same machine. */
export const MailSecurity = Schema.Literals(["tls", "starttls", "none"]);
export type MailSecurity = typeof MailSecurity.Type;

export const MailServer = Schema.Struct({
  host: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(253)),
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  security: MailSecurity,
});
export type MailServer = typeof MailServer.Type;

/**
 * `read`: agents list, search and read. `ask`: they also write, and each email waits for the user.
 * `send`: they send by themselves.
 */
export const MailAgentAccess = Schema.Literals(["off", "read", "ask", "send"]);
export type MailAgentAccess = typeof MailAgentAccess.Type;

const ADDRESSES = Schema.String.check(Schema.isMaxLength(10_000));

/** One message of a folder. IMAP keeps a uid for as long as the message stays in the folder. */
export const MailRef = Schema.Struct({ folder: Schema.String, uid: Schema.Int });
export type MailRef = typeof MailRef.Type;

/** All files of an email together. Mail servers rarely take more. */
export const MAIL_FILES_BYTES = 25 * 1024 * 1024;

const FILE = { name: Schema.String, type: Schema.String, bytes: Schema.Int };
/** A file to send: one that came with a message of this account, or one uploaded for it. */
export const MailFile = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("received"),
    ...MailRef.fields,
    part: Schema.String,
    ...FILE,
  }),
  Schema.Struct({ kind: Schema.Literal("upload"), id: Schema.String, ...FILE }),
]);
export type MailFile = typeof MailFile.Type;

export const MailOutgoing = Schema.Struct({
  /** Addresses as typed: `ann@example.com, Bob <bob@example.com>`. */
  to: ADDRESSES,
  cc: ADDRESSES,
  bcc: ADDRESSES,
  subject: Schema.String.check(Schema.isMaxLength(1_000)),
  text: Schema.String.check(Schema.isMaxLength(500_000)),
  files: Schema.Array(MailFile).check(Schema.isMaxLength(100)),
  /** The message it answers, to stay in its conversation. */
  reply: Schema.NullOr(MailRef),
});
export type MailOutgoing = typeof MailOutgoing.Type;

/** An email an agent wants to send. */
export const MailAgentRequest = Schema.Struct({
  id: Schema.String,
  mail: MailOutgoing,
  /** The agent's own words on why. */
  reason: Schema.String,
});
export type MailAgentRequest = typeof MailAgentRequest.Type;

export const MailAccount = Schema.Struct({
  id: Schema.String,
  /** The sender's name that others see. */
  name: Schema.String,
  address: Schema.String,
  username: Schema.String,
  imap: MailServer,
  smtp: MailServer,
  agents: MailAgentAccess,
  /** `off` is switched off by hand; `failed` is set up but not connected. */
  status: Schema.Literals(["off", "connecting", "on", "failed"]),
  detail: Schema.NullOr(Schema.String),
  unread: Schema.Int,
  /** Unread ones that came since the user last looked at the inbox. */
  fresh: Schema.Int,
  /** Changes whenever the inbox does. */
  inbox: Schema.String,
  requests: Schema.Array(MailAgentRequest),
});
export type MailAccount = typeof MailAccount.Type;

export const MailState = Schema.Struct({
  accounts: Schema.Array(MailAccount),
  /** Used by every folder without a choice of its own. */
  defaultAccountId: Schema.NullOr(Schema.String),
  /** A folder's choice covers the folders under it; null is no email. */
  folders: Schema.Array(
    Schema.Struct({ path: Schema.String, accountId: Schema.NullOr(Schema.String) }),
  ),
});
export type MailState = typeof MailState.Type;

export const MailSubscribeInput = Schema.Struct({});

export const MailSaveInput = Schema.Struct({
  /** Null adds an account. Agents can't use a new one until the user lets them. */
  id: Schema.NullOr(Schema.String),
  name: Schema.String.check(Schema.isMaxLength(100)),
  address: Schema.String.check(
    Schema.isMaxLength(320),
    Schema.isPattern(/^[^\s@<>,"]+@[^\s@<>,"]+$/),
  ),
  username: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(320)),
  imap: MailServer,
  smtp: MailServer,
  /** Null uses the saved one. */
  password: Schema.NullOr(Schema.RedactedFromValue(Schema.String)),
});
export type MailSaveInput = typeof MailSaveInput.Type;
export const MailSaveResult = Schema.Struct({ id: Schema.String });
export type MailSaveResult = typeof MailSaveResult.Type;

export const MailActInput = Schema.Union([
  Schema.Struct({
    /** `looked`: the user saw the inbox, so nothing in it is new anymore. */
    kind: Schema.Literals(["connect", "disconnect", "remove", "looked"]),
    id: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("agents"), id: Schema.String, access: MailAgentAccess }),
  Schema.Struct({
    kind: Schema.Literal("assign"),
    /** Null sets the default. */
    folder: Schema.NullOr(Schema.String),
    /** `inherit` drops the folder's own choice. */
    use: Schema.Union([
      Schema.Struct({ kind: Schema.Literal("inherit") }),
      Schema.Struct({ kind: Schema.Literal("none") }),
      Schema.Struct({ kind: Schema.Literal("account"), id: Schema.String }),
    ]),
  }),
  Schema.Struct({
    kind: Schema.Literal("answer"),
    id: Schema.String,
    requestId: Schema.String,
    /** Sends exactly this, which is what the user saw or made of it; null refuses. */
    send: Schema.NullOr(MailOutgoing),
  }),
]);
export type MailActInput = typeof MailActInput.Type;
export const MailActResult = Schema.Struct({});

export const MailPerson = Schema.Struct({ name: Schema.String, address: Schema.String });
export type MailPerson = typeof MailPerson.Type;

export const MailFolder = Schema.Struct({
  path: Schema.String,
  name: Schema.String,
  role: Schema.NullOr(
    Schema.Literals(["inbox", "sent", "drafts", "archive", "all", "junk", "trash", "flagged"]),
  ),
});
export type MailFolder = typeof MailFolder.Type;

export const MailSummary = Schema.Struct({
  ...MailRef.fields,
  from: Schema.Array(MailPerson),
  to: Schema.Array(MailPerson),
  subject: Schema.String,
  /** Epoch milliseconds. */
  at: Schema.Number,
  seen: Schema.Boolean,
  flagged: Schema.Boolean,
  answered: Schema.Boolean,
  attachments: Schema.Boolean,
});
export type MailSummary = typeof MailSummary.Type;

export const MailAttachment = Schema.Struct({
  part: Schema.String,
  name: Schema.String,
  type: Schema.String,
  /** About right: servers count the encoded bytes. */
  bytes: Schema.Int,
});
export type MailAttachment = typeof MailAttachment.Type;

export const MailMessage = Schema.Struct({
  summary: MailSummary,
  cc: Schema.Array(MailPerson),
  /** Where answers go, when that isn't the sender. */
  replyTo: Schema.Array(MailPerson),
  /** Its plain text, else the HTML as text. */
  text: Schema.String,
  /** As the sender wrote it: never show it outside a sandbox. */
  html: Schema.NullOr(Schema.String),
  /** The end is missing because the message is very long. */
  cut: Schema.Boolean,
  attachments: Schema.Array(MailAttachment),
});
export type MailMessage = typeof MailMessage.Type;

/** What agents with `read` may do as well. */
export const MailReadCall = Schema.Union([
  Schema.Struct({ op: Schema.Literal("folders") }),
  Schema.Struct({
    op: Schema.Literal("list"),
    folder: Schema.String,
    /** Words, and `from:`, `to:`, `subject:`, `after:`, `before:`, `is:unread`, `is:flagged`. */
    search: Schema.String.check(Schema.isMaxLength(1_000)),
    offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  }),
  Schema.Struct({ op: Schema.Literal("read"), ...MailRef.fields }),
  /** The messages of its conversation, oldest first, with itself. */
  Schema.Struct({ op: Schema.Literal("conversation"), ...MailRef.fields }),
]);
export type MailReadCall = typeof MailReadCall.Type;

export const MailCall = Schema.Union([
  ...MailReadCall.members,
  Schema.Struct({
    op: Schema.Literal("mark"),
    ...MailRef.fields,
    seen: Schema.optionalKey(Schema.Boolean),
    flagged: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    op: Schema.Literal("move"),
    ...MailRef.fields,
    to: Schema.Literals(["archive", "trash", "inbox"]),
  }),
  Schema.Struct({ op: Schema.Literal("attachment"), ...MailRef.fields, part: Schema.String }),
  Schema.Struct({ op: Schema.Literal("send"), mail: MailOutgoing }),
]);
export type MailCall = typeof MailCall.Type;

export const MailCallInput = Schema.Struct({ id: Schema.String, call: MailCall });
export type MailCallInput = typeof MailCallInput.Type;

export const MailAnswer = Schema.Union([
  Schema.Struct({ op: Schema.Literal("folders"), folders: Schema.Array(MailFolder) }),
  Schema.Struct({
    op: Schema.Literal("messages"),
    messages: Schema.Array(MailSummary),
    more: Schema.Boolean,
  }),
  Schema.Struct({ op: Schema.Literal("message"), message: MailMessage }),
  Schema.Struct({ op: Schema.Literal("attachment"), base64: Schema.String }),
  /** `rejected`: addresses the server didn't take; it went to the others. */
  Schema.Struct({ op: Schema.Literal("sent"), rejected: Schema.Array(Schema.String) }),
  Schema.Struct({ op: Schema.Literal("done") }),
]);
export type MailAnswer = typeof MailAnswer.Type;

/**
 * The account used in these folders, the first of which says most: a worktree comes before its
 * project. Null when there is none, or none is wanted.
 */
export function mailAccountOf<A extends { readonly id: string }>(
  state: {
    readonly accounts: ReadonlyArray<A>;
    readonly defaultAccountId: string | null;
    readonly folders: ReadonlyArray<FolderChoice & { readonly accountId: string | null }>;
  },
  folders: ReadonlyArray<string>,
): A | null {
  const choice = folders
    .map((folder) => codepitFolderChoice(state.folders, folder))
    .find((found) => found !== undefined);
  const id = choice === undefined ? state.defaultAccountId : choice.accountId;
  return state.accounts.find((account) => account.id === id) ?? null;
}

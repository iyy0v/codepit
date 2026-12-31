import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { EmailContextRecord } from "@codepit/contracts/composerContext";
import type {
  MailAccount,
  MailFolder,
  MailMessage,
  MailOutgoing,
  MailPerson,
  MailRef,
} from "@codepit/contracts/codepitMail";
import { emailContextRecord } from "@codepit/shared/composerContextReferences";
import { answerTo, forwardSubject, mailText, peopleText } from "@codepit/shared/mail";

import { callMail, EMPTY_MAIL } from "./mailClient";

const CONVERSATION_CHARS = 44_000;
const CONVERSATION_MESSAGES = 20;

const ROLES: Record<NonNullable<MailFolder["role"]>, string> = {
  inbox: "Inbox",
  sent: "Sent",
  drafts: "Drafts",
  archive: "Archive",
  all: "All mail",
  junk: "Spam",
  trash: "Trash",
  flagged: "Flagged",
};
export const folderName = ({ name, role }: MailFolder) => (role === null ? name : ROLES[role]);

export const subjectText = (subject: string) => subject.trim() || "(no subject)";
export const shortPeople = (people: ReadonlyArray<MailPerson>) =>
  people.map(({ address, name }) => name || address).join(", ");

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const YEAR = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const FULL = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
export const fullDate = (at: number) => FULL.format(at);
export function rowDate(at: number, now: number) {
  const [date, today] = [new Date(at), new Date(now)];
  if (date.toDateString() === today.toDateString()) return TIME.format(at);
  return (date.getFullYear() === today.getFullYear() ? DAY : YEAR).format(at);
}

const quoted = ({ summary, text }: MailMessage) =>
  `\n\nOn ${fullDate(summary.at)}, ${shortPeople(summary.from)} wrote:\n${text
    .trim()
    .split("\n")
    .map((line) => (line.startsWith(">") ? `>${line}` : `> ${line}`))
    .join("\n")}`;

export const answerMail = (message: MailMessage, own: string, all: boolean): MailOutgoing => ({
  ...EMPTY_MAIL,
  ...answerTo(message, own, all),
  text: quoted(message),
  reply: { folder: message.summary.folder, uid: message.summary.uid },
});

export const forwardMail = (message: MailMessage): MailOutgoing => ({
  ...EMPTY_MAIL,
  subject: forwardSubject(message.summary.subject),
  // Its files are in the draft, where the user may take some out.
  text: `\n\n---------- Forwarded message ----------\n${mailText({ ...message, attachments: [] })}`,
  files: message.attachments.map((attachment) => ({
    kind: "received",
    folder: message.summary.folder,
    uid: message.summary.uid,
    ...attachment,
  })),
});

/** An email for a chat, or just the part of it the user selected. */
export function emailReference(
  account: MailAccount,
  message: MailMessage,
  selected: string,
): EmailContextRecord {
  const { summary } = message;
  return emailContextRecord({
    label: subjectText(summary.subject),
    accountId: account.id,
    account: account.address,
    folder: summary.folder,
    uid: summary.uid,
    what:
      selected === ""
        ? `email from ${peopleText(summary.from)}`
        : `part of an email from ${peopleText(summary.from)}`,
    text:
      selected === "" ? mailText(message) : mailText({ ...message, text: selected, cut: false }),
  });
}

/** A whole conversation for a chat, its last emails first in line when it is too long. */
export async function conversationReference(
  environmentId: EnvironmentId,
  account: MailAccount,
  at: MailRef,
): Promise<EmailContextRecord> {
  const { messages } = await callMail(environmentId, account.id, { op: "conversation", ...at });
  const texts: Array<string> = [];
  let room = CONVERSATION_CHARS;
  for (const { folder, uid } of messages.slice(-CONVERSATION_MESSAGES).toReversed()) {
    const { message } = await callMail(environmentId, account.id, { op: "read", folder, uid });
    // The emails it answers are here themselves.
    const text = mailText({
      ...message,
      text: message.text.replace(/^>.*\n?/gm, "").replace(/\n{3,}/g, "\n\n"),
    });
    if (texts.length > 0 && text.length > room) break;
    texts.unshift(text);
    room -= text.length;
  }
  const left = messages.length - texts.length;
  return emailContextRecord({
    label: `${subjectText(messages.at(-1)?.subject ?? "")} (${messages.length} emails)`,
    accountId: account.id,
    account: account.address,
    ...at,
    what: `conversation of ${messages.length} emails`,
    text: [...(left > 0 ? [`(${left} earlier emails left out)`] : []), ...texts].join(
      "\n\n----------\n\n",
    ),
  });
}

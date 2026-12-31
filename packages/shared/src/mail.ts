// Codepit: emails as text, for the clipboard, chats and agents, and who an answer goes to.
import type { MailMessage, MailOutgoing, MailPerson } from "@codepit/contracts/codepitMail";
import * as DateTime from "effect/DateTime";

/** As it is typed into a To field, where a comma would otherwise start another address. */
const personText = ({ address, name }: MailPerson) =>
  name === "" || name === address
    ? address
    : `${/[^\p{L}\p{N} .'_-]/u.test(name) ? `"${name.replace(/["\\]/g, "")}"` : name} <${address}>`;
export const peopleText = (people: ReadonlyArray<MailPerson>) => people.map(personText).join(", ");

export function mailText({ attachments, cc, cut, summary, text }: MailMessage): string {
  return [
    `From: ${peopleText(summary.from)}`,
    `To: ${peopleText(summary.to)}`,
    ...(cc.length === 0 ? [] : [`Cc: ${peopleText(cc)}`]),
    `Date: ${DateTime.formatIso(DateTime.makeUnsafe(summary.at))}`,
    `Subject: ${summary.subject}`,
    ...(attachments.length === 0
      ? []
      : [`Attachments: ${attachments.map(({ name }) => name).join(", ")}`]),
    "",
    text.trim(),
    ...(cut ? ["(cut off here)"] : []),
  ].join("\n");
}

const prefixed = (prefix: "Re" | "Fwd", subject: string) =>
  new RegExp(`^${prefix}:`, "i").test(subject) ? subject : `${prefix}: ${subject}`;

const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** Who an answer goes to. `own` is the account's address, which never writes to itself. */
export function answerTo(
  message: MailMessage,
  own: string,
  all: boolean,
): Pick<MailOutgoing, "to" | "cc" | "subject"> {
  const { from, subject, to } = message.summary;
  const mine = from.some(({ address }) => same(address, own));
  const main = mine ? to : message.replyTo.length > 0 ? message.replyTo : from;
  const others = [...(mine ? [] : to), ...message.cc].filter(
    ({ address }, at, everyone) =>
      !same(address, own) &&
      !main.some((person) => same(person.address, address)) &&
      everyone.findIndex((person) => same(person.address, address)) === at,
  );
  return {
    to: peopleText(main),
    cc: all ? peopleText(others) : "",
    subject: prefixed("Re", subject),
  };
}

export const forwardSubject = (subject: string) => prefixed("Fwd", subject);

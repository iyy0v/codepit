// Codepit: what is in a mail server's answers, and what a search means to it.
import type {
  MailAttachment,
  MailFolder,
  MailOutgoing,
  MailPerson,
} from "@codepit/contracts/codepitMail";
import { convert } from "html-to-text";
import type { ListResponse, MessageStructureObject, SearchObject } from "imapflow";
import addressparser from "nodemailer/lib/addressparser";

const ROLES: Readonly<Record<string, NonNullable<MailFolder["role"]>>> = {
  "\\Inbox": "inbox",
  "\\Sent": "sent",
  "\\Drafts": "drafts",
  "\\Archive": "archive",
  "\\All": "all",
  "\\Junk": "junk",
  "\\Trash": "trash",
  "\\Flagged": "flagged",
};

export const mailFolders = (listed: ReadonlyArray<ListResponse>): ReadonlyArray<MailFolder> =>
  listed
    // Such a folder only holds others.
    .filter(({ flags }) => !flags.has("\\Noselect") && !flags.has("\\NonExistent"))
    .map(({ name, path, specialUse }) => ({
      path,
      name,
      role: path.toUpperCase() === "INBOX" ? "inbox" : (ROLES[specialUse ?? ""] ?? null),
    }));

export const mailPeople = (
  people: ReadonlyArray<{ name?: string | undefined; address?: string | undefined }> | undefined,
): ReadonlyArray<MailPerson> =>
  (people ?? []).flatMap(({ address = "", name = "" }) =>
    address === "" && name === "" ? [] : [{ name, address }],
  );

/** What is wrong with the addresses of an email to send, if anything. */
export function recipientProblem({ bcc, cc, to }: MailOutgoing): string | null {
  const everyone = [to, cc, bcc].flatMap((typed) => addressparser(typed, { flatten: true }));
  if (everyone.length === 0) return "Say who it is for.";
  const wrong = everyone.find(({ address }) => !/^[^\s@]+@[^\s@]+$/.test(address));
  return wrong === undefined ? null : `"${wrong.address || wrong.name}" isn't an email address.`;
}

/** Splits like a shell, so `subject:"two words"` stays together. */
const words = (text: string) =>
  [...text.matchAll(/(?:([a-z]+):)?(?:"([^"]*)"|(\S+))/gi)].map(([whole, key, quoted, plain]) => ({
    key: key?.toLowerCase() ?? "",
    value: quoted ?? plain ?? "",
    whole: whole.replaceAll('"', ""),
  }));

/** Null when there is nothing to search for. */
export function mailSearch(text: string): SearchObject | null {
  const search: SearchObject = {};
  const loose: Array<string> = [];
  for (const { key, value, whole } of words(text)) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
    if (key === "from" || key === "to" || key === "subject") search[key] = value;
    else if (key === "after" && day !== null) search.since = day;
    else if (key === "before" && day !== null) search.before = day;
    else if (key === "is" && value === "unread") search.seen = false;
    else if (key === "is" && value === "read") search.seen = true;
    else if (key === "is" && value === "flagged") search.flagged = true;
    else loose.push(whole);
  }
  if (loose.length > 0) search.text = loose.join(" ");
  return Object.keys(search).length === 0 ? null : search;
}

interface Bodies {
  readonly plain: ReadonlyArray<string>;
  readonly html: ReadonlyArray<string>;
  readonly attachments: ReadonlyArray<MailAttachment>;
}
const NONE: Bodies = { plain: [], html: [], attachments: [] };

/** Which parts are the message itself, and which came with it. */
export function mailBodies(node: MessageStructureObject | undefined): Bodies {
  if (node === undefined) return NONE;
  // A message that is one part has no number; servers know it as 1.
  const { childNodes, disposition, dispositionParameters, parameters, part = "1", size } = node;
  const type = node.type.toLowerCase();
  if (childNodes !== undefined && childNodes.length > 0 && type !== "message/rfc822") {
    const all = childNodes.map(mailBodies);
    return {
      plain: all.flatMap(({ plain }) => plain),
      html: all.flatMap(({ html }) => html),
      attachments: all.flatMap(({ attachments }) => attachments),
    };
  }
  const name = dispositionParameters?.filename ?? parameters?.name;
  if (disposition?.toLowerCase() !== "attachment" && name === undefined) {
    if (type === "text/plain") return { ...NONE, plain: [part] };
    if (type === "text/html") return { ...NONE, html: [part] };
  }
  const encoded = size ?? 0;
  return {
    ...NONE,
    attachments: [
      {
        part,
        name: name ?? (type === "message/rfc822" ? "message.eml" : type.replace("/", ".")),
        type,
        bytes: Math.round(node.encoding?.toLowerCase() === "base64" ? encoded * 0.73 : encoded),
      },
    ],
  };
}

/** Tracking links can be longer than the email. */
const LONG_LINK = /\[?https?:\/\/[^\]\s]{250,}\]?/g;

export const htmlText = (html: string): string =>
  convert(html, {
    wordwrap: false,
    formatters: {
      // Tables mostly lay a mail out, so cells only need something between them.
      cell: (element, walk, builder) => {
        walk(element.children, builder);
        builder.addInline(" ");
      },
    },
    selectors: [
      { selector: "img", format: "skip" },
      { selector: "td", format: "cell" },
      { selector: "th", format: "cell" },
      { selector: "a", options: { hideLinkHrefIfSameAsText: true, ignoreHref: false } },
      ...["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({
        selector,
        options: { uppercase: false },
      })),
    ],
  })
    .replace(LONG_LINK, "[long link]")
    // Invisible filler that senders put after the preview line.
    .replace(/(?:[\u00ad\u034f\u200b\u200c\u2007\ufeff][ \u00a0]*){3,}/g, "")
    .replace(/[ \t\u00a0]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

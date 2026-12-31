// Codepit: talks to mail servers, IMAP to read and SMTP to send. Knows nothing of who may do what.
import {
  MAIL_FILES_BYTES,
  type MailAnswer,
  type MailCall,
  type MailFolder,
  type MailOutgoing,
  type MailRef,
  type MailServer,
  type MailSummary,
} from "@codepit/contracts/codepitMail";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type { FetchMessageObject, FetchQueryObject, ImapFlow, SearchObject } from "imapflow";

import { htmlText, mailBodies, mailFolders, mailPeople, mailSearch } from "./mailParts.ts";

export class MailTransportError extends Schema.TaggedError<MailTransportError>()(
  "MailTransportError",
  {
    /** For the user, with the server's own words where it has any. */
    detail: Schema.String,
    /** The server didn't take the sign-in, so asking again only locks the account. */
    refused: Schema.Boolean,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

const isTransportError = Schema.is(MailTransportError);

export interface MailLogin {
  readonly name: string;
  readonly address: string;
  readonly username: string;
  readonly password: string;
  readonly imap: MailServer;
  readonly smtp: MailServer;
}

/** How far the user has looked at the inbox. A new `validity` numbers its messages anew. */
export interface MailSeen {
  readonly validity: string;
  readonly uidNext: number;
}
export interface MailInbox extends MailSeen {
  readonly exists: number;
  readonly unread: number;
  readonly fresh: number;
}

/** Which conversation a message belongs to, in the words of its headers. */
export interface MailThread {
  readonly messageId: string;
  readonly references: ReadonlyArray<string>;
}

/** A file as it is sent. */
export interface MailFileContent {
  readonly name: string;
  readonly type: string;
  readonly content: Uint8Array;
}

export interface MailSession {
  readonly inbox: (seen: MailSeen | null) => Effect.Effect<MailInbox, MailTransportError>;
  readonly call: (
    call: Exclude<MailCall, { op: "send" }>,
  ) => Effect.Effect<MailAnswer, MailTransportError>;
  readonly thread: (ref: MailRef) => Effect.Effect<MailThread, MailTransportError>;
  /** A file that came with a message. Fails when it is larger than `most` bytes. */
  readonly file: (
    ref: MailRef,
    part: string,
    most: number,
  ) => Effect.Effect<Omit<MailFileContent, "name">, MailTransportError>;
  /** Files a sent message, and marks the one it answers. */
  readonly filed: (
    raw: Uint8Array,
    reply: MailRef | null,
  ) => Effect.Effect<void, MailTransportError>;
  /** Something in the inbox changed. Ends, or fails, with the connection. */
  readonly changes: Stream.Stream<void, MailTransportError>;
}

export interface MailSent {
  readonly raw: Uint8Array;
  /** Addresses the server didn't take, though it took others. */
  readonly rejected: ReadonlyArray<string>;
}

export class MailTransport extends Context.Service<
  MailTransport,
  {
    /** Connects to the inbox and stays connected as long as the scope. */
    readonly open: (
      login: MailLogin,
    ) => Effect.Effect<MailSession, MailTransportError, Scope.Scope>;
    /** Signs in to the outgoing server, without sending. */
    readonly check: (login: MailLogin) => Effect.Effect<void, MailTransportError>;
    readonly send: (
      login: MailLogin,
      mail: MailOutgoing,
      files: ReadonlyArray<MailFileContent>,
      thread: MailThread | null,
    ) => Effect.Effect<MailSent, MailTransportError>;
  }
>()("codepit/codepit/mail/MailTransport") {}

/** Past this a message is cut: nobody reads it, and it would hold up everything else. */
const BODY_BYTES = 1_000_000;
const ATTACHMENT_BYTES = 10 * 1024 * 1024;
const CONVERSATION = 50;
const PATIENCE = "60 seconds";
/** For whole files, which a slow connection needs a while for. */
const FILE_PATIENCE = "10 minutes";
const megabytes = (bytes: number) => Math.floor(bytes / 1024 / 1024);
export const TOO_LARGE = `The files are larger than ${megabytes(MAIL_FILES_BYTES)} MB together, which is more than an email can carry.`;

const isLoopback = ({ host }: MailServer) => /^(localhost|127(\.\d+){3}|::1)$/i.test(host);
/** Programs such as Proton Mail Bridge serve this machine alone, with a certificate they made. */
const tlsOf = (server: MailServer) => ({ rejectUnauthorized: !isLoopback(server) });

const failed = (detail: string) => new MailTransportError({ detail, refused: false });

interface LibraryError {
  readonly message?: string;
  readonly code?: string;
  readonly authenticationFailed?: boolean;
  readonly responseText?: string;
  readonly response?: unknown;
}
function explain(server: MailServer | null, cause: unknown): MailTransportError {
  if (isTransportError(cause)) return cause;
  const { authenticationFailed, code, message, response, responseText } = cause as LibraryError;
  const said = (responseText ?? (typeof response === "string" ? response : ""))
    .trim()
    .slice(0, 300);
  if (authenticationFailed === true || code === "EAUTH") {
    return new MailTransportError({
      detail: `The mail server refused the sign-in. Check the user name and password; many providers want an app password.${said === "" ? "" : ` It said: ${said}`}`,
      refused: true,
      cause,
    });
  }
  const limit = /^Message size larger than allowed (\d+)/.exec(message ?? "")?.[1];
  const tooLarge = limit === undefined ? null : Number(limit);
  const place = server === null ? "the mail server" : `${server.host}:${server.port}`;
  const about =
    code === "ENOTFOUND" || code === "EDNS"
      ? `There is no server called ${server?.host ?? "that"}.`
      : code === "ECONNREFUSED"
        ? `Nothing answers at ${place}.`
        : code === "ETIMEDOUT" || code === "ETIMEOUT" || code === "CONNECT_TIMEOUT"
          ? `${place} didn't answer in time.`
          : /wrong version number/i.test(message ?? "")
            ? `${place} doesn't use TLS from the start. Try STARTTLS, or another port.`
            : tooLarge !== null
              ? `${server?.host ?? "The mail server"} takes emails of up to ${megabytes(tooLarge)} MB. Files grow by a third on the way.`
              : `${place}: ${said || message || "the connection ended."}`;
  return new MailTransportError({ detail: about, refused: false, cause });
}

const attempt = <A>(server: MailServer | null, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => explain(server, cause) });

const SUMMARY: FetchQueryObject = {
  uid: true,
  envelope: true,
  flags: true,
  internalDate: true,
  bodyStructure: true,
};
const time = (date: Date | string | undefined) =>
  typeof date === "string" ? Date.parse(date) : (date?.getTime() ?? Number.NaN);

function summaryOf(folder: string, message: FetchMessageObject): MailSummary {
  const { envelope, flags } = message;
  return {
    folder,
    uid: message.uid,
    from: mailPeople(envelope?.from),
    to: mailPeople(envelope?.to),
    subject: envelope?.subject ?? "",
    at: time(message.internalDate) || time(envelope?.date) || 0,
    seen: flags?.has("\\Seen") ?? false,
    flagged: flags?.has("\\Flagged") ?? false,
    answered: flags?.has("\\Answered") ?? false,
    attachments: mailBodies(message.bodyStructure).attachments.length > 0,
  };
}

const gone = () => failed("This message isn't in that folder anymore.");

/** Works in a folder; nothing else on this connection does meanwhile. */
async function within<A>(client: ImapFlow, folder: string, work: () => Promise<A>): Promise<A> {
  const lock = await client.getMailboxLock(folder);
  try {
    return await work();
  } finally {
    lock.release();
  }
}

async function readPart(client: ImapFlow, uid: number, part: string, maxBytes: number) {
  const { content } = await client.download(String(uid), part, { uid: true, maxBytes });
  const chunks: Array<Buffer> = [];
  for await (const chunk of content ?? []) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Byte for byte, unlike the text of a message. */
async function readFile(client: ImapFlow, uid: number, part: string, most: number) {
  const { content, meta } = await client.download(String(uid), part, {
    uid: true,
    maxBytes: most + 1,
    decodeText: false,
  });
  if (content === undefined) throw gone();
  const chunks: Array<Buffer> = [];
  for await (const chunk of content) chunks.push(chunk as Buffer);
  const bytes = Buffer.concat(chunks);
  if (bytes.length > most) return null;
  const type = meta.contentType ?? "application/octet-stream";
  return {
    content: bytes,
    type: meta.charset === undefined ? type : `${type}; charset=${meta.charset}`,
  };
}

async function readMessage(client: ImapFlow, { folder, uid }: MailRef): Promise<MailAnswer> {
  const message = await client.fetchOne(String(uid), SUMMARY, { uid: true });
  if (message === false) throw gone();
  const { attachments, html, plain } = mailBodies(message.bodyStructure);
  let cut = false;
  const textOf = async (parts: ReadonlyArray<string>) => {
    const texts: Array<string> = [];
    for (const part of parts) {
      const bytes = await readPart(client, uid, part, BODY_BYTES);
      cut ||= bytes.length >= BODY_BYTES;
      texts.push(bytes.toString("utf8"));
    }
    return texts.join("\n");
  };
  const markup = html.length === 0 ? null : await textOf(html);
  const text = (await textOf(plain)).replaceAll("\r\n", "\n");
  const { envelope } = message;
  return {
    op: "message",
    message: {
      summary: summaryOf(folder, message),
      cc: mailPeople(envelope?.cc),
      replyTo: mailPeople(envelope?.replyTo),
      text: text.trim() === "" && markup !== null ? htmlText(markup) : text,
      html: markup,
      cut,
      attachments,
    },
  };
}

async function threadOf(client: ImapFlow, { uid }: MailRef): Promise<MailThread> {
  const message = await client.fetchOne(
    String(uid),
    { uid: true, envelope: true, headers: ["references", "in-reply-to"] },
    { uid: true },
  );
  if (message === false) throw gone();
  const headers = (message.headers?.toString("utf8") ?? "").replace(/\r?\n[ \t]+/g, " ");
  const idsIn = (header: RegExp) =>
    [...(header.exec(headers)?.[1] ?? "").matchAll(/<[^<>\s]+>/g)].map(String);
  return {
    messageId: message.envelope?.messageId ?? "",
    // Oldest first, whichever order the headers themselves come in.
    references: [...new Set([...idsIn(/^references:(.*)$/im), ...idsIn(/^in-reply-to:(.*)$/im)])],
  };
}

function connected(client: ImapFlow, login: MailLogin) {
  let known: ReadonlyArray<MailFolder> | null = null;
  const folders = async (fresh: boolean) => {
    if (known === null || fresh) known = mailFolders(await client.list());
    return known;
  };
  const withRole = async (role: MailFolder["role"]) =>
    (await folders(false)).find((folder) => folder.role === role)?.path ?? null;

  const newestFirst = (messages: ReadonlyArray<MailSummary>) =>
    messages.toSorted((a, b) => b.uid - a.uid);

  const list = async ({
    folder,
    limit,
    offset,
    search,
  }: Extract<MailCall, { op: "list" }>): Promise<MailAnswer> => {
    const query = mailSearch(search);
    let found: ReadonlyArray<FetchMessageObject>;
    let left: number;
    if (query === null) {
      const top = (client.mailbox === false ? 0 : client.mailbox.exists) - offset;
      left = top - limit;
      found = top < 1 ? [] : await client.fetchAll(`${Math.max(1, left + 1)}:${top}`, SUMMARY);
    } else {
      const uids = ((await client.search(query, { uid: true })) || []).toSorted((a, b) => b - a);
      const page = uids.slice(offset, offset + limit);
      left = uids.length - offset - limit;
      found = page.length === 0 ? [] : await client.fetchAll(page, SUMMARY, { uid: true });
    }
    return {
      op: "messages",
      messages: newestFirst(found.map((message) => summaryOf(folder, message))),
      more: left > 0,
    };
  };

  const conversation = async (ref: MailRef): Promise<MailAnswer> => {
    const { messageId, references } = await within(client, ref.folder, () => threadOf(client, ref));
    const root = references[0] ?? messageId;
    const query: SearchObject = {
      or: ["message-id", "references", "in-reply-to"].map((name) => ({ header: { [name]: root } })),
    };
    const all = await withRole("all");
    const places = new Set(all === null ? ["INBOX", await withRole("sent"), ref.folder] : [all]);
    const messages = new Map<string, MailSummary>();
    for (const folder of places) {
      if (folder === null || root === "") continue;
      await within(client, folder, async () => {
        const uids = (await client.search(query, { uid: true })) || [];
        if (uids.length === 0) return;
        const page = uids.toSorted((a, b) => b - a).slice(0, CONVERSATION);
        for (const message of await client.fetchAll(page, SUMMARY, { uid: true })) {
          const id = message.envelope?.messageId ?? `${folder} ${message.uid}`;
          if (!messages.has(id)) messages.set(id, summaryOf(folder, message));
        }
      });
    }
    if (messages.size === 0) {
      await within(client, ref.folder, async () => {
        const alone = await client.fetchOne(String(ref.uid), SUMMARY, { uid: true });
        if (alone !== false) messages.set("", summaryOf(ref.folder, alone));
      });
    }
    return {
      op: "messages",
      messages: [...messages.values()].toSorted((a, b) => a.at - b.at).slice(-CONVERSATION),
      more: false,
    };
  };

  const move = async ({ folder, to, uid }: Extract<MailCall, { op: "move" }>) => {
    // Gmail has no archive: its mail stays under "All Mail".
    const target =
      to === "archive"
        ? ((await withRole("archive")) ?? (await withRole("all")))
        : await withRole(to);
    if (target === null) {
      throw failed(
        `This account has no ${to === "trash" ? "trash" : to} folder that Codepit can recognise.`,
      );
    }
    const moved = await within(client, folder, () =>
      client.messageMove(String(uid), target, { uid: true }),
    );
    if (moved === false) throw gone();
  };

  const mark = ({ flagged, folder, seen, uid }: Extract<MailCall, { op: "mark" }>) =>
    within(client, folder, async () => {
      const set = async (flag: string, on: boolean) =>
        on
          ? client.messageFlagsAdd(String(uid), [flag], { uid: true })
          : client.messageFlagsRemove(String(uid), [flag], { uid: true });
      if (seen !== undefined) await set("\\Seen", seen);
      if (flagged !== undefined) await set("\\Flagged", flagged);
    });

  const attachment = async ({
    folder,
    part,
    uid,
  }: Extract<MailCall, { op: "attachment" }>): Promise<MailAnswer> =>
    within(client, folder, async () => {
      const file = await readFile(client, uid, part, ATTACHMENT_BYTES);
      if (file === null) {
        throw failed("This attachment is larger than 10 MB. Open it in your mail app.");
      }
      return { op: "attachment", base64: file.content.toString("base64") };
    });

  return {
    async call(call: Exclude<MailCall, { op: "send" }>): Promise<MailAnswer> {
      switch (call.op) {
        case "folders":
          return { op: "folders", folders: await folders(true) };
        case "list":
          return within(client, call.folder, () => list(call));
        case "read":
          return within(client, call.folder, () => readMessage(client, call));
        case "conversation":
          return conversation(call);
        case "attachment":
          return attachment(call);
        case "mark":
          await mark(call);
          return { op: "done" };
        case "move":
          await move(call);
          return { op: "done" };
      }
    },
    inbox: (seen: MailSeen | null): Promise<MailInbox> =>
      within(client, "INBOX", async () => {
        const status = await client.status("INBOX", {
          messages: true,
          uidNext: true,
          uidValidity: true,
          unseen: true,
        });
        if (status === false) throw failed("The mail server doesn't show the inbox.");
        const validity = String(status.uidValidity ?? "");
        const uidNext = status.uidNext ?? 1;
        const isNew = seen !== null && seen.validity === validity && seen.uidNext < uidNext;
        const fresh = isNew
          ? (await client.search({ uid: `${seen.uidNext}:*`, seen: false }, { uid: true })) || []
          : [];
        return {
          validity,
          uidNext,
          exists: status.messages ?? 0,
          unread: status.unseen ?? 0,
          // `n:*` always has the last message, however old it is.
          fresh: fresh.filter((uid) => seen !== null && uid >= seen.uidNext).length,
        };
      }),
    thread: (ref: MailRef) => within(client, ref.folder, () => threadOf(client, ref)),
    file: ({ folder, uid }: MailRef, part: string, most: number) =>
      within(client, folder, async () => {
        const file = await readFile(client, uid, part, most);
        if (file === null) throw failed(TOO_LARGE);
        return file;
      }),
    async filed(raw: Uint8Array, reply: MailRef | null) {
      if (reply !== null) {
        await within(client, reply.folder, () =>
          client.messageFlagsAdd(String(reply.uid), ["\\Answered"], { uid: true }),
        );
      }
      // Gmail files what it sends by itself.
      const sent = client.capabilities.has("X-GM-EXT-1") ? null : await withRole("sent");
      if (sent !== null) await client.append(sent, raw, ["\\Seen"]);
    },
    /** Servers only tell about the folder that is open. */
    async watchInbox() {
      if (client.mailbox === false || client.mailbox.path !== "INBOX") {
        await within(client, "INBOX", async () => undefined);
      }
    },
    login,
  };
}

const open: MailTransport["Service"]["open"] = Effect.fn("MailTransport.open")(function* (login) {
  const { ImapFlow: Client } = yield* Effect.promise(() => import("imapflow"));
  const { imap } = login;
  const client = new Client({
    host: imap.host,
    port: imap.port,
    secure: imap.security === "tls",
    doSTARTTLS: imap.security === "starttls",
    auth: { user: login.username, pass: login.password },
    tls: tlsOf(imap),
    logger: false,
    clientInfo: { name: "Codepit" },
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    // Some networks forget a quiet connection without telling either side.
    maxIdleTime: 4 * 60_000,
  });
  const ended = yield* Deferred.make<never, MailTransportError>();
  const changes = yield* Queue.sliding<void>(1);
  const end = (cause: unknown) => {
    Deferred.doneUnsafe(ended, Exit.fail(explain(imap, cause)));
  };
  client.on("error", end);
  client.on("close", () => end(failed("The mail server ended the connection.")));
  const changed = () => {
    Queue.offerUnsafe(changes, undefined);
  };
  for (const event of ["exists", "expunge", "flags"]) client.on(event, changed);
  yield* Effect.addFinalizer(() => Effect.sync(() => client.close()));

  yield* attempt(imap, async () => {
    await client.connect();
    await within(client, "INBOX", async () => undefined);
  }).pipe(
    Effect.timeoutOrElse({
      duration: PATIENCE,
      orElse: () => Effect.fail(failed(`${imap.host} didn't answer in time.`)),
    }),
  );

  const session = connected(client, login);
  const perform = <A>(
    run: () => Promise<A>,
    touches: boolean,
    patience: Duration.Input = PATIENCE,
  ) =>
    attempt(imap, run).pipe(
      Effect.timeoutOrElse({
        duration: patience,
        // Whatever it still waits for would hold up all that comes after it.
        orElse: () =>
          Effect.sync(() => client.close()).pipe(
            Effect.andThen(Effect.fail(failed("The mail server didn't answer in time."))),
          ),
      }),
      Effect.ensuring(
        attempt(imap, () => session.watchInbox()).pipe(
          Effect.ignore,
          Effect.andThen(touches ? Effect.sync(changed) : Effect.void),
          Effect.forkDetach,
        ),
      ),
    );
  return {
    inbox: (seen) => perform(() => session.inbox(seen), false),
    call: (call) => perform(() => session.call(call), call.op === "mark" || call.op === "move"),
    thread: (ref) => perform(() => session.thread(ref), false),
    file: (ref, part, most) => perform(() => session.file(ref, part, most), false, FILE_PATIENCE),
    filed: (raw, reply) => perform(() => session.filed(raw, reply), true, FILE_PATIENCE),
    changes: Stream.fromQueue(changes).pipe(Stream.interruptWhen(Deferred.await(ended))),
  } satisfies MailSession;
});

const outgoing = Effect.fn("MailTransport.outgoing")(function* (login: MailLogin) {
  const { createTransport } = yield* Effect.promise(() => import("nodemailer"));
  const { smtp } = login;
  return yield* Effect.acquireRelease(
    Effect.sync(() =>
      createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.security === "tls",
        requireTLS: smtp.security === "starttls",
        ignoreTLS: smtp.security === "none",
        auth: { user: login.username, pass: login.password },
        tls: tlsOf(smtp),
        connectionTimeout: 20_000,
        greetingTimeout: 20_000,
        socketTimeout: 60_000,
      }),
    ),
    (transport) => Effect.sync(() => transport.close()),
  );
});

const check: MailTransport["Service"]["check"] = Effect.fn("MailTransport.check")(function* (
  login,
) {
  const transport = yield* outgoing(login);
  yield* attempt(login.smtp, () => transport.verify());
}, Effect.scoped);

const send: MailTransport["Service"]["send"] = Effect.fn("MailTransport.send")(function* (
  login,
  mail,
  files,
  thread,
) {
  const transport = yield* outgoing(login);
  const { default: Composer } = yield* Effect.promise(() => import("nodemailer/lib/mail-composer"));
  return yield* attempt(login.smtp, async () => {
    const message = new Composer({
      from: { name: login.name, address: login.address },
      to: mail.to,
      cc: mail.cc,
      bcc: mail.bcc,
      subject: mail.subject,
      text: mail.text,
      attachments: files.map(({ content, name, type }) => ({
        filename: name,
        content: Buffer.from(content),
        contentType: type,
        contentDisposition: "attachment",
      })),
      ...(thread === null || thread.messageId === ""
        ? {}
        : { inReplyTo: thread.messageId, references: [...thread.references, thread.messageId] }),
    }).compile();
    // Built once, so what is filed is what was sent.
    const raw = await message.build();
    // With its size, a server that wouldn't take it says so before all of it is on its way.
    const envelope = { ...message.getEnvelope(), size: raw.length };
    const { rejected } = await transport.sendMail({ envelope, raw });
    return { raw, rejected: rejected.map(String) };
  });
}, Effect.scoped);

export const layer = Layer.succeed(MailTransport, { open, check, send });

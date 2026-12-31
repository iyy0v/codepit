// Codepit: the user's email accounts, which folders use them, and what agents may do with them.
// Mail stays on its server; only the accounts are kept here, and passwords never reach a client.
import { CodepitHostError } from "@codepit/contracts/codepit";
import {
  MAIL_FILES_BYTES,
  type MailAccount,
  type MailActInput,
  MailAgentAccess,
  type MailAgentRequest,
  type MailAnswer,
  type MailCallInput,
  mailAccountOf,
  type MailFile,
  type MailOutgoing,
  type MailReadCall,
  type MailSaveInput,
  type MailSaveResult,
  MailServer,
  type MailState,
} from "@codepit/contracts/codepitMail";
import { writeFileStringAtomically } from "@codepit/shared/atomicWrite";
import { answerTo } from "@codepit/shared/mail";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { recipientProblem } from "./mail/mailParts.ts";
import * as MailTransport from "./mail/MailTransport.ts";

const StoredAccount = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  address: Schema.String,
  username: Schema.String,
  imap: MailServer,
  smtp: MailServer,
  agents: MailAgentAccess,
  /** Switched off by hand, so it stays off after a restart. */
  off: Schema.Boolean,
  /** How far the user has looked at the inbox; null until it was first reached. */
  seen: Schema.NullOr(Schema.Struct({ validity: Schema.String, uidNext: Schema.Int })),
});
type StoredAccount = typeof StoredAccount.Type;
const Stored = Schema.Struct({
  accounts: Schema.Array(StoredAccount),
  defaultAccountId: Schema.NullOr(Schema.String),
  folders: Schema.Array(
    Schema.Struct({ path: Schema.String, accountId: Schema.NullOr(Schema.String) }),
  ),
});
type Stored = typeof Stored.Type;
const StoredJson = Schema.fromJsonString(Stored);
const decodeStored = Schema.decodeEffect(StoredJson);
const encodeStored = Schema.encodeEffect(StoredJson);
const NOTHING: Stored = { accounts: [], defaultAccountId: null, folders: [] };

interface Live extends Pick<MailAccount, "status" | "detail" | "requests"> {
  readonly inbox: MailTransport.MailInbox | null;
}
const OFF: Live = { status: "off", detail: null, inbox: null, requests: [] };

/** An agent's tool call can't wait longer than this for the user. */
const APPROVAL_PATIENCE = "50 seconds";
/** How long a call waits for an account that is just connecting. */
const CONNECT_PATIENCE = "20 seconds";
const RETRY_FIRST = Duration.seconds(5);
const RETRY_LONGEST = Duration.minutes(5);

const isHostError = Schema.is(CodepitHostError);
const isTransportError = Schema.is(MailTransport.MailTransportError);
const failWith = (operation: string, detail: string) => new CodepitHostError({ operation, detail });
const problem = (operation: string) => (cause: unknown) =>
  isHostError(cause)
    ? cause
    : failWith(operation, cause instanceof Error ? cause.message : String(cause));

export type AgentSend =
  /** `edited`: the user changed it first. `rejected`: addresses the server didn't take. */
  | {
      readonly kind: "sent";
      readonly edited: boolean;
      readonly rejected: ReadonlyArray<string>;
    }
  | { readonly kind: "waiting"; readonly requestId: string }
  | { readonly kind: "refused" };

export class Mail extends Context.Service<
  Mail,
  {
    readonly watch: Stream.Stream<MailState>;
    /** Signs in to both servers first; nothing is saved when one refuses. */
    readonly save: (input: MailSaveInput) => Effect.Effect<MailSaveResult, CodepitHostError>;
    readonly act: (input: MailActInput) => Effect.Effect<Record<string, never>, CodepitHostError>;
    readonly call: (input: MailCallInput) => Effect.Effect<MailAnswer, CodepitHostError>;
    /**
     * For agents. `folders` are those of the asking thread, its worktree first: they decide the
     * account, and an agent never reaches another one.
     */
    readonly agents: {
      readonly account: (
        folders: ReadonlyArray<string>,
      ) => Effect.Effect<MailAccount, CodepitHostError>;
      readonly read: (
        folders: ReadonlyArray<string>,
        call: MailReadCall,
      ) => Effect.Effect<MailAnswer, CodepitHostError>;
      readonly send: (input: {
        readonly folders: ReadonlyArray<string>;
        /** Without files: only the user adds those. */
        readonly mail: Omit<MailOutgoing, "files">;
        readonly reason: string;
        /** Who asks; nobody else can read the result. */
        readonly owner: string;
      }) => Effect.Effect<AgentSend, CodepitHostError>;
      readonly result: (
        requestId: string,
        owner: string,
      ) => Effect.Effect<AgentSend, CodepitHostError>;
    };
  }
>()("codepit/codepit/Mail") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const transport = yield* MailTransport.MailTransport;
  const layerScope = yield* Effect.scope;
  const storePath = path.join(config.stateDir, "codepit-mail.json");
  const secretName = (id: string) => `mail-${id}`;

  const settings = yield* SubscriptionRef.make(
    yield* fileSystem.readFileString(storePath).pipe(
      Effect.flatMap(decodeStored),
      Effect.catch((error) =>
        (error._tag === "PlatformError" && error.reason._tag === "NotFound"
          ? Effect.void
          : Effect.logWarning("Could not read the email settings", { cause: error })
        ).pipe(Effect.as(NOTHING)),
      ),
    ),
  );
  const live = yield* SubscriptionRef.make<ReadonlyMap<string, Live>>(new Map());
  const writes = yield* Semaphore.make(1);
  const sessions = new Map<string, MailTransport.MailSession>();
  const connections = new Map<string, Fiber.Fiber<void>>();

  const change = (id: string, patch: (before: Live) => Partial<Live>) =>
    SubscriptionRef.update(live, (all) => {
      const before = all.get(id) ?? OFF;
      return new Map(all).set(id, { ...before, ...patch(before) });
    });
  const update = (next: (before: Stored) => Stored) =>
    writes.withPermit(
      Effect.gen(function* () {
        const value = next(yield* SubscriptionRef.get(settings));
        yield* writeFileStringAtomically({
          filePath: storePath,
          contents: yield* encodeStored(value),
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        );
        yield* SubscriptionRef.set(settings, value);
      }),
    );
  const updateAccount = (id: string, patch: Partial<StoredAccount>) =>
    update((before) => ({
      ...before,
      accounts: before.accounts.map((each) => (each.id === id ? { ...each, ...patch } : each)),
    }));
  const known = Effect.fnUntraced(function* (id: string) {
    const { accounts } = yield* SubscriptionRef.get(settings);
    const found = accounts.find((account) => account.id === id);
    return found ?? (yield* failWith("use the email account", "This account was removed."));
  });

  const forClient = (
    { off: _off, seen: _seen, ...account }: StoredAccount,
    all: ReadonlyMap<string, Live>,
  ): MailAccount => {
    const { inbox, ...state } = all.get(account.id) ?? OFF;
    return {
      ...account,
      ...state,
      unread: inbox?.unread ?? 0,
      fresh: inbox?.fresh ?? 0,
      inbox:
        inbox === null ? "" : `${inbox.validity}.${inbox.uidNext}.${inbox.exists}.${inbox.unread}`,
    };
  };
  const read = Effect.gen(function* () {
    const { accounts, defaultAccountId, folders } = yield* SubscriptionRef.get(settings);
    const all = yield* SubscriptionRef.get(live);
    return {
      accounts: accounts.map((account) => forClient(account, all)),
      defaultAccountId,
      folders,
    };
  });
  const watch = Stream.merge(
    SubscriptionRef.changes(settings).pipe(Stream.as(undefined)),
    SubscriptionRef.changes(live).pipe(Stream.as(undefined)),
  ).pipe(Stream.mapEffect(() => read));

  const savedPassword = Effect.fnUntraced(function* (id: string) {
    const saved = yield* secrets.get(secretName(id));
    if (Option.isNone(saved)) {
      return yield* new MailTransport.MailTransportError({
        detail: "Its password is gone. Edit the account and type it again.",
        refused: true,
      });
    }
    return new TextDecoder().decode(saved.value);
  });
  const loginOf = Effect.fnUntraced(function* (id: string) {
    const account = yield* known(id);
    return { ...account, password: yield* savedPassword(id) } satisfies MailTransport.MailLogin;
  });

  const refresh = Effect.fn("Mail.refresh")(function* (
    id: string,
    session: MailTransport.MailSession,
  ) {
    const { seen } = yield* known(id);
    const inbox = yield* session.inbox(seen);
    // What was there before the account was added isn't new.
    if (seen === null || seen.validity !== inbox.validity) {
      yield* updateAccount(id, { seen: { validity: inbox.validity, uidNext: inbox.uidNext } });
    }
    yield* change(id, () => ({ status: "on", detail: null, inbox }));
  });

  /** Stays connected until it can't. */
  const follow = Effect.fn("Mail.follow")(function* (id: string) {
    const session = yield* transport.open(yield* loginOf(id));
    yield* Effect.addFinalizer(() => Effect.sync(() => sessions.delete(id)));
    sessions.set(id, session);
    yield* refresh(id, session);
    yield* session.changes.pipe(Stream.runForEach(() => refresh(id, session)));
  }, Effect.scoped);

  const keepConnected = Effect.fn("Mail.keepConnected")(function* (id: string) {
    let wait = RETRY_FIRST;
    while (true) {
      const failure = yield* follow(id).pipe(
        Effect.match({ onFailure: (error) => error, onSuccess: () => null }),
      );
      // It worked in between, so this is a new problem.
      if ((yield* SubscriptionRef.get(live)).get(id)?.status === "on") wait = RETRY_FIRST;
      const refused = isTransportError(failure) && failure.refused;
      const detail =
        failure === null
          ? "The mail server ended the connection."
          : problem("connect")(failure).detail;
      yield* change(id, () => ({
        status: "failed",
        detail: refused ? detail : `${detail} Trying again soon.`,
        inbox: null,
      }));
      if (refused) return;
      yield* Effect.sleep(wait);
      wait = Duration.min(Duration.times(wait, 2), RETRY_LONGEST);
    }
  });

  const disconnect = Effect.fn("Mail.disconnect")(function* (id: string) {
    const running = connections.get(id);
    connections.delete(id);
    if (running !== undefined) yield* Fiber.interrupt(running);
    yield* change(id, () => ({ status: "off", detail: null, inbox: null }));
  });
  const connect = Effect.fn("Mail.connect")(function* (id: string) {
    yield* disconnect(id);
    yield* change(id, () => ({ status: "connecting" }));
    connections.set(id, yield* Effect.forkIn(keepConnected(id), layerScope));
  });

  const sessionOf = Effect.fnUntraced(function* (id: string) {
    const { address } = yield* known(id);
    const state = yield* SubscriptionRef.changes(live).pipe(
      Stream.map((all) => all.get(id) ?? OFF),
      Stream.filter(({ status }) => status !== "connecting"),
      Stream.runHead,
      Effect.timeoutOption(CONNECT_PATIENCE),
      Effect.map(Option.flatten),
    );
    const session = sessions.get(id);
    if (Option.isNone(state) || state.value.status !== "on" || session === undefined) {
      const why = Option.getOrNull(state)?.detail;
      return yield* failWith(
        "use the email account",
        `${address} isn't connected.${why == null ? "" : ` ${why}`}`,
      );
    }
    return session;
  });

  const uploaded = Effect.fnUntraced(function* (attachmentId: string, most: number) {
    // Files of chats are stored next to it, and aren't anybody's to send.
    const at =
      parseThreadSegmentFromAttachmentId(attachmentId) === PENDING_ATTACHMENT_THREAD_SEGMENT
        ? resolveAttachmentPathById({ attachmentsDir: config.attachmentsDir, attachmentId })
        : null;
    if (at === null) {
      return yield* failWith("attach the file", "Its upload expired. Attach it again.");
    }
    if (Number((yield* fileSystem.stat(at)).size) > most) {
      return yield* failWith("attach the file", MailTransport.TOO_LARGE);
    }
    return yield* fileSystem.readFile(at);
  });
  const contentOf = Effect.fnUntraced(
    function* (session: MailTransport.MailSession, file: MailFile, most: number) {
      const { name } = file;
      if (file.kind === "received")
        return { name, ...(yield* session.file(file, file.part, most)) };
      return { name, type: file.type, content: yield* uploaded(file.id, most) };
    },
    (effect, _session, { name }) =>
      effect.pipe(
        Effect.mapError((cause) =>
          failWith("send the email", `Could not attach ${name}. ${problem("")(cause).detail}`),
        ),
      ),
  );
  const contentsOf = Effect.fn("Mail.contentsOf")(function* (
    session: MailTransport.MailSession,
    files: ReadonlyArray<MailFile>,
  ) {
    const contents: Array<MailTransport.MailFileContent> = [];
    let left = MAIL_FILES_BYTES;
    for (const file of files) {
      const found = yield* contentOf(session, file, left);
      left -= found.content.byteLength;
      contents.push(found);
    }
    return contents;
  });

  const sendMail = Effect.fn("Mail.sendMail")(function* (id: string, mail: MailOutgoing) {
    const wrong = recipientProblem(mail);
    if (wrong !== null) return yield* failWith("send the email", wrong);
    const session = yield* sessionOf(id);
    const thread = mail.reply === null ? null : yield* session.thread(mail.reply);
    const files = yield* contentsOf(session, mail.files);
    const { raw, rejected } = yield* transport.send(yield* loginOf(id), mail, files, thread);
    // It is out: a failure from here on must not look like it wasn't, or it gets sent twice.
    yield* session.filed(raw, mail.reply).pipe(
      Effect.catch((cause) => Effect.logWarning("Could not file a sent email", { cause })),
      Effect.forkIn(layerScope),
    );
    return rejected;
  });

  const call: Mail["Service"]["call"] = Effect.fn("Mail.call")(
    function* ({ call: asked, id }) {
      if (asked.op === "send") {
        return { op: "sent" as const, rejected: yield* sendMail(id, asked.mail) };
      }
      return yield* (yield* sessionOf(id)).call(asked);
    },
    Effect.mapError(problem("use the email account")),
  );

  const isOnThisMachine = (host: string) => /^(localhost|127(\.\d+){3}|::1)$/i.test(host);
  const save: Mail["Service"]["save"] = Effect.fn("Mail.save")(
    function* (input) {
      const before = input.id === null ? null : yield* known(input.id);
      const id = before?.id ?? (yield* random.uuidV4());
      const { imap, smtp } = input;
      const open = [imap, smtp].find(
        ({ host, security }) => security === "none" && !isOnThisMachine(host),
      );
      if (open !== undefined) {
        return yield* failWith(
          "save the account",
          `Without encryption anyone on the way could read your password and mail. ${open.host} needs TLS or STARTTLS.`,
        );
      }
      // Another mailbox has other messages, and nobody let agents read those.
      const same = before?.username === input.username.trim() && before.imap.host === imap.host;
      const account: StoredAccount = {
        id,
        name: input.name.trim(),
        address: input.address.trim(),
        username: input.username.trim(),
        imap,
        smtp,
        agents: same ? before.agents : "off",
        off: false,
        seen: same ? before.seen : null,
      };
      const password =
        input.password === null ? yield* savedPassword(id) : Redacted.value(input.password);
      const login: MailTransport.MailLogin = { ...account, password };
      yield* Effect.all([transport.open(login).pipe(Effect.scoped), transport.check(login)], {
        concurrency: "unbounded",
        discard: true,
      });
      yield* secrets.set(secretName(id), new TextEncoder().encode(password));
      yield* update((all) => ({
        ...all,
        accounts:
          before === null
            ? [...all.accounts, account]
            : all.accounts.map((each) => (each.id === id ? account : each)),
        defaultAccountId: all.accounts.length === 0 ? id : all.defaultAccountId,
      }));
      yield* connect(id);
      return { id };
    },
    Effect.mapError(problem("save the account")),
  );

  interface Pending {
    readonly accountId: string;
    readonly owner: string;
    readonly mail: MailOutgoing;
    readonly result: Deferred.Deferred<AgentSend>;
    answering: boolean;
  }
  const pending = new Map<string, Pending>();
  const drop = (id: string, requestId: string) =>
    change(id, ({ requests }) => ({ requests: requests.filter((each) => each.id !== requestId) }));
  const refuseAll = Effect.fnUntraced(function* (id: string) {
    for (const [requestId, asked] of pending) {
      if (asked.accountId !== id || asked.answering) continue;
      asked.answering = true;
      yield* drop(id, requestId);
      yield* Deferred.succeed(asked.result, { kind: "refused" });
    }
  });
  const answer = Effect.fn("Mail.answer")(function* (
    id: string,
    requestId: string,
    send: MailOutgoing | null,
  ) {
    const asked = pending.get(requestId);
    if (asked === undefined || asked.accountId !== id || asked.answering) {
      return yield* failWith("answer the agent", "This request has already been answered.");
    }
    asked.answering = true;
    let result: AgentSend = { kind: "refused" };
    if (send !== null) {
      const rejected = yield* sendMail(id, send).pipe(
        // The user can still fix it and try again.
        Effect.onError(() =>
          Effect.sync(() => {
            asked.answering = false;
          }),
        ),
      );
      const { bcc, cc, subject, text, to } = asked.mail;
      const edited =
        send.to !== to ||
        send.cc !== cc ||
        send.bcc !== bcc ||
        send.subject !== subject ||
        send.text !== text ||
        send.files.length > 0;
      result = { kind: "sent", edited, rejected };
    }
    yield* drop(id, requestId);
    yield* Deferred.succeed(asked.result, result);
  });

  const assign = Effect.fn("Mail.assign")(function* ({
    folder,
    use,
  }: Extract<MailActInput, { kind: "assign" }>) {
    const accountId = use.kind === "account" ? (yield* known(use.id)).id : null;
    if (folder === null) {
      return yield* update((before) => ({ ...before, defaultAccountId: accountId }));
    }
    if (!path.isAbsolute(folder)) {
      return yield* failWith("choose the account", "Its folder has to be a full path.");
    }
    const at = path.resolve(folder);
    yield* update((before) => ({
      ...before,
      folders: [
        ...before.folders.filter((each) => each.path !== at),
        ...(use.kind === "inherit" ? [] : [{ path: at, accountId }]),
      ],
    }));
  });

  const act: Mail["Service"]["act"] = Effect.fn("Mail.act")(
    function* (input) {
      if (input.kind === "assign") {
        yield* assign(input);
        return {};
      }
      const { id } = input;
      yield* known(id);
      switch (input.kind) {
        case "connect":
          yield* updateAccount(id, { off: false });
          yield* connect(id);
          break;
        case "disconnect":
          yield* updateAccount(id, { off: true });
          yield* disconnect(id);
          break;
        case "remove":
          yield* refuseAll(id);
          yield* disconnect(id);
          yield* update((before) => ({
            accounts: before.accounts.filter((each) => each.id !== id),
            defaultAccountId: before.defaultAccountId === id ? null : before.defaultAccountId,
            folders: before.folders.filter(({ accountId }) => accountId !== id),
          }));
          yield* secrets.remove(secretName(id));
          break;
        case "looked": {
          const inbox = (yield* SubscriptionRef.get(live)).get(id)?.inbox;
          if (inbox == null || inbox.fresh === 0) break;
          yield* updateAccount(id, { seen: { validity: inbox.validity, uidNext: inbox.uidNext } });
          yield* change(id, () => ({ inbox: { ...inbox, fresh: 0 } }));
          break;
        }
        case "agents":
          yield* updateAccount(id, { agents: input.access });
          if (input.access === "off" || input.access === "read") yield* refuseAll(id);
          break;
        case "answer":
          yield* answer(id, input.requestId, input.send);
      }
      return {};
    },
    Effect.mapError(problem("change the email account")),
  );

  const forAgents = Effect.fnUntraced(function* (folders: ReadonlyArray<string>) {
    const account = mailAccountOf(yield* read, folders);
    if (account === null) {
      return yield* failWith("use email", "This project has no email account in Codepit.");
    }
    return account.agents === "off"
      ? yield* failWith(
          "use email",
          "The user hasn't let agents use email here. They can allow it in Codepit's Email panel, under Accounts.",
        )
      : account;
  });
  const awaitAnswer = (requestId: string, { result }: Pending) =>
    Deferred.await(result).pipe(
      Effect.tap(() => Effect.sync(() => pending.delete(requestId))),
      Effect.timeoutOption(APPROVAL_PATIENCE),
      Effect.map(Option.getOrElse((): AgentSend => ({ kind: "waiting", requestId }))),
    );
  /** An answer needs no address or subject from the agent. */
  const completed = Effect.fnUntraced(function* (account: MailAccount, mail: MailOutgoing) {
    if (mail.reply === null || (mail.to !== "" && mail.subject !== "")) return mail;
    const found = yield* (yield* sessionOf(account.id)).call({ op: "read", ...mail.reply });
    if (found.op !== "message") return mail;
    const usual = answerTo(found.message, account.address, false);
    return { ...mail, to: mail.to || usual.to, subject: mail.subject || usual.subject };
  });
  const agents: Mail["Service"]["agents"] = {
    account: forAgents,
    read: Effect.fn("Mail.agents.read")(
      function* (folders, asked) {
        const { id } = yield* forAgents(folders);
        return yield* (yield* sessionOf(id)).call(asked);
      },
      Effect.mapError(problem("read email")),
    ),
    send: Effect.fn("Mail.agents.send")(
      function* ({ folders, mail: written, owner, reason }) {
        const account = yield* forAgents(folders);
        if (account.agents === "read") {
          return yield* failWith("send the email", "The user lets agents read email, not send it.");
        }
        const mail = yield* completed(account, { ...written, files: [] });
        const wrong = recipientProblem(mail);
        if (wrong !== null) return yield* failWith("send the email", wrong);
        if (account.agents === "send") {
          const rejected = yield* sendMail(account.id, mail);
          return { kind: "sent", edited: false, rejected } as const;
        }
        const request: MailAgentRequest = { id: yield* random.uuidV4(), mail, reason };
        const waiting: Pending = {
          accountId: account.id,
          owner,
          mail,
          result: yield* Deferred.make<AgentSend>(),
          answering: false,
        };
        pending.set(request.id, waiting);
        yield* change(account.id, ({ requests }) => ({ requests: [...requests, request] }));
        return yield* awaitAnswer(request.id, waiting);
      },
      Effect.mapError(problem("send the email")),
    ),
    result: Effect.fn("Mail.agents.result")(
      function* (requestId, owner) {
        const waiting = pending.get(requestId);
        return waiting === undefined || waiting.owner !== owner
          ? yield* failWith("read the result", "There is no such request, or it was read.")
          : yield* awaitAnswer(requestId, waiting);
      },
      Effect.mapError(problem("read the result")),
    ),
  };

  for (const { id, off } of (yield* SubscriptionRef.get(settings)).accounts) {
    if (!off) yield* connect(id);
  }
  return Mail.of({ watch, save, act, call, agents });
});

export const layerWithTransport = Layer.effect(Mail, make).pipe(
  Layer.provide(ServerSecretStore.layer),
);

export const layer = layerWithTransport.pipe(Layer.provide(MailTransport.layer));

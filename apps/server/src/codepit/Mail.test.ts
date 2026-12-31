import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  MAIL_FILES_BYTES,
  type MailFile,
  type MailOutgoing,
  type MailSaveInput,
} from "@codepit/contracts/codepitMail";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { createAttachmentId, createPendingAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { MailTransport } from "./mail/MailTransport.ts";
import * as Mail from "./Mail.ts";

const sent: Array<{
  readonly from: string;
  readonly mail: MailOutgoing;
  readonly files: ReadonlyArray<string>;
}> = [];

/** A mail server whose only folder is named after the account. */
const transport = Layer.succeed(MailTransport, {
  open: ({ address }) =>
    Effect.succeed({
      inbox: () => Effect.succeed({ validity: "1", uidNext: 1, exists: 0, unread: 0, fresh: 0 }),
      call: () =>
        Effect.succeed({
          op: "folders" as const,
          folders: [{ path: address, name: address, role: null }],
        }),
      thread: () => Effect.succeed({ messageId: "<1@example.com>", references: [] }),
      file: (_ref, part) =>
        Effect.succeed({ type: "text/plain", content: new TextEncoder().encode(`part ${part}`) }),
      filed: () => Effect.void,
      changes: Stream.never,
    }),
  check: () => Effect.void,
  send: ({ address }, mail, files) =>
    Effect.sync(() => {
      const contents = files.map(
        ({ content, name }) => `${name}: ${new TextDecoder().decode(content)}`,
      );
      sent.push({ from: address, mail, files: contents });
      return { raw: new Uint8Array(), rejected: [] };
    }),
});

const layerTest = Mail.layerWithTransport.pipe(
  Layer.provide(transport),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "codepit-mail-" })),
  Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

const account = (address: string, change: Partial<MailSaveInput> = {}): MailSaveInput => ({
  id: null,
  name: "Ann",
  address,
  username: address,
  imap: { host: "imap.example.com", port: 993, security: "tls" },
  smtp: { host: "smtp.example.com", port: 465, security: "tls" },
  password: Redacted.make("hunter2"),
  ...change,
});
const mail: MailOutgoing = {
  to: "bob@example.com",
  cc: "",
  bcc: "",
  subject: "Hello",
  text: "From the agent",
  files: [],
  reply: null,
};
const folders = { op: "folders" } as const;
const problem = <A, E extends { readonly detail: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(Effect.map(({ detail }) => detail));
const state = Effect.flatMap(Mail.Mail, ({ watch }) =>
  Stream.runHead(watch).pipe(Effect.map(Option.getOrThrow)),
);
const agentAsks = Effect.fnUntraced(function* (folder: string) {
  const { agents, watch } = yield* Mail.Mail;
  const asking = yield* Effect.forkChild(
    agents.send({ folders: [folder], mail, reason: "Asked to", owner: "thread" }),
  );
  const request = yield* watch.pipe(
    Stream.map(({ accounts }) => accounts.flatMap(({ requests }) => requests)[0]),
    Stream.filter((found) => found !== undefined),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
  return { asking, request };
});

it.layer(layerTest)("Mail", (it) => {
  it.effect("keeps passwords on this side", () =>
    Effect.gen(function* () {
      yield* (yield* Mail.Mail).save(account("password@example.com"));
      assert.notInclude(JSON.stringify(yield* state), "hunter2");
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const stored = yield* Effect.flatMap(FileSystem.FileSystem, (fileSystem) =>
        fileSystem.readFileString(`${stateDir}/codepit-mail.json`),
      );
      assert.notInclude(stored, "hunter2");
    }),
  );

  it.effect("keeps agents out until the user lets them in, and then to one account", () =>
    Effect.gen(function* () {
      const { act, agents, save } = yield* Mail.Mail;
      const work = yield* save(account("work@example.com"));
      const home = yield* save(account("home@example.com"));
      const use = (id: string) => ({ kind: "account", id }) as const;
      yield* act({ kind: "assign", folder: null, use: use(home.id) });
      yield* act({ kind: "assign", folder: "/work", use: use(work.id) });
      yield* act({ kind: "assign", folder: "/work/secret", use: { kind: "none" } });
      const refusal = "The user hasn't let agents use email here.";
      assert.include(yield* problem(agents.read(["/work/shop"], folders)), refusal);

      yield* act({ kind: "agents", id: work.id, access: "read" });
      const answer = yield* agents.read(["/work/shop"], folders);
      assert.equal(answer.op === "folders" && answer.folders[0]?.path, "work@example.com");
      assert.include(yield* problem(agents.read(["/elsewhere"], folders)), refusal);
      assert.include(yield* problem(agents.read(["/work/secret"], folders)), "no email account");
      const asked = { folders: ["/work"], mail, reason: "", owner: "thread" };
      assert.include(yield* problem(agents.send(asked)), "not send it");

      // The same entry, now for another mailbox.
      yield* save(account("boss@example.com", { id: work.id }));
      assert.include(yield* problem(agents.read(["/work/shop"], folders)), refusal);
      assert.lengthOf(sent, 0);
    }),
  );

  it.effect("sends an agent's email only as the user approved it", () =>
    Effect.gen(function* () {
      const { act, agents, save } = yield* Mail.Mail;
      const { id } = yield* save(account("ask@example.com"));
      yield* act({ kind: "assign", folder: "/ask", use: { kind: "account", id } });
      yield* act({ kind: "agents", id, access: "ask" });
      sent.length = 0;

      const first = yield* agentAsks("/ask");
      assert.lengthOf(sent, 0);
      yield* act({ kind: "answer", id, requestId: first.request.id, send: null });
      assert.deepEqual(yield* Fiber.join(first.asking), { kind: "refused" });
      assert.lengthOf(sent, 0);

      const second = yield* agentAsks("/ask");
      const approved = { ...mail, text: "In my words" };
      const yes = { kind: "answer", id, requestId: second.request.id, send: approved } as const;
      yield* act(yes);
      const result = yield* Fiber.join(second.asking);
      assert.deepEqual(result, { kind: "sent", edited: true, rejected: [] });
      yield* problem(act(yes));
      assert.deepEqual(sent, [{ from: "ask@example.com", mail: approved, files: [] }]);

      const third = yield* agentAsks("/ask");
      yield* act({ kind: "agents", id, access: "off" });
      assert.deepEqual(yield* Fiber.join(third.asking), { kind: "refused" });
      assert.lengthOf(sent, 1);
      assert.include(yield* problem(agents.account(["/ask"])), "hasn't let agents");
    }),
  );

  it.effect("sends what was attached, and nothing else that is stored here", () =>
    Effect.gen(function* () {
      const { call, save } = yield* Mail.Mail;
      const fileSystem = yield* FileSystem.FileSystem;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const { id } = yield* save(account("files@example.com"));
      sent.length = 0;
      const store = Effect.fnUntraced(function* (attachmentId: string, content: Uint8Array) {
        const at = `${attachmentsDir}/${attachmentId}.txt`;
        yield* fileSystem.makeDirectory(attachmentsDir, { recursive: true });
        yield* fileSystem.writeFile(at, content);
        const file: MailFile = {
          kind: "upload",
          id: attachmentId,
          name: "notes.txt",
          type: "text/plain",
          bytes: content.byteLength,
        };
        return file;
      });
      const send = (...files: ReadonlyArray<MailFile>) =>
        call({ id, call: { op: "send", mail: { ...mail, files } } });
      const bytes = new TextEncoder().encode("mine");
      const upload = yield* store(createPendingAttachmentId(".txt"), bytes);
      const received: MailFile = {
        kind: "received",
        folder: "INBOX",
        uid: 1,
        part: "2",
        name: "log.txt",
        type: "text/plain",
        bytes: 6,
      };

      const ofChat = yield* store(createAttachmentId("thread-1", ".txt")!, bytes);
      assert.include(yield* problem(send(upload, ofChat)), "Its upload expired");
      const large = yield* store(
        createPendingAttachmentId(".txt"),
        new Uint8Array(MAIL_FILES_BYTES),
      );
      assert.include(yield* problem(send(upload, large)), "larger than 25 MB together");
      assert.lengthOf(sent, 0);

      yield* send(received, upload);
      assert.deepEqual(sent[0]?.files, ["log.txt: part 2", "notes.txt: mine"]);
    }),
  );
});

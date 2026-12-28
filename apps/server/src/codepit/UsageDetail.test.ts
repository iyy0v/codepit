import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import type { PricedRecord } from "../usage/usagePricing.ts";
import { readUsageChat, readUsageOverview } from "./UsageDetail.ts";

const START = Date.parse("2026-12-01T10:00:00.000Z");
const at = (seconds: number) => DateTime.formatIso(DateTime.makeUnsafe(START + seconds * 1000));

const user = (seconds: number, promptId: string, content: unknown, more = {}) => ({
  type: "user",
  timestamp: at(seconds),
  sessionId: "main",
  promptId,
  uuid: `user-${seconds}`,
  cwd: "/work/shop",
  message: { role: "user", content },
  ...more,
});
/** Bills 10 new input, 1000 cache reads, 100 cache writes and `output`, a fifth of it thinking. */
const answer = (seconds: number, id: string, output: number, content: unknown[], more = {}) => ({
  type: "assistant",
  timestamp: at(seconds),
  sessionId: "main",
  requestId: `request-${id}`,
  uuid: `${id}-${seconds}`,
  cwd: "/work/shop/src",
  message: {
    id,
    model: "claude-test",
    content,
    usage: {
      input_tokens: 10,
      cache_read_input_tokens: 1000,
      cache_creation_input_tokens: 100,
      output_tokens: output,
      output_tokens_details: { thinking_tokens: output / 5 },
    },
  },
  ...more,
});
const call = (id: string, name: string) => ({ type: "tool_use", id, name, input: {} });
const result = (id: string, length: number) => ({
  type: "tool_result",
  tool_use_id: id,
  content: "x".repeat(length),
});

const priceRecords = (records: ReadonlyArray<PricedRecord>) =>
  Effect.succeed(records.map((record) => (record.model === "claude-test" ? 1 : null)));

const MAIN = [
  user(0, "p1", "<system-reminder>hidden</system-reminder>Fix the cart"),
  // One response, written as two lines that repeat its usage.
  answer(5, "a1", 50, [call("t1", "Read")]),
  answer(6, "a1", 50, [call("t2", "Bash")]),
  user(10, "p1", [result("t1", 2999), result("t2", 999)]),
  answer(20, "a2", 100, [call("t3", "AskUserQuestion")]),
  // An hour of waiting for the user.
  user(3620, "p1", [result("t3", 5)]),
  answer(3630, "a3", 20, [{ type: "text", text: "Done" }]),
  user(4000, "p2", "Thanks"),
  answer(4002, "a4", 5, [{ type: "text", text: "Welcome" }]),
];
const SUBAGENT = [
  user(12, "p1", "Look around", { isSidechain: true, agentId: "sub" }),
  answer(15, "s1", 40, [], { isSidechain: true, agentId: "sub", attributionAgent: "Explore" }),
];

const layer = Layer.mergeAll(
  NodeServices.layer,
  SqlitePersistence.layerMemory.pipe(Layer.provide(NodeServices.layer)),
);

it.effect("adds up chats, messages and steps without counting anything twice", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "codepit-usage-" });
    const project = path.join(home, "projects", "shop");
    const write = (name: string, records: ReadonlyArray<object>) =>
      fileSystem
        .makeDirectory(path.dirname(path.join(project, name)), { recursive: true })
        .pipe(
          Effect.andThen(
            fileSystem.writeFileString(
              path.join(project, name),
              records.map((record) => JSON.stringify(record)).join("\n"),
            ),
          ),
        );
    yield* write("main.jsonl", MAIN);
    yield* write("main/subagents/agent-sub.jsonl", SUBAGENT);
    const born = (name: string) =>
      fileSystem
        .stat(path.join(project, name))
        .pipe(Effect.map((info) => Option.getOrThrow(info.birthtime).getTime()));
    // A fork copies the history under its own session id, then goes on somewhere else. The older
    // file keeps that history, so the fork is written again until the clock tells them apart.
    yield* fileSystem
      .remove(path.join(project, "fork.jsonl"), { force: true })
      .pipe(
        Effect.andThen(
          write("fork.jsonl", [
            ...MAIN.map((record) => ({ ...record, sessionId: "fork" })),
            user(5000, "p3", "Try another way", { sessionId: "fork" }),
            answer(5001, "f1", 10, [], { sessionId: "fork", cwd: "/elsewhere" }),
          ]),
        ),
        Effect.andThen(Effect.all([born("main.jsonl"), born("fork.jsonl")])),
        Effect.repeat({ until: ([main, fork]) => fork > main }),
      );

    const native = (id: string) => JSON.stringify({ nativeThreadRef: { nativeId: id } });
    for (const [id, thread, driver, session] of [
      ["claude", "chat", "claudeAgent", "main"],
      ["codex", "chat", "codex", "codex-session"],
    ] as const) {
      yield* sql`INSERT INTO orchestration_v2_projection_provider_threads
        (provider_thread_id, thread_id, provider, driver, provider_instance_id, status, updated_at, payload_json)
        VALUES (${id}, ${thread}, ${driver}, ${driver}, ${driver}, 'idle', ${at(0)}, ${native(session)})`;
      // Claude's turn holds the same work as its transcript.
      yield* sql`INSERT INTO orchestration_v2_projection_provider_turns
        (provider_turn_id, thread_id, provider_thread_id, node_id, ordinal, status, started_at, completed_at, payload_json)
        VALUES (${id}, ${thread}, ${id}, ${id}, 1, 'completed', ${at(6000)}, ${at(6060)}, ${JSON.stringify(
          {
            model: "gpt-test",
            turnTokenUsage: {
              usageScope: "main_agent",
              hasSubagents: false,
              usageStatus: "complete",
              inputTokens: 500,
              cachedInputTokens: 300,
              outputTokens: 70,
              reasoningTokens: 30,
            },
          },
        )})`;
    }

    const withHome = Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromUnknown({ CLAUDE_CONFIG_DIR: home }),
    );
    const { chats } = yield* readUsageOverview(
      { folders: ["/work/shop"], sinceMs: START },
      priceRecords,
    ).pipe(withHome);
    const chat = chats.find(({ id }) => id === "thread:chat")!;
    // Five Claude responses (a1-a4 and the subagent's) and the Codex turn.
    assert.deepEqual(
      { ...chat.totals, folder: chat.folder, messages: chat.messages },
      {
        inputTokens: 5 * 10 + 200,
        cacheReadTokens: 5 * 1000 + 300,
        cacheWriteTokens: 5 * 100,
        outputTokens: 50 + 100 + 20 + 5 + 40 + 70,
        thinkingTokens: 43 + 30,
        costUsd: 5,
        unpricedTokens: 570,
        // 20 s before the question, 10 s after its answer, 2 s for "Thanks", then the Codex minute.
        activeMs: 92_000,
        folder: "/work/shop",
        messages: 3,
      },
    );
    const fork = chats.find(({ id }) => id === "session:fork")!;
    assert.deepEqual(
      [fork.title, fork.folder, fork.messages, fork.totals.outputTokens],
      ["Try another way", null, 1, 10],
    );

    const { messages } = yield* readUsageChat(
      {
        chatId: "thread:chat",
        sinceMs: START,
        span: { fromMs: START, toMs: START + 60_000 },
      },
      priceRecords,
    ).pipe(withHome);
    const [first] = messages;
    assert.equal(messages.length, 1);
    assert.equal(first!.title, "Fix the cart");
    assert.deepEqual(
      first!.steps.map((step) => [step.subagent?.name ?? null, step.tools]),
      [
        [
          null,
          [
            { name: "Read", tokens: 870, shared: true },
            { name: "Bash", tokens: 290, shared: true },
          ],
        ],
        ["Explore", []],
        [null, [{ name: "AskUserQuestion", tokens: 1210, shared: false }]],
        [null, []],
      ],
    );
    for (const key of ["inputTokens", "cacheReadTokens", "outputTokens", "costUsd"] as const) {
      assert.equal(
        first!.steps.reduce((sum, step) => sum + step.totals[key], 0),
        first!.totals[key],
      );
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

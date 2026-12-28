// oxlint-disable effecttsgo/node-builtin-import -- folder comparison only, beside the transcript reader
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  CodepitHostError,
  type CodepitUsageChatInput,
  type CodepitUsageMessage,
  type CodepitUsageOverviewInput,
  type CodepitUsageStep,
  type CodepitUsageTotals,
} from "@codepit/contracts/codepit";
import { TurnTokenUsage } from "@codepit/contracts/providerRuntime";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PricedRecord } from "../usage/usagePricing.ts";
import type * as UsageService from "../usage/UsageService.ts";
import {
  readClaudeSessions,
  type TranscriptMessage,
  type TranscriptStep,
} from "./claudeTranscripts.ts";

type Totals = { -readonly [Key in keyof CodepitUsageTotals]: CodepitUsageTotals[Key] };

interface Message {
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly activeMs: number;
  readonly model: string;
  readonly usage: ReadonlyArray<PricedRecord>;
  readonly steps: ReadonlyArray<TranscriptStep>;
}

interface Chat {
  readonly id: string;
  readonly title: string;
  /** Where it ran, then its project's folder: a worktree lies outside the project. */
  readonly cwds: ReadonlyArray<string>;
  readonly messages: ReadonlyArray<Message>;
}

const decodeTurnUsage = Schema.decodeUnknownOption(Schema.fromJsonString(TurnTokenUsage));
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const emptyTotals = (activeMs = 0): Totals => ({
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  thinkingTokens: 0,
  costUsd: 0,
  unpricedTokens: 0,
  activeMs,
});

const allTokens = (totals: Totals) =>
  totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens + totals.outputTokens;

type PriceRecords = UsageService.UsageService["Service"]["priceRecords"];
type Prices = ReadonlyMap<PricedRecord, number | null>;

function totalOf(records: ReadonlyArray<PricedRecord>, prices: Prices, activeMs: number): Totals {
  const sum = emptyTotals(activeMs);
  for (const record of records) {
    const { totals } = record;
    sum.inputTokens += totals.uncachedInputTokens;
    sum.cacheReadTokens += totals.cachedInputTokens;
    sum.cacheWriteTokens += totals.cacheCreationTokens;
    sum.outputTokens += totals.outputTokens;
    sum.thinkingTokens += totals.reasoningTokens;
    const price = prices.get(record) ?? null;
    if (price !== null) sum.costUsd += price;
    else {
      sum.unpricedTokens +=
        totals.uncachedInputTokens +
        totals.cachedInputTokens +
        totals.cacheCreationTokens +
        totals.outputTokens;
    }
  }
  return sum;
}

function toolShares(tools: TranscriptStep["tools"], tokens: number): CodepitUsageStep["tools"] {
  const sizes = new Map<string, number>();
  for (const { name, size } of tools) sizes.set(name, (sizes.get(name) ?? 0) + size + 1);
  const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  let left = tokens;
  return [...sizes].map(([name, size], index) => {
    const share = index === sizes.size - 1 ? left : Math.round((tokens * size) / total);
    left -= share;
    return { name, tokens: share, shared: sizes.size > 1 };
  });
}

/** The home folder and the root contain every project; they only own work done right in them. */
const isBroadFolder = (folder: string) =>
  folder === "/" || folder.replace(/\/+$/, "") === NodeOS.homedir().replace(/\/+$/, "");

function owningFolder(cwd: string, folders: ReadonlyArray<string>): string | null {
  let best: string | null = null;
  for (const folder of folders) {
    const inside =
      cwd === folder ||
      (!isBroadFolder(folder) && cwd.startsWith(folder.endsWith("/") ? folder : `${folder}/`));
    if (inside && (best === null || folder.length > best.length)) best = folder;
  }
  return best;
}

const claudeMessage = (message: TranscriptMessage): Message => ({
  title: message.title,
  startMs: message.startMs,
  endMs: message.steps.at(-1)!.ms,
  activeMs: message.activeMs,
  model: message.steps.at(-1)!.usage[0]!.model,
  usage: message.steps.flatMap((step) => step.usage),
  steps: message.steps,
});

interface TurnRow {
  readonly threadId: string;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly usage: string | null;
  readonly model: string | null;
  readonly prompt: string | null;
}

function turnMessage(row: TurnRow): Message | null {
  const usage = Option.getOrUndefined(decodeTurnUsage(row.usage));
  if (usage === undefined || usage.localCommand === true) return null;
  const {
    inputTokens = 0,
    outputTokens = 0,
    cachedInputTokens = 0,
    cacheCreationTokens = 0,
  } = usage;
  const startMs = Date.parse(row.startedAt);
  const endMs = Date.parse(row.completedAt);
  if (inputTokens + outputTokens === 0 || !(endMs >= startMs)) return null;
  const model = row.model ?? "";
  return {
    title: (row.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 100),
    startMs,
    endMs,
    activeMs: endMs - startMs,
    model,
    usage: [
      {
        model,
        totals: {
          uncachedInputTokens: Math.max(0, inputTokens - cachedInputTokens - cacheCreationTokens),
          cachedInputTokens,
          cacheCreationTokens,
          outputTokens,
          reasoningTokens: Math.min(outputTokens, usage.reasoningTokens ?? 0),
        },
        speed: "standard",
        reportedCostUsd: null,
        // A turn adds up an unknown number of requests, so its size says nothing about the
        // higher price of a single long one.
        modelCalls: Number.POSITIVE_INFINITY,
      },
    ],
    steps: [],
  };
}

/**
 * Every chat with agent work since `sinceMs`. Claude is read from its own transcripts, which also
 * hold sessions run in a terminal; other agents from the turns Codepit recorded.
 */
const readChats = Effect.fn("Codepit.readUsageChats")(function* (sinceMs: number) {
  const sql = yield* SqlClient.SqlClient;
  const configDir = yield* Config.String("CLAUDE_CONFIG_DIR").pipe(
    Config.option,
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const config = Option.getOrElse(
    Option.filter(configDir, (value) => value.trim() !== ""),
    () => NodePath.join(NodeOS.homedir(), ".claude"),
  );
  const sessions = yield* Effect.tryPromise({
    try: () => readClaudeSessions(NodePath.join(config, "projects"), sinceMs),
    catch: (cause) =>
      new CodepitHostError({ operation: "read Claude's transcripts", detail: String(cause) }),
  });
  const sessionIds = encodeIds(sessions.map((session) => session.id));
  const links = yield* sql<{ readonly session: string; readonly threadId: string }>`
    SELECT json_extract(payload_json, '$.nativeThreadRef.nativeId') AS session,
      thread_id AS "threadId"
    FROM orchestration_v2_projection_provider_threads
    WHERE session IN (SELECT value FROM json_each(${sessionIds}))
    UNION
    SELECT json_extract(payload_json, '$.nativeThreadId') AS session, thread_id AS "threadId"
    FROM orchestration_v2_projection_run_attempts
    WHERE session IN (SELECT value FROM json_each(${sessionIds}))
  `;
  const threadOf = new Map(links.map((link) => [link.session, link.threadId]));
  // Another agent can run Claude underneath; its work is in the transcripts already.
  const turns = yield* sql<TurnRow>`
    SELECT turn.thread_id AS "threadId", turn.started_at AS "startedAt",
      turn.completed_at AS "completedAt",
      json_extract(turn.payload_json, '$.turnTokenUsage') AS usage,
      COALESCE(
        json_extract(turn.payload_json, '$.model'),
        json_extract(turn.payload_json, '$.turnTokenUsage.models[0]'),
        json_extract(run.payload_json, '$.modelSelection.model')
      ) AS model,
      substr(json_extract(message.payload_json, '$.text'), 1, 400) AS prompt
    FROM orchestration_v2_projection_provider_turns AS turn
    JOIN orchestration_v2_projection_provider_threads AS provider_thread
      ON provider_thread.provider_thread_id = turn.provider_thread_id
    LEFT JOIN orchestration_v2_projection_run_attempts AS attempt
      ON attempt.attempt_id = turn.run_attempt_id
    LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = attempt.run_id
    LEFT JOIN orchestration_v2_projection_messages AS message
      ON message.message_id = json_extract(run.payload_json, '$.userMessageId')
    WHERE turn.completed_at >= ${DateTime.formatIso(DateTime.makeUnsafe(sinceMs))}
      AND provider_thread.driver IS NOT 'claudeAgent'
      AND COALESCE(json_extract(provider_thread.payload_json, '$.nativeThreadRef.nativeId'), '')
        NOT IN (SELECT value FROM json_each(${sessionIds}))
    ORDER BY turn.started_at
  `;

  const byThread = new Map<string, { cwds: string[]; messages: Message[] }>();
  const inThread = (threadId: string) => {
    const known = byThread.get(threadId) ?? { cwds: [], messages: [] };
    byThread.set(threadId, known);
    return known;
  };
  const chats: Chat[] = [];
  for (const session of sessions) {
    const messages = session.messages.map(claudeMessage);
    const cwd = session.messages[0]!.steps[0]!.cwd;
    const threadId = threadOf.get(session.id);
    if (threadId === undefined) {
      const title = session.title ?? messages.find((message) => message.title !== "")?.title;
      chats.push({
        id: `session:${session.id}`,
        title: title ?? "Claude session",
        cwds: [cwd],
        messages,
      });
    } else {
      const thread = inThread(threadId);
      thread.cwds.push(cwd);
      thread.messages.push(...messages);
    }
  }
  for (const row of turns) {
    const message = turnMessage(row);
    if (message !== null) inThread(row.threadId).messages.push(message);
  }

  const threads = yield* sql<{
    readonly id: string;
    readonly title: string;
    readonly worktree: string | null;
    readonly root: string | null;
  }>`
    SELECT thread.thread_id AS id, thread.title AS title,
      json_extract(thread.payload_json, '$.worktreePath') AS worktree,
      project.workspace_root AS root
    FROM orchestration_v2_projection_threads AS thread
    LEFT JOIN projection_projects AS project ON project.project_id = thread.project_id
    WHERE thread.thread_id IN (SELECT value FROM json_each(${encodeIds([...byThread.keys()])}))
  `;
  const threadById = new Map(threads.map((thread) => [thread.id, thread]));
  for (const [threadId, { cwds, messages }] of byThread) {
    const thread = threadById.get(threadId);
    chats.push({
      id: `thread:${threadId}`,
      title: thread?.title ?? "Deleted chat",
      cwds: [...cwds, thread?.worktree, thread?.root].filter((cwd) => cwd != null),
      messages: messages.toSorted((left, right) => left.startMs - right.startMs),
    });
  }
  return chats;
});

const pricesFor = Effect.fn("Codepit.pricesFor")(function* (
  messages: ReadonlyArray<Message>,
  priceRecords: PriceRecords,
) {
  const records = messages.flatMap((message) => message.usage);
  const prices = yield* priceRecords(records);
  return new Map(records.map((record, index) => [record, prices[index] ?? null])) as Prices;
});

const isHostError = Schema.is(CodepitHostError);

const toHostError = Effect.mapError((cause: unknown) =>
  isHostError(cause)
    ? cause
    : new CodepitHostError({ operation: "read agent usage", detail: String(cause) }),
);

export const readUsageOverview = Effect.fn("Codepit.readUsageOverview")(function* (
  input: CodepitUsageOverviewInput,
  priceRecords: PriceRecords,
) {
  const chats = yield* readChats(input.sinceMs);
  const prices = yield* pricesFor(
    chats.flatMap((chat) => chat.messages),
    priceRecords,
  );
  return {
    chats: chats.map((chat) => {
      const folders = chat.cwds.map((cwd) => owningFolder(cwd, input.folders));
      return {
        id: chat.id,
        folder: folders.find((folder) => folder !== null) ?? null,
        title: chat.title,
        lastMs: Math.max(...chat.messages.map((message) => message.endMs)),
        messages: chat.messages.length,
        totals: totalOf(
          chat.messages.flatMap((message) => message.usage),
          prices,
          chat.messages.reduce((sum, message) => sum + message.activeMs, 0),
        ),
      };
    }),
  };
}, toHostError);

export const readUsageChat = Effect.fn("Codepit.readUsageChat")(function* (
  input: CodepitUsageChatInput,
  priceRecords: PriceRecords,
) {
  const { chatId, sinceMs, span } = input;
  const chats = yield* readChats(sinceMs);
  const messages = (chats.find((chat) => chat.id === chatId)?.messages ?? []).filter(
    ({ startMs }) => span === undefined || (startMs >= span.fromMs && startMs <= span.toMs),
  );
  const prices = yield* pricesFor(messages, priceRecords);
  return {
    messages: messages.map((message): CodepitUsageMessage => ({
      title: message.title,
      startMs: message.startMs,
      model: message.model,
      totals: totalOf(message.usage, prices, message.activeMs),
      steps:
        span === undefined
          ? []
          : message.steps.map((step) => {
              const totals = totalOf(step.usage, prices, 0);
              return {
                ms: step.ms,
                subagent: step.subagent,
                model: step.usage[0]!.model,
                tools: toolShares(step.tools, allTokens(totals)),
                totals,
              };
            }),
    })),
  };
}, toHostError);

// oxlint-disable effecttsgo/node-builtin-import -- line streaming over hundreds of MB of transcripts, as in usage/usageTranscriptReader.ts
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import {
  CodepitHostError,
  type CodepitFolderUsageInput,
  type CodepitUsageTotals,
} from "@codepit/contracts/codepit";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** One billed Claude response, reduced to what the per-workspace meter adds up. */
interface UsageRecord {
  readonly key: string;
  readonly cwd: string;
  readonly ms: number;
  readonly session: string;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

const ACTIVE_GAP_MS = 5 * 60 * 1000;
const MAX_FILES = 2000;
const fileCache = new Map<string, { readonly stamp: string; readonly records: UsageRecord[] }>();

const tokens = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0);

function parseLine(line: string): UsageRecord | null {
  // Most lines are tool output; skip them before paying for JSON.parse.
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const entry = parsed as Record<string, unknown>;
  const message = entry.message as Record<string, unknown> | undefined;
  const usage = message?.usage as Record<string, unknown> | undefined;
  if (entry.type !== "assistant" || typeof entry.cwd !== "string" || !usage) return null;
  const ms = Date.parse(String(entry.timestamp));
  if (!Number.isFinite(ms)) return null;
  return {
    // Claude writes one line per content block, each repeating the response's usage.
    key: `${String(message?.id)}:${String(entry.requestId)}`,
    cwd: entry.cwd,
    ms,
    session: String(entry.sessionId ?? ""),
    input: tokens(usage.input_tokens),
    output: tokens(usage.output_tokens),
    cacheRead: tokens(usage.cache_read_input_tokens),
    cacheWrite: tokens(usage.cache_creation_input_tokens),
  };
}

async function readRecords(path: string): Promise<UsageRecord[]> {
  const records: UsageRecord[] = [];
  const lines = NodeReadline.createInterface({
    input: NodeFS.createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    const record = parseLine(line);
    if (record) records.push(record);
  }
  return records;
}

async function listTranscripts(root: string, sinceMs: number) {
  const files: { path: string; stamp: string }[] = [];
  const walk = async (dir: string, depth: number) => {
    const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      const path = NodePath.join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) await walk(path, depth + 1);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        const info = await NodeFSP.stat(path).catch(() => null);
        if (info && info.mtimeMs >= sinceMs) {
          files.push({ path, stamp: `${info.mtimeMs}:${info.size}` });
        }
      }
    }
  };
  await walk(root, 0);
  return files;
}

const emptyTotals = (): CodepitUsageTotals => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  activeMs: 0,
  sessions: 0,
});

function total(records: ReadonlyArray<UsageRecord>): CodepitUsageTotals {
  const totals: { -readonly [Key in keyof CodepitUsageTotals]: CodepitUsageTotals[Key] } =
    emptyTotals();
  const sessions = new Set<string>();
  const times = records.map((record) => record.ms).toSorted((left, right) => left - right);
  for (const record of records) {
    totals.inputTokens += record.input;
    totals.outputTokens += record.output;
    totals.cacheReadTokens += record.cacheRead;
    totals.cacheWriteTokens += record.cacheWrite;
    sessions.add(record.session);
  }
  for (let index = 1; index < times.length; index += 1) {
    const gap = times[index]! - times[index - 1]!;
    if (gap <= ACTIVE_GAP_MS) totals.activeMs += gap;
  }
  totals.sessions = sessions.size;
  return totals;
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

/**
 * Tokens and active time per workspace folder, read from Claude's own transcripts
 * (`~/.claude/projects`), which hold the working folder of every response. Codepit's usage
 * summary buckets by provider and model only, so it cannot split by folder.
 */
export const readFolderUsage = Effect.fn("Codepit.readFolderUsage")(function* (
  input: CodepitFolderUsageInput,
) {
  const configDir = yield* Config.String("CLAUDE_CONFIG_DIR").pipe(
    Config.option,
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const root = NodePath.join(
    Option.getOrElse(
      Option.filter(configDir, (value) => value.trim() !== ""),
      () => NodePath.join(NodeOS.homedir(), ".claude"),
    ),
    "projects",
  );
  const records = yield* Effect.tryPromise({
    try: async () => {
      const files = await listTranscripts(root, input.sinceMs);
      const all: UsageRecord[] = [];
      for (const file of files) {
        let cached = fileCache.get(file.path);
        if (cached?.stamp !== file.stamp) {
          cached = { stamp: file.stamp, records: await readRecords(file.path) };
          fileCache.set(file.path, cached);
        }
        all.push(...cached.records);
      }
      return all;
    },
    catch: (cause) =>
      new CodepitHostError({ operation: "read agent usage", detail: String(cause) }),
  });
  const seen = new Set<string>();
  const byFolder = new Map<string, UsageRecord[]>();
  for (const record of records) {
    if (record.ms < input.sinceMs || seen.has(record.key)) continue;
    seen.add(record.key);
    const folder = owningFolder(record.cwd, input.folders);
    if (folder === null) continue;
    const list = byFolder.get(folder) ?? [];
    list.push(record);
    byFolder.set(folder, list);
  }
  return {
    folders: input.folders.map((folder) => {
      const list = byFolder.get(folder) ?? [];
      return {
        folder,
        today: total(list.filter((record) => record.ms >= input.dayStartMs)),
        window: total(list),
      };
    }),
  };
});

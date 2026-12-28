// oxlint-disable effecttsgo/node-builtin-import -- line streaming over hundreds of MB of transcripts, as in usage/usageTranscriptReader.ts
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import type { UsageRecord } from "@codepit/provider-core/server/usage";

import { parseClaudeLine } from "../provider/Drivers/claudeUsage.ts";

/** One billed Claude response. Only sizes and names leave the reader, never what was said. */
export interface TranscriptStep {
  readonly key: string;
  readonly ms: number;
  readonly cwd: string;
  readonly subagent: { readonly id: string; readonly name: string } | null;
  /** The response, then any advisor calls it made on another model. */
  readonly usage: ReadonlyArray<UsageRecord>;
  /** `size` is the length of what the tool gave back. */
  readonly tools: ReadonlyArray<{ readonly name: string; readonly size: number }>;
}

/** What the user sent, and every step taken for it, subagents included. */
export interface TranscriptMessage {
  readonly session: string;
  readonly startMs: number;
  readonly title: string;
  readonly activeMs: number;
  readonly steps: ReadonlyArray<TranscriptStep>;
}

export interface TranscriptSession {
  readonly id: string;
  readonly title: string | null;
  readonly messages: ReadonlyArray<TranscriptMessage>;
}

type Span = readonly [start: number, end: number];

interface FileMessage {
  readonly startMs: number;
  title: string;
  readonly spans: [start: number, end: number][];
}

interface TranscriptFile {
  readonly session: string;
  readonly title: string | null;
  readonly messages: ReadonlyMap<string, FileMessage>;
  readonly steps: ReadonlyArray<TranscriptStep & { readonly message: string }>;
}

/** Claude's longest foreground command; a longer silence is a wait, not work. */
const ACTIVE_GAP_MS = 10 * 60 * 1000;
const WAITS_FOR_USER = new Set(["AskUserQuestion", "ExitPlanMode"]);
/** An image's base64 is far longer than the tokens it costs. */
const IMAGE_SIZE = 6000;
const TITLE_LENGTH = 100;
const MAX_FILES = 2000;
const fileCache = new Map<string, { readonly stamp: string; readonly file: TranscriptFile }>();

type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null;
const blocks = (content: unknown): Json[] =>
  Array.isArray(content) ? (content as unknown[]).filter(isJson) : [];

function contentSize(content: unknown): number {
  if (typeof content === "string") return content.length;
  return blocks(content).reduce(
    (size, block) => size + (typeof block.text === "string" ? block.text.length : IMAGE_SIZE),
    0,
  );
}

function messageTitle(record: Json, content: unknown): string {
  if (record.isMeta === true) return "";
  if (record.isCompactSummary === true) return "Continued after compacting";
  const text =
    typeof content === "string"
      ? content
      : blocks(content)
          .map((block) =>
            block.type === "text" && typeof block.text === "string" ? block.text : "",
          )
          .join("\n");
  if (text.includes("<task-notification>")) return "Background task finished";
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1];
  if (command !== undefined) {
    const args = /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1] ?? "";
    return `${command} ${args}`.trim().slice(0, TITLE_LENGTH);
  }
  return text
    .replace(/<(system-reminder|local-command-[a-z]+)>[\s\S]*?<\/\1>/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TITLE_LENGTH);
}

/** Claude writes one line per content block, each repeating the response's usage so far. */
function largestUsage(
  left: ReadonlyArray<UsageRecord>,
  right: ReadonlyArray<UsageRecord>,
): ReadonlyArray<UsageRecord> {
  const [longer, shorter] = left.length > right.length ? [left, right] : [right, left];
  return longer.map((record, index) => {
    const other = shorter[index];
    if (other === undefined) return record;
    const max = (key: keyof UsageRecord["totals"]) =>
      Math.max(record.totals[key], other.totals[key]);
    return {
      ...record,
      totals: {
        uncachedInputTokens: max("uncachedInputTokens"),
        cachedInputTokens: max("cachedInputTokens"),
        cacheCreationTokens: max("cacheCreationTokens"),
        outputTokens: max("outputTokens"),
        reasoningTokens: max("reasoningTokens"),
      },
    };
  });
}

interface DraftStep {
  readonly key: string;
  readonly message: string;
  readonly ms: number;
  readonly cwd: string;
  usage: ReadonlyArray<UsageRecord>;
  readonly tools: { readonly id: string; readonly name: string }[];
}

async function readTranscript(path: string): Promise<TranscriptFile> {
  const inSubagent = path.includes(`${NodePath.sep}subagents${NodePath.sep}`);
  const messages = new Map<string, FileMessage>();
  const steps = new Map<string, DraftStep>();
  const sizes = new Map<string, number>();
  const questions = new Set<string>();
  let session = "";
  let agentId = "";
  let agentType = "";
  let givenTitle: string | null = null;
  let foundTitle: string | null = null;
  let current = "";

  const at = (ms: number, waited: boolean) => {
    let message = messages.get(current);
    if (message === undefined) {
      message = { startMs: ms, title: "", spans: [] };
      messages.set(current, message);
    }
    const last = message.spans.at(-1);
    if (last === undefined || waited || ms - last[1] > ACTIVE_GAP_MS) message.spans.push([ms, ms]);
    else if (ms > last[1]) last[1] = ms;
    return message;
  };

  const lines = NodeReadline.createInterface({
    input: NodeFS.createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (!/"type":\s*"(?:user|assistant|custom-title|ai-title)"/.test(line)) continue;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isJson(record)) continue;
    if (typeof record.customTitle === "string") givenTitle = record.customTitle;
    if (typeof record.aiTitle === "string") foundTitle = record.aiTitle;
    const ms = Date.parse(String(record.timestamp));
    if (!isJson(record.message) || !Number.isFinite(ms)) continue;
    const { content } = record.message;
    if (typeof record.sessionId === "string") session = record.sessionId;
    if (typeof record.agentId === "string") agentId = record.agentId;
    if (typeof record.attributionAgent === "string") agentType = record.attributionAgent;

    if (record.type === "user") {
      const results = blocks(content).filter((block) => block.type === "tool_result");
      const title = results.length > 0 || inSubagent ? "" : messageTitle(record, content);
      // Older sessions have no prompt ids; there, every message the user wrote starts a new one.
      if (typeof record.promptId === "string") current = record.promptId;
      else if (title !== "") current = String(record.uuid);
      const message = at(
        ms,
        results.some((block) => questions.has(String(block.tool_use_id))),
      );
      if (message.title === "") message.title = title;
      for (const block of results) sizes.set(String(block.tool_use_id), contentSize(block.content));
      continue;
    }
    if (record.type !== "assistant") continue;
    at(ms, false);
    const tools = blocks(content).flatMap((block) =>
      block.type === "tool_use" ? [{ id: String(block.id), name: String(block.name) }] : [],
    );
    for (const tool of tools) if (WAITS_FOR_USER.has(tool.name)) questions.add(tool.id);
    const usage = parseClaudeLine(line);
    if (usage.length === 0) continue;
    const key = usage[0]!.dedupeKey ?? String(record.uuid);
    const step = steps.get(key);
    if (step === undefined) {
      steps.set(key, { key, message: current, ms, cwd: String(record.cwd ?? ""), usage, tools });
    } else {
      step.usage = largestUsage(step.usage, usage);
      const known = new Set(step.tools.map((tool) => tool.id));
      step.tools.push(...tools.filter((tool) => !known.has(tool.id)));
    }
  }

  const description = inSubagent
    ? await NodeFSP.readFile(path.replace(/\.jsonl$/, ".meta.json"), "utf8").then(
        (text) => /"description":\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1] ?? "",
        () => "",
      )
    : "";
  const subagent = inSubagent
    ? { id: agentId || path, name: description || agentType || "Subagent" }
    : null;
  return {
    session,
    title: givenTitle ?? foundTitle,
    messages,
    steps: [...steps.values()].map((step) => ({
      ...step,
      subagent,
      tools: step.tools.map(({ id, name }) => ({ name, size: sizes.get(id) ?? 0 })),
    })),
  };
}

async function listTranscripts(root: string, sinceMs: number) {
  const files: { path: string; stamp: string; bornMs: number }[] = [];
  const walk = async (dir: string, depth: number) => {
    const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      const path = NodePath.join(dir, entry.name);
      // Deep enough for <project>/<session>/subagents/workflows/<run>.
      if (entry.isDirectory() && depth < 5) await walk(path, depth + 1);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        const info = await NodeFSP.stat(path).catch(() => null);
        if (info && info.mtimeMs >= sinceMs) {
          files.push({
            path,
            stamp: `${info.mtimeMs}:${info.size}`,
            bornMs: info.birthtimeMs || info.mtimeMs,
          });
        }
      }
    }
  };
  await walk(root, 0);
  return files.toSorted((left, right) => left.bornMs - right.bornMs);
}

function spansLength(spans: ReadonlyArray<Span>, sinceMs: number): number {
  let total = 0;
  let reached = sinceMs;
  for (const [start, end] of spans.toSorted((left, right) => left[0] - right[0])) {
    total += Math.max(0, end - Math.max(start, reached));
    reached = Math.max(reached, end);
  }
  return total;
}

/**
 * Claude's own transcripts (`<config>/projects`) from `sinceMs` on. A resumed or forked session
 * copies the history it continues; the older file keeps it, so nothing is counted twice.
 */
export async function readClaudeSessions(
  root: string,
  sinceMs: number,
): Promise<TranscriptSession[]> {
  const seen = new Set<string>();
  const titles = new Map<string, string>();
  const grouped = new Map<
    string,
    { session: string; startMs: number; title: string; spans: Span[]; steps: TranscriptStep[] }
  >();
  for (const { path, stamp } of await listTranscripts(root, sinceMs)) {
    let cached = fileCache.get(path);
    if (cached?.stamp !== stamp) {
      cached = { stamp, file: await readTranscript(path) };
      fileCache.set(path, cached);
    }
    const { file } = cached;
    if (file.title !== null) titles.set(file.session, file.title);
    const touched = new Set<string>();
    for (const step of file.steps) {
      if (step.ms < sinceMs || seen.has(step.key)) continue;
      seen.add(step.key);
      const id = `${file.session}:${step.message}`;
      const source = file.messages.get(step.message)!;
      let message = grouped.get(id);
      if (message === undefined) {
        message = {
          session: file.session,
          startMs: source.startMs,
          title: "",
          spans: [],
          steps: [],
        };
        grouped.set(id, message);
      }
      if (!touched.has(id)) {
        touched.add(id);
        message.startMs = Math.min(message.startMs, source.startMs);
        message.title ||= source.title;
        message.spans.push(...source.spans);
      }
      message.steps.push(step);
    }
  }
  const sessions = new Map<string, TranscriptMessage[]>();
  for (const { spans, ...message } of grouped.values()) {
    const list = sessions.get(message.session) ?? [];
    list.push({
      ...message,
      activeMs: spansLength(spans, sinceMs),
      steps: message.steps.toSorted((left, right) => left.ms - right.ms),
    });
    sessions.set(message.session, list);
  }
  return [...sessions].map(([id, messages]) => ({
    id,
    title: titles.get(id) ?? null,
    messages: messages.toSorted((left, right) => left.startMs - right.startMs),
  }));
}

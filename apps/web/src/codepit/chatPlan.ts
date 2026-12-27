import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@codepit/client-runtime/environment";
import { projectFileWriteRevision } from "@codepit/client-runtime/state/projects";
import { revisionedQuery } from "@codepit/client-runtime/state/revisionedQuery";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import { resolveMarkdownLinkPath } from "@codepit/shared/fileLinks";
import {
  buildPlanTree,
  commandMarkdownPaths,
  hasPhases,
  isPhaseFile,
  isPlanDocument,
  markdownPaths,
  parsePlanDocument,
  planLinks,
  type PlanDocument,
  type PlanStep,
} from "@codepit/shared/planDocument";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { ThreadStructureVisibleTurnItem } from "@codepit/client-runtime/state/models";
import { useQuietThreadVisibleTurnItemsValue } from "../state/entities";
import { useFilesystemReadAccess } from "../state/filesystem";
import { projectEnvironment } from "../state/projects";
import { environmentQueryDataAtom } from "../state/query";
import { codepitPlanRunLive } from "./codepitRpc";
import { useCodepitStore } from "./codepitStore";

type TurnItem = ThreadStructureVisibleTurnItem["item"];

/** Files read to look for a plan. */
const MAX_CANDIDATES = 12;
const NOT_A_PLAN =
  /(?:^|[\\/])(?:node_modules[\\/].*|(?:agents|claude|skill|changelog|memory|contributing|license)\.md)$/i;

function readMentions(item: TurnItem): ReadonlyArray<string> {
  switch (item.type) {
    case "user_message":
      return markdownPaths(item.text);
    case "file_change":
      return [item.fileName, ...(item.changes ?? []).map((change) => change.path)].filter((path) =>
        path.endsWith(".md"),
      );
    case "command_execution":
      return commandMarkdownPaths(item.input);
    case "dynamic_tool":
      return typeof item.input === "object" && item.input !== null
        ? Object.values(item.input).filter(
            (value): value is string =>
              typeof value === "string" && value.length < 500 && value.endsWith(".md"),
          )
        : [];
    default:
      return [];
  }
}

const NO_MENTIONS: ReadonlyArray<string> = [];
// Rows keep their identity, so a long chat is searched once and not on every finished tool.
const mentions = new WeakMap<TurnItem, ReadonlyArray<string>>();
function mentionsOf(item: TurnItem): ReadonlyArray<string> {
  let paths = mentions.get(item);
  if (paths === undefined) {
    const found = readMentions(item).filter((path) => !NOT_A_PLAN.test(path));
    paths = found.length === 0 ? NO_MENTIONS : found;
    mentions.set(item, paths);
  }
  return paths;
}

/** Named by the user, then named like a plan: a long chat's many task files don't crowd it out. */
const MAIN_PLAN_NAME = /(?:^|[\\/])(?:readme|_?index|[^\\/]*(?:plan|roadmap)[^\\/]*)\.md$/i;

/** The Markdown files a chat worked with, newest first, and what last may have changed one. */
function selectMarkdownFiles(rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) {
  const ranks = new Map<string, number>();
  let revision: string | null = null;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const { item } = rows[index]!;
    const found = mentionsOf(item);
    if (
      revision === null &&
      (found.length > 0 || item.type === "subagent" || item.type === "user_message") &&
      item.status !== "pending" &&
      item.status !== "running" &&
      item.status !== "waiting"
    ) {
      revision = item.id;
    }
    for (const path of found) {
      const rank = item.type === "user_message" ? 0 : MAIN_PLAN_NAME.test(path) ? 1 : 2;
      ranks.set(path, Math.min(rank, ranks.get(path) ?? rank));
    }
  }
  const newest = [...ranks.keys()];
  const kept = new Set(
    newest.toSorted((left, right) => ranks.get(left)! - ranks.get(right)!).slice(0, MAX_CANDIDATES),
  );
  return { paths: newest.filter((path) => kept.has(path)), revision };
}

const parsed = new Map<string, { readonly markdown: string; readonly document: PlanDocument }>();
function parseCached(path: string, markdown: string): PlanDocument {
  const held = parsed.get(path);
  if (held?.markdown === markdown) return held.document;
  const document = parsePlanDocument(markdown);
  parsed.delete(path);
  parsed.set(path, { markdown, document });
  if (parsed.size > 200) parsed.delete(parsed.keys().next().value!);
  return document;
}

interface PlanFiles {
  readonly rootPath: string;
  /** Other plans the chat worked with. */
  readonly others: ReadonlyArray<string>;
  readonly documents: ReadonlyMap<string, PlanDocument | null>;
}

interface PlanFilesInput {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly paths: ReadonlyArray<string>;
  readonly picked: string | null;
  readonly revision: string | null;
}

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "") || "/";
const PLAN_FILE_NAMES = ["README.md", "plan.md", "index.md", "_index.md"];
/** Where the plan of a phase file usually is: beside it, or a folder up. */
const likelyPlansOf = (path: string) =>
  [folderOf(path), folderOf(folderOf(path))].flatMap((folder) =>
    PLAN_FILE_NAMES.map((name) => resolveMarkdownLinkPath(name, folder)),
  );

const samePlanFiles = (left: PlanFiles | null, right: PlanFiles | null) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.rootPath === right.rootPath &&
    left.others.join("\n") === right.others.join("\n") &&
    left.documents.size === right.documents.size &&
    [...left.documents].every(([path, document]) => right.documents.get(path) === document));

const RECHECK_MS = 15_000;
/**
 * When the plan was last read again: on opening the chat, on coming back to the window, and now
 * and then while it shows. Another chat or an editor can tick a task without this chat hearing.
 */
const planCheckAtom = Atom.make((get) => {
  const check = () => {
    if (document.visibilityState === "visible") get.setSelf(Date.now());
  };
  const timer = window.setInterval(check, RECHECK_MS);
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  get.addFinalizer(() => {
    window.clearInterval(timer);
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", check);
  });
  return Date.now();
}).pipe(Atom.setIdleTTL(0), Atom.withLabel("codepit:plan-check"));

const planFilesAtom = Atom.family((key: string) => {
  const input = JSON.parse(key) as PlanFilesInput;
  return Atom.make((get): PlanFiles | null => {
    const saved = get(projectFileWriteRevision(input.environmentId, input.cwd));
    const checked = get(planCheckAtom);
    const base = `${input.revision ?? ""}:${saved}:${checked}`;
    const read = (path: string, revision = base): PlanDocument | null | undefined => {
      const result = get(
        revisionedQuery(
          projectEnvironment.readFile({
            environmentId: input.environmentId,
            input: { cwd: input.cwd, relativePath: path, allowMissing: true },
          }),
          revision,
        ),
      );
      const file = AsyncResult.getOrElse(result, () => null);
      if (file === null) return result._tag === "Failure" ? null : undefined;
      return file.exists === false ? null : parseCached(path, file.contents);
    };

    const candidates = new Set<string>();
    for (const written of input.paths) {
      const path = resolveMarkdownLinkPath(written, input.cwd);
      if (isPhaseFile(path)) {
        for (const likely of likelyPlansOf(path)) {
          const document = read(likely);
          if (document && planLinks(likely, document).includes(path)) candidates.add(likely);
        }
      }
      candidates.add(path);
    }
    const plans = [...candidates].flatMap((path) => {
      const document = read(path);
      return document && isPlanDocument(path, document) ? [{ path, document }] : [];
    });
    const partOfAnother = new Set(
      plans.flatMap((plan) =>
        planLinks(plan.path, plan.document).filter((path) => path !== plan.path),
      ),
    );
    const roots = plans.filter((plan) => !partOfAnother.has(plan.path));
    const rootPath =
      input.picked ??
      (roots.find((plan) => hasPhases(plan.document)) ?? roots[0] ?? plans[0])?.path ??
      null;
    if (rootPath === null) return null;

    // A phase run in another session ticked its tasks by the time its state changes.
    const runState = get(
      environmentQueryDataAtom(
        codepitPlanRunLive({
          environmentId: input.environmentId,
          input: { planPath: rootPath },
        }),
      ),
    )
      ?.jobs.map((job) => `${job.id}:${job.status}`)
      .join();
    const documents = new Map<string, PlanDocument | null>();
    const tree = buildPlanTree(rootPath, (path) => {
      const document = read(path, runState ? `${base}:${runState}` : base);
      if (document !== undefined) documents.set(path, document);
      return document;
    });
    if (tree === null) return null;
    return {
      rootPath,
      others: roots.map((plan) => plan.path).filter((path) => path !== rootPath),
      documents,
    };
  }).pipe(
    Atom.setIdleTTL(0),
    Atom.withEquality(samePlanFiles),
    Atom.withLabel("codepit:plan-files"),
  );
});
const NO_PLAN_ATOM = Atom.make<PlanFiles | null>(null);

/** The plan this chat works on, read from its files, with the agent's live steps laid over it. */
export function useChatPlan(
  threadRef: ScopedThreadRef | null,
  cwd: string | undefined,
  steps: ReadonlyArray<PlanStep>,
) {
  const { paths, revision } = useQuietThreadVisibleTurnItemsValue(threadRef, selectMarkdownFiles);
  const picked = useCodepitStore((state) =>
    threadRef === null ? undefined : state.planByThread[scopedThreadKey(threadRef)],
  );
  const { canReadFiles } = useFilesystemReadAccess(threadRef?.environmentId ?? null);
  const reads =
    threadRef !== null && cwd !== undefined && canReadFiles && (picked || paths.length > 0);
  const files = useAtomValue(
    reads
      ? planFilesAtom(
          JSON.stringify({
            environmentId: threadRef.environmentId,
            cwd,
            paths,
            picked: picked ?? null,
            revision,
          } satisfies PlanFilesInput),
        )
      : NO_PLAN_ATOM,
  );
  if (files === null) return null;
  const plan = buildPlanTree(files.rootPath, (path) => files.documents.get(path), steps);
  return plan && { ...plan, others: files.others, isHidden: picked === null };
}

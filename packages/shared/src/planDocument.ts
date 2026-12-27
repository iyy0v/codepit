import type { ListItem, Nodes, PhrasingContent, RootContent, Table } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { resolveMarkdownLinkPath } from "./fileLinks.ts";
import { maskMarkdownFrontmatter } from "./markdownFrontmatter.ts";

/**
 * Reads a plan written in Markdown (phases as headings, checkboxes, table rows or links to one
 * file per phase) as a tree with a status on each node. Agents write plans in many shapes, so
 * this looks for what marks progress and leaves prose out.
 */

export type PlanStatus = "pending" | "running" | "completed";

/** A linked Markdown file, as written. Obsidian writes `[[…]]` links from the vault's root. */
interface PlanLink {
  readonly path: string;
  readonly isWiki: boolean;
}

interface PlanItem {
  readonly title: string;
  readonly status: PlanStatus | null;
  readonly link: PlanLink | null;
  readonly children: ReadonlyArray<PlanItem>;
  /** A checkbox, a status, or a title that numbers a phase; a bare link is not. */
  readonly strong: boolean;
  readonly isTask: boolean;
  /** A list line, and whether the line is about the file it links or only cites it on the way. */
  readonly line: "subject" | "citation" | null;
}

export interface PlanDocument {
  readonly title: string | null;
  readonly status: PlanStatus | null;
  readonly items: ReadonlyArray<PlanItem>;
}

export interface PlanNode {
  readonly id: string;
  readonly title: string;
  readonly status: PlanStatus;
  /** The node's own file, or null when the plan links none. */
  readonly docPath: string | null;
  /** The linked file does not exist yet. */
  readonly docMissing: boolean;
  /** The file that lists this node. */
  readonly sourcePath: string;
  readonly children: ReadonlyArray<PlanNode>;
  /** Leaf tasks under this node; both 0 for a leaf. */
  readonly done: number;
  readonly total: number;
}

export interface PlanTree {
  readonly path: string;
  readonly title: string;
  readonly nodes: ReadonlyArray<PlanNode>;
  readonly done: number;
  /** Share of the plan that is finished, 0 to 1, each top-level node weighing the same. */
  readonly progress: number;
}

export interface PlanStep {
  readonly id: string;
  readonly text: string;
  readonly status: PlanStatus;
}

const MAX_DEPTH = 4;
const MAX_FILES = 60;
const MAX_TITLE = 110;
const MAX_LINK_LEAD = 30;

const parser = unified().use(remarkParse).use(remarkGfm);

const DONE_WORDS = "done|completed?|finished|shipped|merged|validated|termin[ée]e?s?|faite?s?";
const RUNNING_WORDS =
  "in[ -]progress|wip|doing|ongoing|started|partial(?:ly)?(?: done)?|current|running|en cours";
const PENDING_WORDS =
  "not started|pending|to[ -]?do|planned|backlog|blocked|next|open|[àa] faire|en attente";
const LEADING_STATUS: ReadonlyArray<readonly [PlanStatus, RegExp]> = [
  ["completed", new RegExp(`^(?:${DONE_WORDS})(?![\\p{L}\\p{N}])`, "iu")],
  ["running", new RegExp(`^(?:${RUNNING_WORDS})(?![\\p{L}\\p{N}])`, "iu")],
  ["pending", new RegExp(`^(?:${PENDING_WORDS})(?![\\p{L}\\p{N}])`, "iu")],
];
// A status after the title needs a separator, so "Definition of done" stays a title.
const TRAILING_STATUS = new RegExp(
  `\\s*[(\\[|:\\p{Pd}]\\s*(${DONE_WORDS}|${RUNNING_WORDS}|${PENDING_WORDS})\\s*[)\\]]?\\s*$`,
  "iu",
);
const SYMBOLS: ReadonlyArray<readonly [PlanStatus, RegExp]> = [
  ["completed", /[✅☑✔✓🟢]/u],
  ["running", /[🚧🔄⏳🟡🔵🏗]/u],
  ["pending", /[⬜☐🔲⚪]/u],
];
/** Mid-sentence a symbol is prose; it marks the line only at its start or end. */
const EDGE_SYMBOL =
  /^[^\p{L}\p{N}]*[✅☑✔✓🟢🚧🔄⏳🟡🔵🏗⬜☐🔲⚪]|[✅☑✔✓🟢🚧🔄⏳🟡🔵🏗⬜☐🔲⚪][^\p{L}\p{N}]*$/u;
const ALL_SYMBOLS = /[✅☑✔✓🟢🚧🔄⏳🟡🔵🏗⬜☐🔲⚪]\uFE0F?/gu;

const PHASE_WORD =
  "phase|stage|step|milestone|sprint|part|task|lot|iteration|wave|workstream|[ée]tape|t[âa]che";
const PHASE_TITLE = new RegExp(
  `^(?:${PHASE_WORD})(?:\\s*[-#]?\\s*\\d+|[\\s#-]+(?:[ivx]+|[a-z])(?![\\p{L}\\p{N}]))`,
  "iu",
);
const PHASE_ID = /^(?:[TMPS]\d+|[A-Z]{1,3}-\d+)\b/;
const PHASE_FILE = new RegExp(`^(?:(?:${PHASE_WORD})[-_ .]?|[tmps]?-?\\d+[-_ .])`, "iu");
const PLAN_NAME = /plan|phase|roadmap|milestone|tasks?\b|to-?do|tracker|progress/i;
const STATUS_HEADER = /status|state|done|statut|[ée]tat|validated|progress|✅|✓/iu;
/** Sections whose links are reading material rather than parts of the plan. */
const REFERENCE_SECTION =
  /^(?:[\d.]+\s*)?(?:references?|related|see also|links|resources|sources|context|background|appendix|changelog|notes?|glossary|read first|docs|documentation)\b/iu;
/** Sections naming other phases this one builds on: mentions, not parts of it. */
const DEPENDENCY_SECTION =
  /^(?:[\d.]+\s*)?(?:what (?:it|this(?: \w+)?) )?(?:needs?|needed|depends?|dependenc(?:y|ies)|requires?|prerequisites?|d[ée]pendances?|pr[ée]requis)(?![\p{L}\p{N}])|\b(?:earlier|previous|other) phases?\b/iu;
/** Notes a phase's session leaves for the next one: what they say is done is not a task. */
const HANDOFF_SECTION = /^hand-?offs?\b/iu;
/** Headings that only introduce the list under them. */
const GENERIC_SECTION =
  /^(?:[\d.]+\s*)?(?:(?:implementation |detailed |the )?(?:plan|tasks?|phases?|steps?|stages?|milestones?|checklist|to-?dos?|overview|summary|index|progress|status|tracker|roadmap|files|contents?|breakdown)(?: (?:overview|list|index|summary|breakdown|tracker|table))?)\s*:?$/iu;
const GENERIC_LINK =
  /^(?:details?|docs?|document|spec|file|link|here|open|view|read(?: more)?|more|plan|→|↗)$|\.md$/iu;

const isPhaseTitle = (title: string) => PHASE_TITLE.test(title) || PHASE_ID.test(title);
const baseName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
/** Whether a file is named for one phase of a plan, such as `phase-2-api.md` or `02-api.md`. */
export const isPhaseFile = (path: string) => PHASE_FILE.test(baseName(path));

function symbolStatus(text: string): PlanStatus | null {
  if (!EDGE_SYMBOL.test(text)) return null;
  return SYMBOLS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

/** The status a short text such as a table cell states. */
function statedStatus(text: string): PlanStatus | null {
  const words = text.replace(ALL_SYMBOLS, "").replace(/^[^\p{L}\p{N}]+/u, "");
  return (
    LEADING_STATUS.find(([, pattern]) => pattern.test(words))?.[0] ??
    symbolStatus(text) ??
    (/^\s*\[x\]/i.test(text) ? "completed" : /^\s*\[ \]/.test(text) ? "pending" : null)
  );
}

/** Sections whose numbered list is the plan itself, checkboxes or not. */
const STEP_SECTION =
  /^(?:[\d.]+\s*)?(?:(?:implementation |the )?(?:phases?|steps?|stages?|milestones?)|order of work)\s*:?$/iu;

function titleStatus(text: string): { readonly title: string; readonly status: PlanStatus | null } {
  const symbol = symbolStatus(text);
  const bare = text.replace(ALL_SYMBOLS, "").replace(/\s+/g, " ").trim();
  const trailing = TRAILING_STATUS.exec(bare);
  if (!trailing || trailing.index === 0) return { title: bare, status: symbol };
  return {
    title: bare.slice(0, trailing.index).trim(),
    status: statedStatus(trailing[1]!) ?? symbol,
  };
}

const RANK: Record<PlanStatus, number> = { pending: 0, running: 1, completed: 2 };
/** Agents update the plan or the phase file, rarely both, so the furthest status counts. */
function furthest(...statuses: ReadonlyArray<PlanStatus | null>): PlanStatus | null {
  return statuses.reduce<PlanStatus | null>(
    (best, status) =>
      status !== null && (best === null || RANK[status] > RANK[best]) ? status : best,
    null,
  );
}

function markdownTarget(url: string): string | null {
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return null;
  const path = url.replace(/[#?].*$/, "");
  if (!/\.(?:md|mdx|markdown)$/i.test(path)) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

const WIKI_LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;
const wikiTarget = (name: string) =>
  /\.[a-z]+$/i.test(name) ? markdownTarget(name) : `${name}.md`;

function textOf(node: Nodes): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if (node.type === "break") return " ";
  return "children" in node ? node.children.map(textOf).join("") : "";
}

function firstLink(nodes: ReadonlyArray<Nodes>): PlanLink | null {
  for (const node of nodes) {
    if (node.type === "link") {
      const path = markdownTarget(node.url);
      if (path !== null) return { path, isWiki: false };
    } else if (node.type === "text") {
      for (const match of node.value.matchAll(WIKI_LINK)) {
        const path = wikiTarget(match[1]!.trim());
        if (path !== null) return { path, isWiki: true };
      }
    } else if ("children" in node) {
      const target = firstLink(node.children);
      if (target !== null) return target;
    }
  }
  return null;
}

/** What the first link among the nodes shows. */
function linkText(nodes: ReadonlyArray<Nodes>): string | null {
  for (const node of nodes) {
    if (node.type === "link" && markdownTarget(node.url) !== null) return textOf(node);
    if (node.type === "text") {
      const wiki = node.value.match(WIKI_LINK)?.[0];
      if (wiki !== undefined) return wiki;
    } else if ("children" in node) {
      const found = linkText(node.children);
      if (found !== null) return found;
    }
  }
  return null;
}

function shorten(text: string): string {
  const sentence =
    text.length <= MAX_TITLE
      ? text
      : (/^.{12,110}?(?=(?<=\p{L}{3}|[\p{N})])[.;:!?] | [–—] )/u.exec(text)?.[0] ?? text);
  return sentence.length <= MAX_TITLE ? sentence : `${sentence.slice(0, MAX_TITLE - 1).trimEnd()}…`;
}

/** An item's title: its bold or linked lead when it has one, without "[details](…)" links. */
function inlineTitle(nodes: ReadonlyArray<PhrasingContent>): string {
  const visible = nodes.filter(
    (node) =>
      !(node.type === "link" && markdownTarget(node.url) && GENERIC_LINK.test(textOf(node).trim())),
  );
  const whole = visible
    .map(textOf)
    .join("")
    .replace(WIKI_LINK, (_, name: string, alias?: string) => alias || baseName(name))
    .replace(/\s+/g, " ")
    .replace(/^\s*\[[ xX~/-]\]\s*/, "")
    .replace(/\s*\(\s*\)/g, "")
    .replace(/[\s·|:–—(-]+$/u, "")
    .trim();
  const lead = visible.find((node) => textOf(node).trim() !== "");
  const leadText =
    lead?.type === "strong" || lead?.type === "link"
      ? textOf(lead)
          .replace(/\s+/g, " ")
          .replace(/[\s:.–—-]+$/u, "")
          .trim()
      : "";
  // An id alone ("**T-73** Greenhouse areas") or a bare number needs the words after it.
  const isLead =
    whole.length > 60 &&
    /\p{L}{3}/u.test(leadText) &&
    !/^(?:phase|step|task)\s*\S{1,3}$/i.test(leadText);
  return shorten(isLead ? leadText : whole) || (nodes.length > 0 ? shorten(textOf(nodes[0]!)) : "");
}

const phaseNumber = (title: string) => {
  const match = new RegExp(`^(${PHASE_WORD})?\\s*[-#]?\\s*(\\d+(?:\\.\\d+)*)`, "iu").exec(title);
  return match ? { word: match[1]?.toLowerCase() ?? null, number: match[2]! } : null;
};
const comparableTitle = (title: string) =>
  title
    .replace(
      new RegExp(`^(?:(?:${PHASE_WORD})\\s*)?[-#]?\\s*\\d+(?:\\.\\d+)*\\s*[:.)\\p{Pd}]*\\s*`, "iu"),
      "",
    )
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();

function isSameItem(left: PlanItem, right: PlanItem): boolean {
  if (left.link !== null && right.link !== null) return left.link.path === right.link.path;
  const leftTitle = comparableTitle(left.title);
  if (leftTitle !== "" && leftTitle === comparableTitle(right.title)) return true;
  const id = PHASE_ID.exec(left.title)?.[0];
  if (id !== undefined && id === PHASE_ID.exec(right.title)?.[0]) return true;
  const a = phaseNumber(left.title);
  const b = phaseNumber(right.title);
  return (
    a !== null &&
    b !== null &&
    a.number === b.number &&
    (a.word === b.word ? a.word !== null : a.word === null || b.word === null)
  );
}

/** A plan often lists its phases in an overview table and again as sections. */
function mergeRepeats(items: ReadonlyArray<PlanItem>): PlanItem[] {
  const merged: PlanItem[] = [];
  for (const item of items) {
    const index = merged.findIndex((candidate) => isSameItem(candidate, item));
    const first = merged[index];
    if (first === undefined) {
      merged.push(item);
      continue;
    }
    merged[index] = {
      title: comparableTitle(first.title) === "" ? item.title : first.title,
      status: furthest(first.status, item.status),
      link: first.link ?? item.link,
      children: mergeRepeats([...first.children, ...item.children]),
      strong: first.strong || item.strong,
      isTask: first.isTask || item.isTask,
      line: first.line ?? item.line,
    };
  }
  return merged;
}

function listItems(item: ListItem, linksCount: boolean, isStep = false): PlanItem[] {
  const children = item.children.flatMap((child) =>
    child.type === "list" ? child.children.flatMap((nested) => listItems(nested, linksCount)) : [],
  );
  const lead = item.children[0];
  if (lead?.type !== "paragraph") return children;
  const text = textOf(lead);
  // GFM knows only [ ] and [x]; plans also use [~] and [/] for work under way, [-] for dropped.
  const marker = /^\s*\[([~/-])\]/.exec(text)?.[1];
  const checkbox: PlanStatus | null =
    item.checked === true || marker === "-"
      ? "completed"
      : marker !== undefined
        ? "running"
        : item.checked === false
          ? "pending"
          : null;
  const named = titleStatus(inlineTitle(lead.children));
  const link = firstLink(lead.children);
  const status = furthest(checkbox, named.status);
  const strong = isStep || status !== null || (linksCount && isPhaseTitle(named.title));
  if (named.title === "" || !(strong || (linksCount && link !== null))) return children;
  // Text of any length may come before a link; a name for it is short.
  const isCitation =
    text.replace(/^\s*\[[~/-]\]\s*/, "").indexOf(linkText(lead.children) ?? "") > MAX_LINK_LEAD;
  return [
    {
      title: named.title,
      status,
      link,
      children,
      strong,
      isTask: checkbox !== null,
      line: isCitation ? "citation" : "subject",
    },
  ];
}

function tableItems(table: Table, linksCount: boolean): PlanItem[] {
  const [head, ...rows] = table.children;
  const headers = head?.children.map((cell) => textOf(cell).trim()) ?? [];
  const statusColumn = headers.findIndex((header) => STATUS_HEADER.test(header));
  return rows.flatMap((row): PlanItem[] => {
    const cells = row.children;
    const status = statusColumn < 0 ? null : statedStatus(textOf(cells[statusColumn] ?? row));
    const link = firstLink(cells);
    const titles = cells.map((cell, index) =>
      index === statusColumn ? "" : inlineTitle(cell.children),
    );
    const first = titles.findIndex((title) => title !== "");
    if (first < 0) return [];
    let title = titles[first]!;
    // "| 1 | Foundation |" and "| C05 | Tomatoes |" name the row in the second column.
    if (!/\p{L}{3}/u.test(title.replace(new RegExp(`^(?:${PHASE_WORD})\\b`, "iu"), ""))) {
      const words = titles.slice(first + 1).find((cell) => /\p{L}{3}/u.test(cell)) ?? "";
      const isPhaseColumn = new RegExp(`^(?:${PHASE_WORD})s?$`, "iu").test(headers[first] ?? "");
      const prefix =
        /^\d/.test(title) && isPhaseColumn
          ? `${headers[first]!.replace(/s$/i, "")} ${title}`
          : title;
      title = words === "" ? prefix : `${prefix}: ${words}`;
    }
    const named = titleStatus(title);
    const isPhase = isPhaseTitle(named.title);
    if (status === null && !isPhase && !(linksCount && link !== null)) return [];
    return [
      {
        title: shorten(named.title),
        status: furthest(status, named.status),
        link,
        children: [],
        strong: status !== null || isPhase,
        isTask: false,
        line: null,
      },
    ];
  });
}

const STATUS_LINE = /^\s*(?:status|state|statut|[ée]tat)\s*:\s*(.+)/iu;
function statusLine(node: Nodes): PlanStatus | null {
  if (node.type !== "paragraph" && node.type !== "blockquote" && node.type !== "list") return null;
  const lines =
    node.type === "list" ? node.children.map(textOf) : textOf(node).split("\n").slice(0, 6);
  for (const line of lines) {
    const match = STATUS_LINE.exec(line);
    if (match) return statedStatus(match[1]!);
  }
  return null;
}

interface Section {
  readonly heading: Extract<RootContent, { type: "heading" }> | null;
  readonly blocks: RootContent[];
  readonly sections: Section[];
}

function sectionItems(section: Section): { status: PlanStatus | null; items: PlanItem[] } {
  const heading = section.heading ? textOf(section.heading).trim() : "";
  if (HANDOFF_SECTION.test(heading)) return { status: null, items: [] };
  const linksCount = !REFERENCE_SECTION.test(heading) && !DEPENDENCY_SECTION.test(heading);
  const status = furthest(...section.blocks.map(statusLine));
  const own = section.blocks.flatMap((block) =>
    block.type === "list"
      ? block.children.flatMap((item) =>
          listItems(item, linksCount, block.ordered === true && STEP_SECTION.test(heading)),
        )
      : block.type === "table"
        ? tableItems(block, linksCount)
        : [],
  );
  const nested = section.sections.map((child) => {
    const inner = sectionItems(child);
    const named = titleStatus(inlineTitle(child.heading!.children));
    const isPhase = isPhaseTitle(named.title);
    const link =
      firstLink(child.heading!.children) ??
      (isPhase ? firstLink(child.blocks.filter((block) => block.type === "paragraph")) : null);
    return { named, isPhase, link, inner, status: furthest(named.status, inner.status) };
  });
  const groups = nested.filter(
    ({ named, inner }) => inner.items.length > 0 && !GENERIC_SECTION.test(named.title),
  );
  const items = nested.flatMap(({ named, isPhase, link, inner, status: stated }): PlanItem[] => {
    if (HANDOFF_SECTION.test(named.title)) return [];
    // A board's columns are statuses: their cards move up and take the column's.
    const column = inner.items.length > 0 ? statedStatus(named.title) : null;
    if (column !== null && !isPhase) {
      return inner.items.map((item) => ({ ...item, status: furthest(item.status, column) }));
    }
    const keeps =
      isPhase ||
      stated !== null ||
      link !== null ||
      (inner.items.length > 0 && groups.length > 1 && !GENERIC_SECTION.test(named.title));
    if (!keeps || named.title === "") return inner.items;
    return [
      {
        title: shorten(named.title),
        status: stated,
        link,
        children: inner.items,
        strong: isPhase || stated !== null || inner.items.some((item) => item.strong),
        isTask: false,
        line: null,
      },
    ];
  });
  return { status, items: mergeRepeats([...own, ...items]) };
}

export function parsePlanDocument(markdown: string): PlanDocument {
  const root = parser.parse(maskMarkdownFrontmatter(markdown));
  const top: Section = { heading: null, blocks: [], sections: [] };
  const isTitle =
    root.children.filter((node) => node.type === "heading" && node.depth === 1).length === 1;
  let title: string | null = null;
  const open: Section[] = [top];
  for (const node of root.children) {
    if (node.type !== "heading") {
      open.at(-1)!.blocks.push(node);
      continue;
    }
    if (isTitle && node.depth === 1) {
      title = textOf(node).trim();
      open.length = 1;
      continue;
    }
    while (open.length > 1 && open.at(-1)!.heading!.depth >= node.depth) open.pop();
    const section: Section = { heading: node, blocks: [], sections: [] };
    open.at(-1)!.sections.push(section);
    open.push(section);
  }
  const frontmatter = /^\uFEFF?---\s*\n[^]*?^status:\s*["']?(.+?)["']?\s*$[^]*?^---/m.exec(
    markdown,
  );
  const named = title === null ? null : titleStatus(title);
  const { status, items } = sectionItems(top);
  return {
    title: named?.title || null,
    status: furthest(
      status,
      named?.status ?? null,
      frontmatter ? statedStatus(frontmatter[1]!) : null,
    ),
    items,
  };
}

/** Whether a plan is split in numbered phases, rather than a loose list. */
export const hasPhases = (document: PlanDocument) => document.items.filter(isPhaseItem).length >= 2;

/** Whether a file reads as a plan, rather than a document that happens to have a checklist. */
export function isPlanDocument(path: string, document: PlanDocument): boolean {
  if (document.items.length < 2) return false;
  if (
    PLAN_NAME.test(path.split(/[\\/]/).slice(-2).join("/")) ||
    PLAN_NAME.test(document.title ?? "")
  ) {
    return (
      document.items.some((item) => item.strong) ||
      document.items.every((item) => item.link !== null)
    );
  }
  const tracked = document.items.filter(
    (item) =>
      isPhaseItem(item) &&
      (item.link !== null ||
        item.status !== null ||
        item.children.some((child) => child.status !== null)),
  );
  return tracked.length >= 2;
}

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "") || "/";
function resolveLink(link: PlanLink, sourcePath: string): string {
  const folder = folderOf(sourcePath);
  const [root, ...rest] = link.path.split("/");
  if (link.isWiki && rest.length > 0) {
    const at = `${folder}/`.lastIndexOf(`/${root}/`);
    if (at >= 0) return resolveMarkdownLinkPath(link.path, folder.slice(0, at) || "/");
  }
  return resolveMarkdownLinkPath(link.path, folder);
}

/** Every file a document's phases and tasks link to. */
export const planLinks = (path: string, document: PlanDocument): string[] => {
  const links: string[] = [];
  const visit = (items: ReadonlyArray<PlanItem>) => {
    for (const item of items) {
      if (item.link !== null) links.push(resolveLink(item.link, path));
      visit(item.children);
    }
  };
  visit(document.items);
  return links;
};

/** A file's text, `null` when there is none, `undefined` while it loads. */
type ReadPlanFile = (path: string) => PlanDocument | null | undefined;

/**
 * The plan at `rootPath` with the files it links to folded in. `steps` is the agent's live task
 * list: a step named like a phase or task updates it, and the rest come back in `otherSteps`.
 */
export function buildPlanTree(
  rootPath: string,
  read: ReadPlanFile,
  steps: ReadonlyArray<PlanStep> = [],
): { readonly tree: PlanTree; readonly otherSteps: ReadonlyArray<PlanStep> } | null {
  const root = read(rootPath);
  if (!root) return null;
  const keepBareLinks = !root.items.some((item) => item.strong);
  const claimed = new Set([rootPath]);
  const matched = new Set<string>();

  const stepFor = (title: string): PlanStatus | null => {
    const name = comparableTitle(title);
    let status: PlanStatus | null = null;
    for (const step of steps) {
      const text = comparableTitle(step.text);
      const isSame =
        text === ""
          ? step.text.trim().toLowerCase() ===
              title.toLowerCase().slice(0, step.text.trim().length) &&
            phaseNumber(step.text)?.number === phaseNumber(title)?.number
          : name.length >= 4 &&
            (text === name ||
              (text.length >= 8 && (name.startsWith(text) || text.startsWith(name))));
      if (!isSame) continue;
      matched.add(step.id);
      if (step.status !== "pending") status = furthest(status, step.status);
    }
    return status;
  };

  const working = new Map<string, boolean>();
  /** Whether a file has checkboxes, or lists files beside or under it that do. */
  const holdsTasks = (path: string): boolean => {
    const known = working.get(path);
    if (known !== undefined) return known;
    if (working.size >= MAX_FILES) return false;
    // Settled first, so files that link to each other end.
    working.set(path, false);
    const document = read(path);
    const holds =
      !!document &&
      (hasTasks(document.items) || document.items.some((item) => linksToTasks(item, path)));
    working.set(path, holds);
    return holds;
  };
  const linksToTasks = (item: PlanItem, sourcePath: string): boolean => {
    if (item.link === null || item.line === "citation") return false;
    const path = resolveLink(item.link, sourcePath);
    return !claimed.has(path) && path.startsWith(`${folderOf(sourcePath)}/`) && holdsTasks(path);
  };

  const build = (
    listed: ReadonlyArray<PlanItem>,
    sourcePath: string,
    parentId: string,
    depth: number,
  ): PlanNode[] => {
    // Next to tracked work, a bare link is reading material unless its file has tasks too.
    const items = keepBareLinks
      ? listed
      : listed.filter((item) => isTrackedItem(item) || linksToTasks(item, sourcePath));
    // Every file these items link to belongs to them, before a phase file links to the next phase.
    const planned = items.flatMap((item): { item: PlanItem; docPath: string | null }[] => {
      const docPath = item.link === null ? null : resolveLink(item.link, sourcePath);
      if (docPath === null) return [{ item, docPath }];
      if (claimed.has(docPath) || claimed.size >= MAX_FILES) {
        // A checkbox that mentions a file from elsewhere in the plan is still a task; a line that
        // only names another phase is not.
        const isOwn = item.isTask || item.status !== null || item.line === null;
        return (item.strong && isOwn) || item.children.length > 0 ? [{ item, docPath: null }] : [];
      }
      claimed.add(docPath);
      return [{ item, docPath }];
    });
    const seen = new Map<string, number>();
    return planned.map(({ item, docPath }): PlanNode => {
      const repeat = seen.get(item.title) ?? 0;
      seen.set(item.title, repeat + 1);
      const id = `${parentId}/${item.title}${repeat > 0 ? `#${repeat}` : ""}`;
      const isPlanFile = docPath !== null && depth < MAX_DEPTH;
      const document = isPlanFile ? read(docPath) : undefined;
      const own = build(item.children, sourcePath, id, depth + 1);
      // A report can carry ticks too: without checkboxes, only a phase's own file has its tasks.
      const inDocument =
        document &&
        docPath !== null &&
        (PHASE_TITLE.test(item.title) || isPhaseFile(docPath) || holdsTasks(docPath))
          ? build(document.items, docPath, id, depth + 1)
          : [];
      // The phase file repeats, in more detail, the tasks its row in the plan sums up.
      const children = inDocument.length > 0 ? inDocument : own;
      const leaves = children.reduce(
        (sum, child) => ({
          done: sum.done + (child.total > 0 ? child.done : child.status === "completed" ? 1 : 0),
          total: sum.total + (child.total > 0 ? child.total : 1),
        }),
        { done: 0, total: 0 },
      );
      const fromChildren: PlanStatus | null =
        leaves.total === 0
          ? null
          : children.every((child) => child.status === "completed")
            ? "completed"
            : leaves.done > 0 || children.some((child) => child.status !== "pending")
              ? "running"
              : "pending";
      return {
        id,
        title: item.title,
        status:
          furthest(item.status, document?.status ?? null, fromChildren, stepFor(item.title)) ??
          "pending",
        docPath,
        docMissing: document === null,
        sourcePath,
        children,
        done: leaves.done,
        total: leaves.total,
      };
    });
  };

  const phases = root.items.filter(isPhaseItem);
  // Once a plan has phases, its other sections count only for the checklists in them.
  const nodes = build(
    phases.length < 2
      ? root.items
      : root.items.filter((item) => isPhaseItem(item) || hasTasks([item])),
    rootPath,
    rootPath,
    0,
  );
  const share = (node: PlanNode) =>
    node.status === "completed" ? 1 : node.total === 0 ? 0 : node.done / node.total;
  return {
    tree: {
      path: rootPath,
      title: root.title ?? baseName(rootPath).replace(/\.\w+$/, ""),
      nodes,
      done: nodes.filter((node) => node.status === "completed").length,
      progress:
        nodes.length === 0 ? 0 : nodes.reduce((sum, node) => sum + share(node), 0) / nodes.length,
    },
    otherSteps: steps.filter((step) => !matched.has(step.id)),
  };
}

const MARKDOWN_PATH = /[^\s"'`()<>[\]|,;=]+\.md\b/g;
const CHANGE_FOLDER = /(?:^|[\n;&|(])\s*cd\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|)]+))/g;

/** The Markdown files a text names. */
export const markdownPaths = (text: string): string[] =>
  (text.match(MARKDOWN_PATH) ?? [])
    .map((path) => path.replace(/^@/, ""))
    .filter((path) => !/:\/\/|\*/.test(path));

/** The Markdown files a shell command names, each from the folder the command had moved to. */
export function commandMarkdownPaths(command: string): string[] {
  const inside = (folder: string | null, path: string) =>
    folder === null
      ? path
      : /^(?:[\\/~]|[a-z]:)/i.test(folder)
        ? resolveMarkdownLinkPath(path, folder)
        : resolveMarkdownLinkPath(path, `${folder.replace(/\/+$/, "")}/`);
  const paths: string[] = [];
  let folder: string | null = null;
  let from = 0;
  for (const move of command.matchAll(CHANGE_FOLDER)) {
    const before = folder;
    paths.push(
      ...markdownPaths(command.slice(from, move.index)).map((path) => inside(before, path)),
    );
    folder = inside(folder, move[1] ?? move[2] ?? move[3]!);
    from = move.index + move[0].length;
  }
  const last = folder;
  return [...paths, ...markdownPaths(command.slice(from)).map((path) => inside(last, path))];
}

const isPhaseItem = (item: PlanItem) =>
  isPhaseTitle(item.title) || (item.link !== null && isPhaseFile(item.link.path));

const isTrackedItem = (item: PlanItem): boolean =>
  item.strong || isPhaseItem(item) || item.children.some(isTrackedItem);

const hasTasks = (items: ReadonlyArray<PlanItem>): boolean =>
  items.some((item) => item.isTask || hasTasks(item.children));

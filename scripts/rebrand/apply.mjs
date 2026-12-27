#!/usr/bin/env node
// Turns an upstream checkout into Codepit, in place. Safe to run again.
// usage: node scripts/rebrand/apply.mjs [checkout]
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  BINARY_RENAMES,
  transform,
  transformDocs,
  transformLockfile,
  transformPatch,
} from "./transform.mjs";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const root = NodePath.resolve(process.argv[2] ?? NodePath.join(here, "../.."));
const git = (...args) =>
  NodeChildProcess.execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });

/** Upstream's own branding, promotion and repository automation. */
const DELETE = [
  "TRADEMARK.md",
  "apps/marketing",
  ".github/readme",
  ".github/VOUCHED.td",
  ".github/TRIAGE_EXEMPTIONS.td",
  ".github/ISSUE_TEMPLATE",
  ".agents/skills/launch-video",
  ".agents/skills/contribution-triage",
];

/** Left exactly as they are: other people's code and notices, and these rules. */
const SKIP = [
  ".repos/",
  "third-party-licenses/",
  "scripts/rebrand/",
  "THIRD_PARTY_NOTICES.md",
  "LICENSE",
];

/** Edits the naming rules cannot express, applied to the renamed tree. */
const PATCHES = [
  {
    file: "third-party-licenses.config.json",
    from: '"customNotices": [\n',
    to:
      '"customNotices": [\n    {\n      "name": "Codepit base source",\n      "bundles": ["desktop", "mobile", "web"],\n' +
      '      "license": "MIT",\n      "sourceUrl": "https://github.com/iyy0v/codepit",\n' +
      '      "noticeFile": "third-party-licenses/codepit-base.LICENSE"\n    },\n',
    unless: "Codepit base source",
  },
  {
    file: "AGENTS.md",
    from: "We have over 500,000 users who love Codepit. It's important",
    to: "It's important",
    optional: true,
  },
  {
    file: "AGENTS.md",
    from: " (our MIT license covers source code only, not Codepit's trademarks or branding; see [TRADEMARK.md](TRADEMARK.md))",
    to: "",
    optional: true,
  },
  { file: "AGENTS.md", from: "## A note from Theo", to: "## Design taste", optional: true },
  {
    file: "AGENTS.md",
    from: "Theo, Julius, and",
    to: "the Codepit maintainers and",
    optional: true,
  },
  {
    file: "apps/server/src/cloud/npmRelease.ts",
    from: 'const npmPath = yield* resolveCommandPath("npm");',
    to: "const npmPath: string | null = null; // Codepit is not on npm.",
  },
  {
    file: "apps/server/src/cloud/npmRelease.ts",
    from: 'import { resolveCommandPath } from "@codepit/shared/shell";\n',
    to: "",
    optional: true,
  },
  {
    file: "package.json",
    from: '"build:marketing": "vp run --filter @codepit/marketing build",',
    to: "",
    optional: true,
  },
  {
    file: "package.json",
    from: '"check": "vp run --filter @codepit/marketing typecheck && effect-tsgo vp check",',
    to: '"check": "effect-tsgo vp check",',
    optional: true,
  },
];

for (const entry of DELETE)
  NodeFS.rmSync(NodePath.join(root, entry), { recursive: true, force: true });

const tracked = git("ls-files", "-z", "--stage")
  .split("\0")
  .filter(Boolean)
  .map((line) => ({ mode: line.slice(0, 6), file: line.slice(line.indexOf("\t") + 1) }));

const emptied = new Set();
for (const { mode, file } of tracked) {
  if (SKIP.some((prefix) => file === prefix || (prefix.endsWith("/") && file.startsWith(prefix))))
    continue;
  const source = NodePath.join(root, file);
  const stat = NodeFS.lstatSync(source, { throwIfNoEntry: false });
  if (!stat) continue;
  const target = NodePath.join(root, transform(file));
  const moved = target !== source;
  if (moved) {
    NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
    emptied.add(NodePath.dirname(source));
  }
  if (mode === "120000") {
    const link = transform(NodeFS.readlinkSync(source));
    NodeFS.rmSync(source);
    NodeFS.symlinkSync(link, target);
    continue;
  }
  if (!stat.isFile()) continue;
  const bytes = NodeFS.readFileSync(source);
  let next = bytes;
  if (!bytes.includes(0)) {
    const text = bytes.toString("utf8");
    const isLockfile = /(?:^|\/)(?:pnpm-lock\.yaml|Cargo\.lock|Podfile\.lock)$/.test(file);
    const renamed = isLockfile
      ? transformLockfile(text)
      : file.startsWith("patches/")
        ? transformPatch(text)
        : file.endsWith(".md")
          ? transformDocs(transform(text))
          : transform(text);
    if (renamed !== text) next = Buffer.from(renamed, "utf8");
  }
  if (file.endsWith(".wasm")) {
    next = Buffer.from(bytes);
    for (const [from, to] of BINARY_RENAMES) {
      for (let at = next.indexOf(from); at >= 0; at = next.indexOf(from, at + 1))
        next.write(to, at);
    }
  }
  if (moved) {
    NodeFS.renameSync(source, target);
    if (next !== bytes) NodeFS.writeFileSync(target, next);
  } else if (next !== bytes) {
    NodeFS.writeFileSync(target, next);
  }
}

// Directories left behind by the moves, deepest first.
for (const directory of [...emptied].sort((a, b) => b.length - a.length)) {
  for (let current = directory; current !== root; current = NodePath.dirname(current)) {
    if (!NodeFS.existsSync(current) || NodeFS.readdirSync(current).length > 0) break;
    NodeFS.rmdirSync(current);
  }
}

// Files that are Codepit's own: README, license, notices, icons.
NodeFS.cpSync(NodePath.join(here, "overlay"), root, { recursive: true, force: true });

for (const { file, from, to, optional, unless } of PATCHES) {
  const target = NodePath.join(root, file);
  const text = NodeFS.existsSync(target) ? NodeFS.readFileSync(target, "utf8") : "";
  if (unless && text.includes(unless)) continue;
  if (text.includes(from)) NodeFS.writeFileSync(target, text.replace(from, to));
  else if (!optional && !text.includes(to))
    console.warn(`rebrand: patch no longer applies to ${file}: ${from}`);
}

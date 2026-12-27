#!/usr/bin/env node
// Translation catalogs are keyed by a hash of the English text, so renaming the text renames
// the keys. This regenerates en.json and carries each translation over to its new key.
// usage: node scripts/rebrand/catalogs.mjs <ref with the original catalogs>...
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { transform } from "./transform.mjs";

const root = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");
const refs = process.argv.slice(2);
if (refs.length === 0) throw new Error("pass the ref that holds the original catalogs");

function readAt(ref, file) {
  try {
    const text = NodeChildProcess.execFileSync("git", ["-C", root, "show", `${ref}:${file}`], {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(transform(text));
  } catch {
    return {};
  }
}

for (const app of ["apps/web", "apps/mobile", "apps/desktop"]) {
  const directory = `${app}/src/i18n/translations`;
  NodeChildProcess.execFileSync("node", ["node_modules/gt/bin/main.js", "generate"], {
    cwd: NodePath.join(root, app),
    stdio: "inherit",
  });
  const english = JSON.parse(
    NodeFS.readFileSync(NodePath.join(root, directory, "en.json"), "utf8"),
  );
  for (const name of NodeFS.readdirSync(NodePath.join(root, directory))) {
    if (name === "en.json" || !name.endsWith(".json")) continue;
    const file = `${directory}/${name}`;
    const byText = new Map();
    const byKey = {};
    // Later refs win.
    for (const ref of refs) {
      const source = readAt(ref, `${directory}/en.json`);
      const translated = readAt(ref, file);
      for (const [key, value] of Object.entries(source)) {
        if (!(key in translated)) continue;
        byText.set(JSON.stringify(value), translated[key]);
        byKey[key] = translated[key];
      }
    }
    let missing = 0;
    const out = {};
    for (const [key, value] of Object.entries(english)) {
      const found = byText.get(JSON.stringify(value)) ?? byKey[key];
      if (found === undefined) missing += 1;
      out[key] = found ?? value;
    }
    NodeFS.writeFileSync(NodePath.join(root, file), `${JSON.stringify(out, null, 2)}\n`);
    if (missing > 0) console.log(`${file}: ${missing} strings left in English`);
  }
}

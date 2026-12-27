// Codepit: builds the pasta that connects project VPNs to the host, so users don't have to install
// passt. Static, because the AppImage runs on distributions with other C libraries.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const REPOSITORY = "https://passt.top/passt";
const VERSION = "2026_06_11.a9c61ff";
const COMMIT = "a9c61ffaf15347b8dfcc2347c5440e4b0e82333b";

// oxlint-disable-next-line codepit/no-global-process-runtime -- The native compiler targets the actual host; this script has no Effect runtime.
const hostArch = process.arch;
// oxlint-disable-next-line codepit/no-global-process-runtime -- Native compilation only runs on the actual Linux host.
const hostPlatform = process.platform;

const { values } = NodeUtil.parseArgs({
  options: { output: { type: "string" }, arch: { type: "string", default: hostArch } },
});

const run = (command, args, cwd) =>
  NodeChildProcess.execFileSync(command, args, { cwd, stdio: ["ignore", "ignore", "inherit"] });

if (hostPlatform === "linux") {
  const machine = { x64: 62, arm64: 183 }[values.arch];
  if (machine === undefined) throw new Error(`Unsupported Linux architecture: ${values.arch}`);
  // pasta looks for the .avx2 one next to itself.
  const programs = values.arch === "x64" ? ["passt", "passt.avx2"] : ["passt"];
  const cache = NodeURL.fileURLToPath(
    new URL(`../../../native/passt/build/${COMMIT}-${values.arch}/`, import.meta.url),
  );
  const output = values.output ?? NodePath.join(cache, "out");
  const isBuilt = (name) => {
    try {
      const header = NodeFS.readFileSync(NodePath.join(cache, name)).subarray(0, 20);
      return header.toString("hex", 0, 6) === "7f454c460201" && header.readUInt16LE(18) === machine;
    } catch {
      return false;
    }
  };

  if (!programs.every(isBuilt)) {
    NodeFS.rmSync(cache, { recursive: true, force: true });
    NodeFS.mkdirSync(cache, { recursive: true });
    // Git checks what it fetched against the commit's hash.
    run("git", ["init", "--quiet"], cache);
    run("git", ["fetch", "--quiet", "--depth=1", REPOSITORY, COMMIT], cache);
    run("git", ["checkout", "--quiet", "--detach", COMMIT], cache);
    try {
      run(
        "make",
        [
          "-j4",
          ...programs,
          `CC=${process.env.CC || "cc"}`,
          `VERSION=${VERSION}`,
          "CPPFLAGS=-DGLIBC_NO_STATIC_NSS",
          "CFLAGS=-static",
          "LDFLAGS=-s",
        ],
        cache,
      );
    } catch (cause) {
      throw new Error(
        "Building pasta requires make, a C compiler and the static C library (Fedora: glibc-static).",
        { cause },
      );
    }
    if (!programs.every(isBuilt))
      throw new Error(`C compiler did not produce a Linux ${values.arch} executable.`);
  }

  NodeFS.rmSync(output, { recursive: true, force: true });
  NodeFS.mkdirSync(output, { recursive: true });
  for (const name of programs) {
    const target = NodePath.join(output, name.replace("passt", "pasta"));
    NodeFS.copyFileSync(NodePath.join(cache, name), target);
    NodeFS.chmodSync(target, 0o755);
  }
  NodeFS.cpSync(NodePath.join(cache, "LICENSES"), NodePath.join(output, "LICENSES"), {
    recursive: true,
  });
  NodeFS.writeFileSync(
    NodePath.join(output, "SOURCE.txt"),
    `pasta is part of passt ${VERSION}, unmodified and linked statically with the GNU C Library.
passt is licensed under GPL-2.0-or-later and BSD-3-Clause; see LICENSES.

Its source code:
  git clone ${REPOSITORY}
  git checkout ${COMMIT}
`,
  );
}

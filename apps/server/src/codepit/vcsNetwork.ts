// Codepit: which Git and forge commands go through a project's VPN. Everything else Git does is
// local and runs many times a minute, so it is left alone.
import * as Effect from "effect/Effect";

import type { AgentNetworkShape, NetworkedCommand } from "../process/agentNetwork.ts";

const REMOTE_COMMANDS = new Set(["clone", "fetch", "lfs", "ls-remote", "pull", "push"]);
const OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
/** Polls and sweeps, which must not bring a VPN up or ask for its login. */
const BACKGROUND_FETCHES = new Set([
  "GitVcsDriver.fetchRemoteForStatus",
  "GitVcsDriver.fetchRemoteForStatus.download",
  "GitVcsDriver.fetchRemoteTrackingBranch",
]);

/** Null when the command stays on this machine; otherwise whether it may bring the VPN up. */
export function vcsNetworkUse(input: {
  readonly operation: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}): { readonly connect: boolean } | null {
  if (input.command !== "git") {
    return /^(--)?version$/.test(input.args[0] ?? "") ? null : { connect: false };
  }
  let at = 0;
  while (input.args[at]?.startsWith("-")) at += OPTIONS_WITH_VALUE.has(input.args[at]!) ? 2 : 1;
  const name = input.args[at] ?? "";
  if (name === "submodule") {
    return input.args.slice(at + 1).some((arg) => arg === "update" || arg === "add")
      ? { connect: true }
      : null;
  }
  if (!REMOTE_COMMANDS.has(name)) return null;
  return { connect: name !== "ls-remote" && !BACKGROUND_FETCHES.has(input.operation) };
}

export const onVcsNetwork = Effect.fnUntraced(function* (
  network: AgentNetworkShape,
  input: Parameters<typeof vcsNetworkUse>[0] & { readonly cwd: string },
  launch: NetworkedCommand,
) {
  const use = vcsNetworkUse(input);
  if (use === null) return launch;
  return yield* network.reach(input.cwd, launch, use);
});

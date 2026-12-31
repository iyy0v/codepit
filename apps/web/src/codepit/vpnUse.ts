import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import {
  codepitFolderChoice,
  type CodepitVpnActInput,
  type CodepitVpnAssignInput,
  type CodepitVpnState,
} from "@codepit/contracts/codepit";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import * as Cause from "effect/Cause";

import { toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { codepitVpnAct, codepitVpnAssign } from "./codepitRpc";

const HOST_NETWORK = "this machine's own network";

/** The VPN a folder uses. A branch folder lies elsewhere, and follows its workspace. */
export function vpnOf(
  state: CodepitVpnState,
  folder: string,
  workspaceFolder: string,
): string | null {
  const choice =
    codepitFolderChoice(state.folders, folder) ??
    codepitFolderChoice(state.folders, workspaceFolder);
  return choice === undefined ? state.defaultProfileId : choice.profileId;
}

export function networkName(state: CodepitVpnState, id: string | null): string {
  if (id === null) return HOST_NETWORK;
  return state.profiles.find((profile) => profile.id === id)?.name ?? "a VPN that was removed";
}

export function reportVpnFailure(title: string, cause: Cause.Cause<unknown>) {
  const error = Cause.squash(cause);
  const detail =
    typeof error === "object" && error !== null && "detail" in error ? error.detail : null;
  toastManager.add({
    type: "error",
    title,
    ...(typeof detail === "string" ? { description: detail } : {}),
  });
}

export async function actOnVpn(environmentId: EnvironmentId, input: CodepitVpnActInput) {
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitVpnAct,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag === "Failure") reportVpnFailure("Could not change the VPN", result.cause);
}

/** Choosing a VPN also connects it. */
export async function chooseVpn(environmentId: EnvironmentId, input: CodepitVpnAssignInput) {
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitVpnAssign,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag === "Failure") reportVpnFailure("Could not choose the VPN", result.cause);
}

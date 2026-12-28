import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { CodepitDockerContainer } from "@codepit/contracts/codepit";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { codepitDockerList } from "../codepitRpc";
import { inside } from "../folders";

export async function listContainers(environmentId: EnvironmentId) {
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitDockerList,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  return result._tag === "Success" ? result.value : null;
}

/** Started by a Compose file in this folder or under it. */
export const isComposedIn = (container: CodepitDockerContainer, folder: string) =>
  container.composeWorkingDir !== null && inside(container.composeWorkingDir, folder);

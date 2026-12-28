import { useEffect, useState } from "react";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";

import { toastManager } from "../components/ui/toast";
import { useAllEnvironmentProjectSnapshotsReady } from "../state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { useCodepitStore, readCodepitState } from "./codepitStore";
import { importHerdrSession } from "./herdrImport";

let running = false;

/** Resolves true once herdr's session file was read, whether or not it held anything new. */
export async function runHerdrImport(
  environmentId: EnvironmentId,
  quietWhenMissing: boolean,
): Promise<boolean> {
  if (running) return false;
  running = true;
  try {
    const report = await importHerdrSession(environmentId);
    if (quietWhenMissing && report.readFailed) return false;
    if (!report.found) {
      if (report.problems.length > 0 || !quietWhenMissing) {
        toastManager.add({
          type: report.problems.length > 0 ? "error" : "info",
          title: "No herdr session to import",
          description: report.problems[0] ?? "herdr has no saved session on this machine.",
        });
      }
      return !report.readFailed;
    }
    const counts = `${report.workspaces} workspaces, ${report.agents} agents, ${report.terminals} terminals`;
    toastManager.add({
      type: report.problems.length > 0 ? "warning" : "success",
      title: report.workspaces > 0 ? "Imported from herdr" : "herdr is already imported",
      description: [
        report.workspaces > 0 ? counts : null,
        (report.refreshedFolders ?? 0) > 0 ? "Its Claude conversations are up to date." : null,
        ...report.problems,
      ]
        .filter(Boolean)
        .join(" "),
    });
    return true;
  } finally {
    running = false;
  }
}

/** Brings herdr's spaces in on the first run, once the environment's projects and agents load. */
export function useHerdrAutoImport() {
  const environmentId = usePrimaryEnvironmentId();
  const projectsReady = useAllEnvironmentProjectSnapshotsReady();
  const providers = useEnvironmentProviders();
  const providersReady = environmentId !== null && (providers.get(environmentId)?.length ?? 0) > 0;
  const offered = useCodepitStore((state) => state.herdrImportOffered);
  const hasHerdr = useCodepitStore((state) =>
    state.workspaces.some((workspace) => workspace.origin?.startsWith("herdr:")),
  );

  const [attempt, setAttempt] = useState(0);

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- waits for the server's projects and agents before reading herdr's session file
  useEffect(() => {
    if (offered || attempt > 5 || environmentId === null || !projectsReady || !providersReady) {
      return;
    }
    if (hasHerdr) {
      readCodepitState().setHerdrImportOffered();
      return;
    }
    let retry: ReturnType<typeof setTimeout> | undefined;
    void runHerdrImport(environmentId, true).then((read) => {
      if (read) readCodepitState().setHerdrImportOffered();
      else retry = setTimeout(() => setAttempt((current) => current + 1), 3000);
    });
    return () => clearTimeout(retry);
  }, [attempt, environmentId, hasHerdr, offered, projectsReady, providersReady]);
}

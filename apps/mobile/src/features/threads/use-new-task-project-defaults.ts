import { resolveFilesystemReadAccess } from "@codepit/client-runtime/state/filesystem";
import { isScratchProject } from "@codepit/client-runtime/state/projects";
import type { EnvironmentProject } from "@codepit/client-runtime/state/shell";
import type { ProjectReadFileResult } from "@codepit/contracts/project";
import { DEFAULT_SERVER_SETTINGS } from "@codepit/contracts/settings";
import { CODEPIT_PROJECT_FILE_NAME } from "@codepit/contracts/codepitProjectFile";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@codepit/shared/projectSettings";
import { parseCodepitProjectFile } from "@codepit/shared/codepitProjectFile";

import { useMessages } from "gt-react-native";

import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { useProjectHasThreads } from "../../state/project-has-threads";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";

/**
 * A project's new-task defaults: server settings merged with its codepit.json. The
 * new-task flow and the home pending-drafts list both read the default
 * workspace mode here, so a draft that never picked one shows what it sends.
 * Every read is a shared per-environment or per-project atom.
 */
export function useNewTaskProjectDefaults(project: EnvironmentProject | null) {
  const m = useMessages();
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const isScratch =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const hasWorkspace = project !== null && project.workspaceRoot !== "";
  const fileAccessSession = useEnvironmentQuery(
    hasWorkspace ? environmentSession.sessionStateAtom(project.environmentId) : null,
  );
  const fileEnvironment = useEnvironmentConnection(project?.environmentId ?? null);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.connection,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    m,
  );
  const fileAccessPending = hasWorkspace && fileAccess.isPending;
  const codepitProjectFileQuery = useEnvironmentQuery(
    fileAccess.canReadFiles && hasWorkspace
      ? projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: {
            cwd: project.workspaceRoot,
            relativePath: CODEPIT_PROJECT_FILE_NAME,
            allowMissing: true,
          },
        })
      : null,
  );
  const codepitProjectFileData = codepitProjectFileQuery.data as ProjectReadFileResult | null;
  const codepitProjectFile =
    codepitProjectFileData === null ||
    codepitProjectFileData.exists === false ||
    codepitProjectFileData.truncated
      ? null
      : parseCodepitProjectFile(codepitProjectFileData.contents);
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
    project,
    codepitProjectFile,
  );
  const projectHasThreads = useProjectHasThreads(project);
  const defaultWorkspaceMode = isScratch
    ? "local"
    : resolveNewThreadEnvMode({
        projectSettings,
        workspaceRoot: project?.workspaceRoot ?? null,
        newProjectsRoot: serverConfig?.newProjectsRoot,
        projectHasThreads,
      });
  // While codepit.json loads, the environment default is provisional; codepit.json may replace it.
  const defaultWorkspaceModeSettled =
    projectSettings.sources.defaultThreadEnvMode !== "environment" ||
    (!codepitProjectFileQuery.isPending && !fileAccessPending);
  const retryFailedProjectFile = () => {
    if (codepitProjectFileQuery.error !== null && !codepitProjectFileQuery.isPending) {
      codepitProjectFileQuery.refresh();
    }
  };
  return {
    serverConfig,
    isScratch,
    projectSettings,
    defaultWorkspaceMode,
    defaultWorkspaceModeSettled,
    retryFailedProjectFile,
  };
}

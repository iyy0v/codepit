import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import {
  CODEPIT_PROJECT_FILE_NAME,
  type CodepitProjectFile,
  type CodepitProjectFileScript,
} from "@codepit/contracts/codepitProjectFile";
import { parseCodepitProjectFile } from "@codepit/shared/codepitProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<CodepitProjectFileScript> = [];

export interface CodepitProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: CodepitProjectFile | null;
  scripts: ReadonlyArray<CodepitProjectFileScript>;
  refresh: () => void;
}

export function useCodepitProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): CodepitProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    CODEPIT_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseCodepitProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}

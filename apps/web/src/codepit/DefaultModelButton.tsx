import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@codepit/contracts/auth";
import type { EnvironmentId, ProjectId } from "@codepit/contracts/baseSchemas";
import type { ModelSelection } from "@codepit/contracts/modelSelection";
import { draftModelPickMatchesThread } from "@codepit/shared/model";
import { resolveProjectSettings } from "@codepit/shared/projectSettings";
import { CheckIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { useUpdateEnvironmentSettings } from "../hooks/useSettings";
import { useProject } from "../state/entities";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";

/** Makes the shown agent, model and reasoning the ones that new chats start with. */
export function DefaultModelButton(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly selection: ModelSelection;
}) {
  const { environmentId, projectId, selection } = props;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const project = useProject(projectId === null ? null : { environmentId, projectId });
  const canChange = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useUpdateEnvironmentSettings(environmentId);
  if (settings === null || !canChange) return null;

  const resolved = resolveProjectSettings(settings, projectId, project);
  const current = resolved.settings.defaultModelSelection;
  // A project's own default would hide a new one for the whole machine.
  const ofProject = projectId !== null && resolved.overrides.defaultModelSelection !== undefined;
  const where = ofProject ? "new chats in this project" : "new chats";
  return (
    <div className="flex h-9 shrink-0 items-center border-t px-2 text-xs text-muted-foreground">
      {current !== null && draftModelPickMatchesThread(selection, current) ? (
        <span className="flex items-center gap-1.5 px-1.5">
          <CheckIcon className="size-3.5" aria-hidden="true" />
          Default for {where}
        </span>
      ) : (
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            update(
              ofProject
                ? {
                    projectSettingsOverrides: {
                      [projectId]: { ...resolved.overrides, defaultModelSelection: selection },
                    },
                  }
                : { defaultModelSelection: selection },
            )
          }
        >
          Use for {where}
        </Button>
      )}
    </div>
  );
}

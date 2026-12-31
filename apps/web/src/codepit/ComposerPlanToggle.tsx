import type { ScopedThreadRef } from "@codepit/contracts/environment";
import { ListChecksIcon } from "lucide-react";

import { ComposerControl, ComposerControlIcon } from "../components/chat/ComposerControl";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import { useQuietThreadShell } from "../state/entities";

/**
 * Codepit: switches the next turn between Plan mode (the agent researches and proposes a plan
 * without editing) and the default mode. The choice sticks to the thread once sent.
 */
export function ComposerPlanToggle(props: {
  readonly target: ComposerThreadTarget | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly size: "sm" | "xs";
}) {
  const draftMode = useComposerDraftStore((store) =>
    props.target === null ? null : (store.getComposerDraft(props.target)?.interactionMode ?? null),
  );
  const threadMode = useQuietThreadShell(props.threadRef)?.interactionMode ?? null;
  const planning = (draftMode ?? threadMode) === "plan";
  if (props.target === null) return null;
  const target = props.target;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ComposerControl
            data-composer-pinned=""
            size={props.size}
            className={
              planning
                ? "ps-1.5 text-info-foreground"
                : "ps-1.5 @max-[240px]/composer-surface:hidden"
            }
            aria-pressed={planning}
            aria-label={planning ? "Plan mode on" : "Plan mode off"}
            onClick={() =>
              useComposerDraftStore
                .getState()
                .setInteractionMode(target, planning ? "default" : "plan")
            }
          />
        }
      >
        <ComposerControlIcon icon={ListChecksIcon} size={props.size} className="text-current" />
        <span data-composer-control-label className="@max-[440px]/composer-surface:hidden">
          Plan
        </span>
      </TooltipTrigger>
      <TooltipPopup side="top">
        {planning
          ? "Plan mode: the agent plans without changing files. Click to turn off."
          : "Turn on Plan mode: the agent proposes a plan before changing anything."}
      </TooltipPopup>
    </Tooltip>
  );
}

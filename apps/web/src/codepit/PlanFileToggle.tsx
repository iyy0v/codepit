import { scopedThreadKey } from "@codepit/client-runtime/environment";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import { useGT } from "gt-react";
import { ListTreeIcon } from "lucide-react";

import { FileSurfaceAction } from "../components/files/fileSurfaceChrome";
import { readCodepitState, useCodepitStore } from "./codepitStore";

/** Codepit: shows the open Markdown file as this chat's plan, in the phase list beside it. */
export function PlanFileToggle(props: {
  readonly threadRef: ScopedThreadRef;
  readonly path: string;
}) {
  const gt = useGT();
  const threadKey = scopedThreadKey(props.threadRef);
  const pressed = useCodepitStore((state) => state.planByThread[threadKey] === props.path);
  return (
    <FileSurfaceAction
      label={pressed ? gt`Stop using as this chat's plan` : gt`Use as this chat's plan`}
      pressed={pressed}
      onPress={() => {
        readCodepitState().setThreadPlan(threadKey, pressed ? undefined : props.path);
        if (!pressed) readCodepitState().setPhaseRailCollapsed(false);
      }}
    >
      <ListTreeIcon className="size-3.5" />
    </FileSurfaceAction>
  );
}

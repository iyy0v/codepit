import { AuthTerminalReadScope } from "@codepit/contracts/auth";
import type { ProviderTurnId } from "@codepit/contracts/baseSchemas";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import type { ThreadStructure } from "@codepit/client-runtime/state/models";
import * as DateTime from "effect/DateTime";

import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { useThreadStructureValue } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { formatTime, formatTokens } from "./tools/usage";
import { UsageBreakdown } from "./tools/UsageBreakdown";

/** Time and tokens of the turn a reply ended, opening what they went to. */
export function ReplyUsage(props: {
  readonly threadRef: ScopedThreadRef;
  readonly providerTurnId: ProviderTurnId;
}) {
  const { threadRef, providerTurnId } = props;
  const canRead = useEnvironmentScope(threadRef.environmentId, AuthTerminalReadScope);
  const turn = useThreadStructureValue(
    threadRef,
    (structure: ThreadStructure | null) =>
      structure?.providerTurns.find((candidate) => candidate.id === providerTurnId) ?? null,
  );
  if (turn?.startedAt == null || turn.completedAt == null) return null;
  const fromMs = DateTime.toEpochMillis(turn.startedAt);
  const toMs = DateTime.toEpochMillis(turn.completedAt);
  const usage = turn.turnTokenUsage;
  const tokens =
    usage === undefined || usage.localCommand === true
      ? 0
      : (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
  const label = `${formatTime(toMs - fromMs)}${tokens > 0 ? ` · ${formatTokens(tokens)} tokens` : ""}`;
  if (!canRead || tokens === 0) return <span className="text-muted-foreground">{label}</span>;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="xs" variant="ghost-muted" />}
        aria-label={`Usage of this reply: ${label}`}
      >
        {label}
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" className="w-80">
        {/* Its height is known before the numbers are, so it opens on the side with room. */}
        <div className="min-h-96">
          <UsageBreakdown
            environmentId={threadRef.environmentId}
            input={{
              chatId: `thread:${threadRef.threadId}`,
              sinceMs: fromMs,
              span: { fromMs, toMs },
            }}
            empty="The details of this reply are no longer on this machine."
          />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

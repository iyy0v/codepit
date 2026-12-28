import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import { useEffect, useState } from "react";

import { UsageLimitsSection } from "../../components/usage/UsageLimits";
import { Button } from "../../components/ui/button";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useCodepitStore, type CodepitTab } from "../codepitStore";
import {
  allTokens,
  formatWhen,
  messageTitle,
  rangeStart,
  sumTotals,
  summarize,
  USAGE_RANGES,
  type UsageRange,
  useUsageChat,
} from "./usage";
import { PRICE_NOTE, USAGE_SECTION_TITLE, UsageBreakdown } from "./UsageBreakdown";
import { UsageDrilldown, UsageRows, Waiting } from "./UsageDrilldown";

const NO_HIDDEN_PROVIDERS = new Set<never>();
const TOP_MESSAGES = 3;

function ThisChat(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly sinceMs: number;
}) {
  const { environmentId, sinceMs } = props;
  const chatId = `thread:${props.threadId}`;
  const [startMs, setStartMs] = useState<number | null>(null);
  const read = useUsageChat(environmentId, { chatId, sinceMs });
  return (
    <section className="flex flex-col gap-2">
      <h3 className={USAGE_SECTION_TITLE}>This chat</h3>
      {startMs !== null ? (
        <>
          <Button
            size="xs"
            variant="ghost-muted"
            className="self-start"
            onClick={() => setStartMs(null)}
          >
            Back to this chat
          </Button>
          <UsageBreakdown
            environmentId={environmentId}
            input={{ chatId, sinceMs, span: { fromMs: startMs, toMs: startMs } }}
            empty="This message is outside the chosen days."
          />
        </>
      ) : read.state !== "ready" ? (
        <Waiting failed={read.state === "failed"} />
      ) : read.value.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nothing in these days.</p>
      ) : (
        <>
          <p className="text-sm tabular-nums">
            {summarize(sumTotals(read.value.map((message) => message.totals)))}
          </p>
          {read.value.length > TOP_MESSAGES ? (
            <p className="text-xs text-muted-foreground">Its most expensive messages:</p>
          ) : null}
          <UsageRows
            rows={read.value
              .toSorted(
                (left, right) =>
                  right.totals.costUsd - left.totals.costUsd ||
                  allTokens(right.totals) - allTokens(left.totals),
              )
              .slice(0, TOP_MESSAGES)
              .map((message, index) => ({
                key: `${message.startMs}:${index}`,
                name: messageTitle(message),
                detail: formatWhen(message.startMs),
                totals: message.totals,
                open: () => setStartMs(message.startMs),
              }))}
          />
        </>
      )}
    </section>
  );
}

export function UsageTool(props: {
  readonly environmentId: EnvironmentId | null;
  readonly tab: CodepitTab | null;
}) {
  const { environmentId, tab } = props;
  const workspaces = useCodepitStore((state) => state.workspaces);
  const [range, setRange] = useState<UsageRange>("today");
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- ticks the clock the reset countdowns count from
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const sinceMs = rangeStart(range, now);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-2">
      <UsageLimitsSection
        selectedEnvironmentIds={null}
        hiddenProviders={NO_HIDDEN_PROVIDERS}
        now={now}
      />
      {environmentId !== null ? (
        <>
          <div className="flex flex-col gap-1.5">
            <ToggleGroup
              aria-label="Days shown"
              value={[range]}
              onValueChange={(value) => {
                const next = USAGE_RANGES.find((entry) => entry.id === value[0]);
                if (next) setRange(next.id);
              }}
            >
              {USAGE_RANGES.map((entry) => (
                <Toggle key={entry.id} value={entry.id}>
                  {entry.label}
                </Toggle>
              ))}
            </ToggleGroup>
            <p className="text-2xs text-muted-foreground">
              {PRICE_NOTE} Cache reads are counted, so token totals run large.
            </p>
          </div>
          {tab?.kind === "agent" ? (
            <ThisChat
              key={tab.threadId}
              environmentId={tab.environmentId}
              threadId={tab.threadId}
              sinceMs={sinceMs}
            />
          ) : null}
          <section className="flex flex-col gap-2">
            <h3 className={USAGE_SECTION_TITLE}>All work on this machine</h3>
            <UsageDrilldown
              key={environmentId}
              environmentId={environmentId}
              workspaces={workspaces.filter(
                (workspace) => !workspace.archivedAt && workspace.environmentId === environmentId,
              )}
              sinceMs={sinceMs}
            />
          </section>
        </>
      ) : null}
    </div>
  );
}

import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  CodepitUsageChatInput,
  CodepitUsageMessage,
  CodepitUsageOverviewInput,
  CodepitUsageTotals,
} from "@codepit/contracts/codepit";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import { formatDuration } from "@codepit/shared/orchestrationTiming";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { codepitUsageChat, codepitUsageOverview } from "../codepitRpc";

export const USAGE_RANGES = [
  { id: "today", label: "Today", days: 1 },
  { id: "week", label: "7 days", days: 7 },
  { id: "month", label: "30 days", days: 30 },
] as const;
export type UsageRange = (typeof USAGE_RANGES)[number]["id"];

export function rangeStart(range: UsageRange, now: number): number {
  const day = new Date(now);
  const { days } = USAGE_RANGES.find((entry) => entry.id === range)!;
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - days + 1).getTime();
}

export const allTokens = (totals: CodepitUsageTotals) =>
  totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens + totals.outputTokens;

export function groupBy<A, K>(list: ReadonlyArray<A>, key: (item: A) => K): Map<K, A[]> {
  const groups = new Map<K, A[]>();
  for (const item of list) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

export function sumTotals(list: ReadonlyArray<CodepitUsageTotals>): CodepitUsageTotals {
  const sum = {
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    costUsd: 0,
    unpricedTokens: 0,
    activeMs: 0,
  };
  for (const totals of list) {
    for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += totals[key];
  }
  return sum;
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
export const formatTokens = (tokens: number) => compact.format(tokens).replace("K", "k");

export function formatPrice(totals: CodepitUsageTotals): string {
  const tokens = allTokens(totals);
  if (tokens > 0 && totals.unpricedTokens === tokens) return "no price";
  const dollars =
    totals.costUsd < 0.01 && totals.costUsd > 0 ? "<$0.01" : `$${totals.costUsd.toFixed(2)}`;
  return totals.unpricedTokens > 0 ? `over ${dollars}` : dollars;
}

/** Whole minutes from an hour on, where seconds only add noise. */
export const formatTime = (ms: number) =>
  ms < 1000
    ? "<1s"
    : formatDuration(ms < 3_600_000 ? Math.round(ms / 1000) * 1000 : ms).replace(
        /(h.*) \d+s$/,
        "$1",
      );

export const summarize = (totals: CodepitUsageTotals) =>
  `${formatTime(totals.activeMs)} · ${formatTokens(allTokens(totals))} tokens · ${formatPrice(totals)}`;

const clock = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
export const formatWhen = (ms: number) => clock.format(ms);

export const messageTitle = (message: CodepitUsageMessage) => message.title || "Message";

type Read<A> =
  | { readonly state: "loading" | "failed"; readonly value: null }
  | { readonly state: "ready"; readonly value: A };

/** Reads from the host now and every minute while shown; a failed refresh keeps what was read. */
function useHostRead<I, A>(
  read: (environmentId: EnvironmentId, input: I) => Promise<A | null>,
  environmentId: EnvironmentId,
  input: I,
): Read<A> {
  const asked = JSON.stringify(input);
  const key = `${environmentId}:${asked}`;
  const [held, setHeld] = useState<{ readonly key: string; readonly value: A | null } | null>(null);
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- reads the host's usage while it is shown
  useEffect(() => {
    let cancelled = false;
    const refresh = () =>
      void read(environmentId, JSON.parse(asked) as I).then((value) => {
        if (cancelled) return;
        setHeld((last) => (value === null && last?.key === key ? last : { key, value }));
      });
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [read, environmentId, asked, key]);
  if (held?.key !== key) return { state: "loading", value: null };
  return held.value === null
    ? { state: "failed", value: null }
    : { state: "ready", value: held.value };
}

async function readOverview(environmentId: EnvironmentId, input: CodepitUsageOverviewInput) {
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitUsageOverview,
    { environmentId, input },
    { reportFailure: false },
  );
  return result._tag === "Success" ? result.value.chats : null;
}

async function readChat(environmentId: EnvironmentId, input: CodepitUsageChatInput) {
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitUsageChat,
    { environmentId, input },
    { reportFailure: false },
  );
  return result._tag === "Success" ? result.value.messages : null;
}

export const useUsageOverview = (environmentId: EnvironmentId, input: CodepitUsageOverviewInput) =>
  useHostRead(readOverview, environmentId, input);

export const useUsageChat = (environmentId: EnvironmentId, input: CodepitUsageChatInput) =>
  useHostRead(readChat, environmentId, input);

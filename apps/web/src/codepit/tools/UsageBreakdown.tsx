import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  CodepitUsageChatInput,
  CodepitUsageMessage,
  CodepitUsageStep,
} from "@codepit/contracts/codepit";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  allTokens,
  formatPrice,
  formatTokens,
  formatWhen,
  groupBy,
  sumTotals,
  summarize,
  useUsageChat,
} from "./usage";

export const USAGE_SECTION_TITLE =
  "text-2xs font-medium tracking-wide text-muted-foreground uppercase";
export const PRICE_NOTE = "Prices are estimates at API prices.";

export function UsageBar({ share }: { readonly share: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
    </div>
  );
}

function Rows(props: {
  readonly title: string;
  readonly rows: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly tokens: number;
    readonly shared?: boolean;
    readonly note?: string;
  }>;
}) {
  const rows = props.rows.filter((row) => row.tokens > 0);
  const top = Math.max(1, ...rows.map((row) => row.tokens));
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <h4 className={USAGE_SECTION_TITLE}>{props.title}</h4>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <li key={row.key} className="flex list-none flex-col gap-0.5 text-xs">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate" title={row.name}>
                {row.name}
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {row.shared ? "≈" : ""}
                {formatTokens(row.tokens)}
                {row.note ? ` · ${row.note}` : ""}
              </span>
            </div>
            <UsageBar share={row.tokens / top} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const NO_TOOL = "Replies without a tool";

function toolRows(steps: ReadonlyArray<CodepitUsageStep>) {
  const rows = new Map<string, { tokens: number; shared: boolean }>();
  for (const step of steps) {
    const parts =
      step.tools.length > 0
        ? step.tools
        : [{ name: NO_TOOL, tokens: allTokens(step.totals), shared: false }];
    for (const { name, tokens, shared } of parts) {
      const row = rows.get(name) ?? { tokens: 0, shared: false };
      rows.set(name, { tokens: row.tokens + tokens, shared: row.shared || shared });
    }
  }
  return [...rows]
    .map(([name, row]) => ({ key: name, name, ...row }))
    .toSorted((left, right) => right.tokens - left.tokens);
}

function subagentRows(steps: ReadonlyArray<CodepitUsageStep>) {
  const byAgent = groupBy(
    steps.filter((step) => step.subagent !== null),
    (step) => step.subagent!.id,
  );
  return [...byAgent].map(([key, own]) => {
    const totals = sumTotals(own.map((step) => step.totals));
    return {
      key,
      name: own[0]!.subagent!.name,
      tokens: allTokens(totals),
      note: formatPrice(totals),
    };
  });
}

function Steps({ steps }: { readonly steps: ReadonlyArray<CodepitUsageStep> }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <section className="flex flex-col gap-1">
      <Button
        size="xs"
        variant="ghost-muted"
        className="self-start"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Chevron className="size-3" aria-hidden="true" />
        {steps.length} step{steps.length === 1 ? "" : "s"}
      </Button>
      {open ? (
        <ol className="flex flex-col gap-1 text-xs">
          {steps.map((step, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- steps only ever append
            <li key={index} className="flex min-w-0 list-none items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate">
                {step.subagent ? (
                  <span className="text-muted-foreground">{step.subagent.name}: </span>
                ) : null}
                {step.tools.length > 0
                  ? step.tools
                      .map(({ name, tokens, shared }) =>
                        shared ? `${name} ≈${formatTokens(tokens)}` : name,
                      )
                      .join(", ")
                  : "Reply"}
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {formatTokens(allTokens(step.totals))} · {formatPrice(step.totals)}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function Breakdown({ messages }: { readonly messages: ReadonlyArray<CodepitUsageMessage> }) {
  const totals = sumTotals(messages.map((message) => message.totals));
  const steps = messages.flatMap((message) => message.steps);
  const tools = toolRows(steps.filter((step) => step.subagent === null));
  const subagents = subagentRows(steps);
  const models = [...new Set(messages.map((message) => message.model).filter(Boolean))];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <p className="text-sm tabular-nums">{summarize(totals)}</p>
        <p className="text-2xs text-muted-foreground">
          {[...models, formatWhen(messages[0]!.startMs)].join(" · ")}
        </p>
      </div>
      <Rows
        title="By type"
        rows={[
          { key: "input", name: "New input", tokens: totals.inputTokens },
          { key: "read", name: "Cache reads", tokens: totals.cacheReadTokens },
          { key: "write", name: "Cache writes", tokens: totals.cacheWriteTokens },
          { key: "thinking", name: "Thinking", tokens: totals.thinkingTokens },
          {
            key: "output",
            name: "Other output",
            tokens: totals.outputTokens - totals.thinkingTokens,
          },
        ]}
      />
      <Rows title="By activity" rows={tools} />
      <Rows title="Subagents" rows={subagents} />
      {steps.length > 0 ? <Steps steps={steps} /> : null}
      <p className="text-2xs text-muted-foreground">
        {PRICE_NOTE}
        {steps.some((step) => step.tools.some((tool) => tool.shared))
          ? " A step that ran several tools is billed as one; ≈ marks its split by size of result."
          : ""}
        {steps.length === 0 ? " This agent reports whole messages, without steps." : ""}
      </p>
    </div>
  );
}

/** What the messages in a span cost, by type, tool, subagent and step. */
export function UsageBreakdown(props: {
  readonly environmentId: EnvironmentId;
  readonly input: CodepitUsageChatInput;
  /** Shown instead when the host holds nothing for the span. */
  readonly empty: ReactNode;
}) {
  const read = useUsageChat(props.environmentId, props.input);
  if (read.state === "ready" && read.value.length > 0) return <Breakdown messages={read.value} />;
  return (
    <p className="text-xs text-muted-foreground">
      {read.state === "loading"
        ? "Adding up…"
        : read.state === "failed"
          ? "Couldn't read agent usage on this machine."
          : props.empty}
    </p>
  );
}

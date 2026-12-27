// oxlint-disable react/no-array-index-key -- a plan is replaced whole
import { TriangleAlertIcon } from "lucide-react";

import type { QueryPlan } from "./queryPlan";

const number = (value: number) =>
  new Intl.NumberFormat("en", { maximumFractionDigits: value < 10 ? 2 : 0 }).format(value);

/** A query's steps, the innermost first to run, with the share of the time each one takes. */
export function PlanView({ plan }: { readonly plan: QueryPlan }) {
  const slowest = plan.steps.reduce((most, step) => Math.max(most, step.share), 0);
  return (
    <div className="flex flex-1 flex-col gap-3 overflow-auto p-4 text-xs select-text">
      <p className="text-muted-foreground">
        {plan.ran
          ? `Ran in ${number(plan.totalMs ?? 0)} ms, planned in ${number(plan.planningMs ?? 0)} ms. What it changed was undone.`
          : "Not run, so these are the planner's guesses. Measure it to see where the time really goes."}
      </p>
      <ol className="flex flex-col">
        {plan.steps.map((step, at) => (
          <li
            key={at}
            className="flex flex-col gap-0.5 border-l border-border py-1.5 pl-3"
            style={{ marginLeft: step.depth * 20 }}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium">{step.title}</span>
              {step.on === null ? null : (
                <span className="font-mono text-muted-foreground">{step.on}</span>
              )}
              <span
                className="h-1.5 w-24 overflow-hidden rounded-full bg-muted"
                title={`${Math.round(step.share * 100)}% of the whole`}
              >
                <span
                  className={`block h-full rounded-full ${step.share === slowest && slowest > 0.2 ? "bg-warning" : "bg-primary/60"}`}
                  style={{ width: `${Math.max(1, step.share * 100)}%` }}
                />
              </span>
              <span className="text-muted-foreground tabular-nums">
                {Math.round(step.share * 100)}% · {number(step.own)} {plan.ran ? "ms" : "cost"} ·{" "}
                {step.rows === null
                  ? `about ${number(step.expectedRows)} rows`
                  : `${number(step.rows)} rows`}
                {step.loops > 1 ? ` · ${number(step.loops)} times` : ""}
              </span>
            </div>
            {step.detail.map((line) => (
              <span key={line} className="font-mono text-muted-foreground">
                {line}
              </span>
            ))}
            {step.warnings.map((warning) => (
              <span key={warning} className="flex items-center gap-1.5 text-warning-foreground">
                <TriangleAlertIcon className="size-3.5 shrink-0" />
                {warning}
              </span>
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}

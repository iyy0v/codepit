import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { CodepitFolderUsage, CodepitUsageTotals } from "@codepit/contracts/codepit";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import { useEffect, useState } from "react";

import { UsageLimitsSection } from "../../components/usage/UsageLimits";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { codepitFolderUsage } from "../codepitRpc";
import { useCodepitStore, type CodepitWorkspace } from "../codepitStore";

const NO_HIDDEN_PROVIDERS = new Set<never>();
const WINDOW_DAYS = 7;
const SECTION_TITLE = "text-2xs font-medium tracking-wide text-muted-foreground uppercase";

const allTokens = (totals: CodepitUsageTotals) =>
  totals.inputTokens + totals.outputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function formatActive(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function breakdown(totals: CodepitUsageTotals): string {
  return [
    `${compact.format(totals.inputTokens)} input`,
    `${compact.format(totals.outputTokens)} output`,
    `${compact.format(totals.cacheWriteTokens)} cache writes`,
    `${compact.format(totals.cacheReadTokens)} cache reads`,
    `${totals.sessions} session${totals.sessions === 1 ? "" : "s"}`,
  ].join(" · ");
}

/** Tokens and active time per workspace folder, from Claude's transcripts on the host. */
function WorkspaceUsage(props: {
  readonly environmentId: EnvironmentId;
  readonly workspaces: ReadonlyArray<CodepitWorkspace>;
}) {
  const { environmentId, workspaces } = props;
  const folders = [...new Set(workspaces.map((workspace) => workspace.cwd))].toSorted();
  const folderKey = folders.join("\n");
  const [usage, setUsage] = useState<ReadonlyArray<CodepitFolderUsage> | null>(null);
  const [failed, setFailed] = useState(false);

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- reads the host's transcripts while the panel is open
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      const now = new Date();
      const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      void runAtomCommand(
        appAtomRegistry,
        codepitFolderUsage,
        {
          environmentId,
          input: {
            folders: folderKey.split("\n").filter(Boolean),
            sinceMs: dayStart - (WINDOW_DAYS - 1) * 86_400_000,
            dayStartMs: dayStart,
          },
        },
        { reportFailure: false },
      ).then((result) => {
        if (cancelled) return;
        setFailed(result._tag !== "Success");
        if (result._tag === "Success") setUsage(result.value.folders);
      });
    };
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [environmentId, folderKey]);

  if (usage === null) {
    return (
      <p className="text-xs text-muted-foreground">
        {failed ? "Couldn't read agent usage on this machine." : "Adding up agent usage…"}
      </p>
    );
  }
  const rows = workspaces
    .flatMap((workspace) => {
      const entry = usage.find((candidate) => candidate.folder === workspace.cwd);
      return entry && entry.window.sessions > 0 ? [{ workspace, entry }] : [];
    })
    // Workspaces sharing a folder share its usage; show it once.
    .filter(
      (row, index, all) =>
        all.findIndex((other) => other.workspace.cwd === row.workspace.cwd) === index,
    )
    .toSorted((left, right) => allTokens(right.entry.window) - allTokens(left.entry.window));
  const top = Math.max(1, ...rows.map((row) => allTokens(row.entry.window)));
  if (rows.length === 0) {
    return <p className="text-xs text-muted-foreground">No agent activity in the last week.</p>;
  }
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map(({ workspace, entry }) => (
        <li key={workspace.cwd} className="flex list-none flex-col gap-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground" dir="auto">
              {workspace.name}
            </span>
            <span className="shrink-0 text-2xs text-muted-foreground">
              today {formatActive(entry.today.activeMs)} · {compact.format(allTokens(entry.today))}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${(allTokens(entry.window) / top) * 100}%` }}
            />
          </div>
          <span className="truncate text-2xs text-muted-foreground" title={breakdown(entry.window)}>
            {WINDOW_DAYS} days: {formatActive(entry.window.activeMs)} active ·{" "}
            {compact.format(allTokens(entry.window))} tokens · {entry.window.sessions} session
            {entry.window.sessions === 1 ? "" : "s"}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function UsageTool({ environmentId }: { readonly environmentId: EnvironmentId | null }) {
  const workspaces = useCodepitStore((state) => state.workspaces);
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- ticks the clock the reset countdowns count from
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const local = workspaces.filter(
    (workspace) => !workspace.archivedAt && workspace.environmentId === environmentId,
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-2">
      <UsageLimitsSection
        selectedEnvironmentIds={null}
        hiddenProviders={NO_HIDDEN_PROVIDERS}
        now={now}
      />
      {environmentId !== null && local.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className={SECTION_TITLE}>By workspace</h3>
          <p className="text-xs text-muted-foreground">
            Claude activity in each workspace's folder, from the session files on this machine.
            Cache reads are counted, so totals run large.
          </p>
          <WorkspaceUsage environmentId={environmentId} workspaces={local} />
        </section>
      ) : null}
    </div>
  );
}

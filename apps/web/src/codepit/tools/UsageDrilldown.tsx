import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { CodepitUsageTotals } from "@codepit/contracts/codepit";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import type { CodepitWorkspace } from "../codepitStore";
import {
  allTokens,
  formatWhen,
  groupBy,
  messageTitle,
  sumTotals,
  summarize,
  useUsageChat,
  useUsageOverview,
} from "./usage";
import { UsageBar, UsageBreakdown } from "./UsageBreakdown";

interface Row {
  readonly key: string;
  readonly name: string;
  readonly detail: string;
  readonly totals: CodepitUsageTotals;
  readonly open: () => void;
}

export function UsageRows({ rows }: { readonly rows: ReadonlyArray<Row> }) {
  const top = Math.max(1, ...rows.map((row) => allTokens(row.totals)));
  return (
    <ul className="-mx-1.5 flex flex-col">
      {rows
        .toSorted((left, right) => allTokens(right.totals) - allTokens(left.totals))
        .map((row) => (
          <li key={row.key} className="list-none">
            <button
              type="button"
              className="flex w-full cursor-pointer flex-col gap-1 rounded-md px-1.5 py-1.5 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
              onClick={row.open}
            >
              <span className="flex w-full min-w-0 items-baseline gap-2">
                <span
                  className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground"
                  dir="auto"
                  title={row.name}
                >
                  {row.name}
                </span>
                <span className="shrink-0 text-2xs text-muted-foreground">{row.detail}</span>
              </span>
              <UsageBar share={allTokens(row.totals) / top} />
              <span className="truncate text-2xs text-muted-foreground tabular-nums">
                {summarize(row.totals)}
              </span>
            </button>
          </li>
        ))}
    </ul>
  );
}

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? "" : "s"}`;

function ChatMessages(props: {
  readonly environmentId: EnvironmentId;
  readonly chatId: string;
  readonly sinceMs: number;
  readonly onOpen: (message: { readonly name: string; readonly startMs: number }) => void;
}) {
  const read = useUsageChat(props.environmentId, { chatId: props.chatId, sinceMs: props.sinceMs });
  if (read.state !== "ready") return <Waiting failed={read.state === "failed"} />;
  return (
    <UsageRows
      rows={read.value.map((message, index) => ({
        key: `${message.startMs}:${index}`,
        name: messageTitle(message),
        detail: formatWhen(message.startMs),
        totals: message.totals,
        open: () => props.onOpen({ name: messageTitle(message), startMs: message.startMs }),
      }))}
    />
  );
}

export function Waiting({ failed }: { readonly failed: boolean }) {
  return (
    <p className="text-xs text-muted-foreground">
      {failed ? "Couldn't read agent usage on this machine." : "Adding up agent usage…"}
    </p>
  );
}

interface Place {
  /** Null is "Elsewhere", outside every workspace. */
  readonly folder?: { readonly path: string | null; readonly name: string };
  readonly chat?: { readonly id: string; readonly name: string };
  readonly message?: { readonly name: string; readonly startMs: number };
}

/** All, then a workspace, a chat and one message, each opening the next. */
export function UsageDrilldown(props: {
  readonly environmentId: EnvironmentId;
  readonly workspaces: ReadonlyArray<CodepitWorkspace>;
  readonly sinceMs: number;
}) {
  const { environmentId, workspaces, sinceMs } = props;
  const [place, setPlace] = useState<Place>({});
  const { folder, chat, message } = place;
  const read = useUsageOverview(environmentId, {
    folders: [...new Set(workspaces.map((workspace) => workspace.cwd))].toSorted(),
    sinceMs,
  });

  const path = [
    { name: "All", place: {} },
    ...(folder ? [{ name: folder.name, place: { folder } }] : []),
    ...(folder && chat ? [{ name: chat.name, place: { folder, chat } }] : []),
    ...(message ? [{ name: message.name, place }] : []),
  ];
  const shown = (() => {
    if (chat && message) {
      return (
        <UsageBreakdown
          environmentId={environmentId}
          input={{
            chatId: chat.id,
            sinceMs,
            span: { fromMs: message.startMs, toMs: message.startMs },
          }}
          empty="This message is outside the chosen days."
        />
      );
    }
    if (chat) {
      return (
        <ChatMessages
          environmentId={environmentId}
          chatId={chat.id}
          sinceMs={sinceMs}
          onOpen={(opened) => setPlace({ ...place, message: opened })}
        />
      );
    }
    if (read.state !== "ready") return <Waiting failed={read.state === "failed"} />;
    if (folder) {
      return (
        <UsageRows
          rows={read.value
            .filter((entry) => entry.folder === folder.path)
            .map((entry) => ({
              key: entry.id,
              name: entry.title,
              detail: count(entry.messages, "message"),
              totals: entry.totals,
              open: () => setPlace({ folder, chat: { id: entry.id, name: entry.title } }),
            }))}
        />
      );
    }
    if (read.value.length === 0) {
      return <p className="text-xs text-muted-foreground">No agent activity in these days.</p>;
    }
    return (
      <UsageRows
        rows={[...groupBy(read.value, (entry) => entry.folder)].map(([owner, chats]) => {
          // Workspaces that share a folder share its usage.
          const names = workspaces
            .filter((workspace) => workspace.cwd === owner)
            .map((workspace) => workspace.name);
          const name = owner === null ? "Elsewhere" : names.join(", ");
          return {
            key: owner ?? "",
            name,
            detail: count(chats.length, "chat"),
            totals: sumTotals(chats.map((entry) => entry.totals)),
            open: () => setPlace({ folder: { path: owner, name } }),
          };
        })}
      />
    );
  })();

  return (
    <div className="flex flex-col gap-2">
      {path.length > 1 ? (
        <nav aria-label="Usage" className="flex min-w-0 items-center gap-1 text-xs">
          {path.map((step, index) => {
            const last = index === path.length - 1;
            return (
              // oxlint-disable-next-line react/no-array-index-key -- the position is the level
              <span key={index} className="flex min-w-0 items-center gap-1 last:flex-1">
                {index > 0 ? (
                  <ChevronRightIcon
                    className="size-3 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : null}
                {last ? (
                  <span aria-current="page" className="truncate font-medium" dir="auto">
                    {step.name}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="max-w-24 min-w-0 cursor-pointer truncate text-muted-foreground hover:text-foreground hover:underline"
                    dir="auto"
                    onClick={() => setPlace(step.place)}
                  >
                    {step.name}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      ) : read.state === "ready" && read.value.length > 0 ? (
        <p className="text-sm tabular-nums">
          {summarize(sumTotals(read.value.map((entry) => entry.totals)))}
        </p>
      ) : null}
      {shown}
    </div>
  );
}

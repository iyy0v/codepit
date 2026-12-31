import { scopeThreadRef } from "@codepit/client-runtime/environment";
import type { EnvironmentThreadShell } from "@codepit/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@codepit/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId } from "@codepit/contracts/baseSchemas";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import { isListedThreadLineage } from "@codepit/contracts/orchestrationV2";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { CheckIcon, HistoryIcon, PlusIcon } from "lucide-react";
import { use, useState } from "react";

import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import { ComposerControl, ComposerControlIcon } from "../components/chat/ComposerControl";
import { RelativeTimeLabel } from "../components/sidebar/SidebarThreadRow";
import { Button } from "../components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../components/ui/combobox";
import { cn } from "../lib/utils";
import { useDestinationThreadShells, useQuietThreadShell } from "../state/entities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { CodepitFrameContext } from "./codepitFrameContext";
import { addAgentTab, openSessionInTab } from "./codepitNavigation";
import { shellStatusPill } from "./codepitStatus";
import { findAgentTab, readCodepitState } from "./codepitStore";

const PAGE = 30;
const MAX_MATCHES = 100;
/** How many older sessions a search reads through. */
const SEARCH_DEPTH = 500;

type Item =
  | { readonly kind: "new" }
  | { readonly kind: "session"; readonly shell: EnvironmentThreadShell };

const NEW_SESSION: Item = { kind: "new" };
const itemKey = (item: Item) => (item.kind === "new" ? "new" : item.shell.id);

function SessionRow({ shell, current }: { shell: EnvironmentThreadShell; current: boolean }) {
  const m = useMessages();
  const pill = shellStatusPill(shell);
  return (
    <>
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {shell.title}
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
        {pill ? (
          <span className={cn("inline-flex items-center gap-1", pill.colorClass)}>
            <span className={cn("size-1.5 rounded-full", pill.dotClass)} />
            {m(pill.label)}
          </span>
        ) : (
          <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(shell)} />
        )}
        {current ? <CheckIcon aria-label="Current session" /> : null}
      </span>
    </>
  );
}

/** Codepit: shows another of the project's chats, or a new one, in the tab this composer is in. */
export function SessionPicker(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Null for a chat that was not sent yet. */
  readonly threadRef: ScopedThreadRef | null;
  readonly draftId: string | null;
  readonly size: "sm" | "xs";
  readonly disabled: boolean;
}) {
  const { environmentId, projectId, threadRef, draftId } = props;
  const router = useRouter();
  const frame = use(CodepitFrameContext);
  const shell = useQuietThreadShell(threadRef);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);

  const shells = useDestinationThreadShells(open).filter(
    (candidate) =>
      candidate.environmentId === environmentId &&
      candidate.projectId === projectId &&
      isListedThreadLineage(candidate.lineage),
  );
  const older = useOlderSettledShelf({
    scopes: [{ environmentId, projectIds: [projectId] }],
    expanded: open,
    visibleCount: words.length > 0 ? SEARCH_DEPTH : limit,
  });
  const settled = shells.filter(
    (candidate) => candidate.settledAt !== null && older.isListed(candidate),
  );
  const failed = useOlderSettledShelfGrowth(older, settled);

  // A side chat or subagent has no tab of its own to show another chat in.
  if (frame === null || (shell !== null && !isListedThreadLineage(shell.lineage))) return null;

  const sessions = shells
    .filter((candidate) => candidate.settledAt === null || older.isListed(candidate))
    .map((candidate) => ({ candidate, at: resolveThreadActivityTimestamp(candidate) ?? "" }))
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .map(({ candidate }): Item => ({ kind: "session", shell: candidate }));
  const matches = sessions.filter(
    (item) =>
      item.kind === "session" &&
      words.every((word) => item.shell.title.toLowerCase().includes(word)),
  );
  const items = [NEW_SESSION, ...sessions.slice(0, limit)];
  const hasMore = sessions.length > limit || older.unloadedCount(shells) > 0;
  const isCurrent = (item: Item) =>
    item.kind === "new" ? threadRef === null : item.shell.id === threadRef?.threadId;

  const close = () => {
    setOpen(false);
    setQuery("");
    setLimit(PAGE);
  };
  const pick = (item: Item) => {
    close();
    if (isCurrent(item)) return;
    const found = findAgentTab(readCodepitState().workspaces, {
      threadId: threadRef?.threadId ?? null,
      draftId,
    });
    if (found === null) return;
    if (item.kind === "new") {
      void addAgentTab(router, found.workspace, { replaceTabId: found.tab.id });
    } else {
      openSessionInTab(router, found, scopeThreadRef(item.shell.environmentId, item.shell.id));
    }
  };

  return (
    <Combobox<Item>
      items={words.length > 0 ? sessions : items}
      filteredItems={words.length > 0 ? matches.slice(0, MAX_MATCHES) : items}
      autoHighlight={words.length > 0}
      itemToStringLabel={(item) => (item.kind === "new" ? "New session" : item.shell.title)}
      isItemEqualToValue={(a, b) => itemKey(a) === itemKey(b)}
      value={null}
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
      onValueChange={(item) => {
        if (item !== null) pick(item);
      }}
    >
      <ComboboxTrigger
        disabled={props.disabled}
        render={
          <ComposerControl
            data-composer-pinned=""
            size={props.size}
            className="ps-1.5 data-popup-open:bg-accent data-popup-open:text-foreground @max-[300px]/composer-surface:hidden"
            aria-label="Sessions"
            title="Switch to another session of this project, or start a new one"
          />
        }
      >
        <ComposerControlIcon icon={HistoryIcon} size={props.size} className="text-current" />
        <span data-composer-control-label className="@max-[560px]/composer-surface:hidden">
          Sessions
        </span>
      </ComboboxTrigger>
      <ComboboxPopup align="end" side="top" className="w-88" {...composerFloatingLayerProps}>
        <ComboboxSearchInput
          placeholder="Search sessions"
          pending={older.loading}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ComboboxEmpty>{older.loading ? "Searching…" : "No matching sessions."}</ComboboxEmpty>
        <ComboboxList>
          {(item: Item) => (
            <ComboboxItem key={itemKey(item)} value={item}>
              {item.kind === "new" ? (
                <>
                  <PlusIcon />
                  <span className="min-w-0 flex-1">New session</span>
                  {isCurrent(item) ? <CheckIcon aria-label="Current session" /> : null}
                </>
              ) : (
                <SessionRow shell={item.shell} current={isCurrent(item)} />
              )}
            </ComboboxItem>
          )}
        </ComboboxList>
        {failed || (words.length === 0 && hasMore) ? (
          <div className="border-t border-border/70 p-1">
            <Button
              size="xs"
              variant="ghost-muted"
              className="w-full"
              disabled={older.loading}
              onClick={() => (failed ? older.retry() : setLimit((current) => current + PAGE))}
            >
              {failed ? "Could not load older sessions. Try again" : "Show older sessions"}
            </Button>
          </div>
        ) : null}
      </ComboboxPopup>
    </Combobox>
  );
}

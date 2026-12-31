import { trimAsciiWhitespace, type EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { VcsRef } from "@codepit/contracts/git";
import { useMessages } from "gt-react";
import { GitBranchPlusIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { BranchPicker, BranchPickerRefItem } from "../../components/BranchPicker";
import {
  sanitizeNewRefName,
  shouldIncludeBranchPickerItem,
} from "../../components/BranchToolbar.logic";
import { ComboboxItem } from "../../components/ui/combobox";
import { usePaginatedBranches } from "../../state/queries";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";

const CREATE_ITEM = "__create_branch__";

/** The repository's branches behind a trigger, with a row to create the typed name. */
export function GitRefPicker(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly value: string | null;
  readonly isDisabled?: (ref: VcsRef) => boolean;
  readonly onPick: (ref: VcsRef) => void;
  readonly onCreate?: (name: string) => void;
  /** What picking a branch does, shown under the list. */
  readonly notice?: string;
  /** A `ComboboxTrigger`. */
  readonly children: ReactNode;
}) {
  const { environmentId, cwd, isDisabled, onPick, onCreate } = props;
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const refreshRefs = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const reconcile = useEffectEvent(() => {
    void refreshRefs({ environmentId, input: { cwd } });
  });
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- a branch made in a terminal reaches the cached list only by asking the server when the menu opens
  useEffect(() => {
    if (open) reconcile();
  }, [open]);
  const branches = usePaginatedBranches(
    { environmentId, cwd: open ? cwd : null, query: sanitizeNewRefName(query) },
    messages,
  );
  const byName = new Map(branches.refs.map((ref) => [ref.name, ref]));
  const newName = sanitizeNewRefName(query);
  const createItem =
    onCreate !== undefined && newName !== "" && !byName.has(newName) ? CREATE_ITEM : null;
  const items = [...byName.keys(), ...(createItem === null ? [] : [createItem])];
  const normalizedQuery = trimAsciiWhitespace(query).toLowerCase();
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const select = (item: string) => {
    if (item === createItem) {
      close();
      onCreate?.(newName);
      return;
    }
    const ref = byName.get(item);
    if (ref === undefined || isDisabled?.(ref) === true) return;
    close();
    onPick(ref);
  };
  return (
    <BranchPicker
      items={items}
      filteredItems={items.filter((itemValue) =>
        shouldIncludeBranchPickerItem({
          itemValue,
          normalizedQuery,
          createBranchItemValue: createItem,
          checkoutPullRequestItemValue: null,
        }),
      )}
      value={props.value}
      query={query}
      onQueryChange={setQuery}
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
      onSelectItem={select}
      hasNextPage={branches.data?.nextCursor != null}
      isFetchingNextPage={branches.isFetchingNextPage}
      onLoadNext={branches.loadNext}
      statusText={branches.error}
      isLoadingRefs={branches.isLoadingFirstPage}
      {...(onCreate === undefined
        ? {}
        : { searchPlaceholder: "Search, or type a new branch name" })}
      notice={props.notice}
      popupProps={{ align: "start", side: "bottom", className: "flex w-80 flex-col" }}
      getItemType={(item) => (item === createItem ? "create" : "branch")}
      renderItem={(item, index) => {
        if (item === createItem) {
          return (
            <ComboboxItem
              hideIndicator
              key={item}
              index={index}
              value={item}
              onClick={() => select(item)}
            >
              <span className="flex min-w-0 items-center gap-2">
                <GitBranchPlusIcon className="size-3.5 shrink-0" />
                <span className="truncate">
                  Create <bdi dir="ltr">{newName}</bdi>
                </span>
              </span>
            </ComboboxItem>
          );
        }
        const ref = byName.get(item);
        return ref === undefined ? null : (
          <BranchPickerRefItem
            branch={ref}
            projectCwd={cwd}
            index={index}
            disabled={isDisabled?.(ref) === true}
            onClick={() => select(item)}
          />
        );
      }}
    >
      {props.children}
    </BranchPicker>
  );
}

import { scopeProjectRef, scopeThreadRef } from "@codepit/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
} from "@codepit/contracts/auth";
import {
  trimAsciiWhitespace,
  type EnvironmentId,
  type ProjectId,
} from "@codepit/contracts/baseSchemas";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import type { VcsRef } from "@codepit/contracts/git";
import { isListedThreadLineage } from "@codepit/contracts/orchestrationV2";
import { resolveProjectScripts } from "@codepit/shared/projectScripts";
import { resolveProjectSettings } from "@codepit/shared/projectSettings";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  CheckIcon,
  FolderGit2Icon,
  FolderIcon,
  GitBranchIcon,
  GitBranchPlusIcon,
  MessageSquarePlusIcon,
  Trash2Icon,
} from "lucide-react";
import { use, useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { BranchPicker } from "../components/BranchPicker";
import {
  isWorktreeChangeBlocked,
  sanitizeNewRefName,
  shouldIncludeBranchPickerItem,
} from "../components/BranchToolbar.logic";
import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import { ComposerControl, ComposerControlIcon } from "../components/chat/ComposerControl";
import { Button } from "../components/ui/button";
import { ComboboxItem, ComboboxTrigger } from "../components/ui/combobox";
import { MiddleTruncate } from "../components/ui/middle-truncate";
import { Spinner } from "../components/ui/spinner";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useComposerDraftStore, type DraftId } from "../composerDraftStore";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { readThreadShells, useProject, useQuietThreadShell } from "../state/entities";
import { usePaginatedBranches } from "../state/queries";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { vcsEnvironment } from "../state/vcs";
import {
  nameBranchFromMessage,
  pickChatBranch,
  removeBranchFolder,
  type BranchChat,
  type BranchChoice,
} from "./chatBranch";
import { CodepitFrameContext } from "./codepitFrameContext";
import { useCodepitStore, type SharedFolderRule } from "./codepitStore";
import { isAgentWorking, rememberChosenFolder } from "./sharedFolder";

const MAIN = "__main_folder__";
const AUTO = "__named_from_message__";
const CREATE = "__create_branch__";

const isWorking = (path: string) =>
  readThreadShells().some((shell) => shell.worktreePath === path && isAgentWorking(shell));

const SHARED_FOLDER_RULES: ReadonlyArray<{
  readonly rule: SharedFolderRule;
  readonly label: string;
}> = [
  { rule: "ask", label: "Ask me" },
  { rule: "separate", label: "Separate folder" },
  { rule: "share", label: "Main folder" },
];

function SharedFolderRulePicker() {
  const rule = useCodepitStore((state) => state.sharedFolderRule);
  const setRule = useCodepitStore((state) => state.setSharedFolderRule);
  return (
    <div className="flex flex-col gap-1.5 border-t border-border/60 px-3 py-2 text-xs">
      <span className="font-medium">When another agent is already working in the main folder</span>
      <ToggleGroup
        aria-label="When another agent is already working in the main folder"
        value={[rule]}
        onValueChange={(next) => {
          const picked = SHARED_FOLDER_RULES.find((each) => each.rule === next[0]);
          if (picked !== undefined) setRule(picked.rule);
        }}
      >
        {SHARED_FOLDER_RULES.map((each) => (
          <Toggle key={each.rule} value={each.rule}>
            {each.label}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** Codepit: picks the folder this chat works in: the project's main one, or a branch's own. */
export function BranchSelector(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Null for a chat that was not sent yet. */
  readonly threadRef: ScopedThreadRef | null;
  readonly draftId: DraftId | null;
  readonly size: "sm" | "xs";
  readonly disabled: boolean;
}) {
  const { environmentId, projectId, threadRef, draftId } = props;
  const router = useRouter();
  const messages = useMessages();
  const frame = use(CodepitFrameContext);
  const shell = useQuietThreadShell(threadRef);
  const draft = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const settings = useEnvironmentSettings(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const refreshRefs = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<string | null>(null);

  const root = frame === null ? null : (project?.workspaceRoot ?? null);
  const ownPath = shell === null ? (draft?.worktreePath ?? null) : shell.worktreePath;
  const namedFromMessage = shell === null && draft?.envMode === "worktree" && ownPath === null;
  const statusOf = (cwd: string | null) =>
    cwd === null
      ? null
      : vcsEnvironment.status({ environmentId, input: { cwd, omitWorkingTreeFiles: true } });
  const main = useEnvironmentQuery(statusOf(root)).data;
  const own = useEnvironmentQuery(statusOf(root === null ? null : ownPath)).data;
  const mainBranch = main?.refName ?? null;
  const ownBranch = own?.refName ?? (shell ?? draft)?.branch ?? null;

  const reconcile = useEffectEvent(() => {
    if (root !== null) void refreshRefs({ environmentId, input: { cwd: root } });
  });
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- a branch made in a terminal reaches the cached list only by asking the server when the menu opens
  useEffect(() => {
    if (open) reconcile();
  }, [open]);
  const newName = sanitizeNewRefName(query);
  const branches = usePaginatedBranches(
    { environmentId, cwd: open ? root : null, query: newName },
    messages,
  );

  const chat: BranchChat | null =
    threadRef !== null
      ? { kind: "thread", threadRef }
      : draftId !== null
        ? { kind: "draft", draftId }
        : null;
  if (
    root === null ||
    project === null ||
    chat === null ||
    main?.isRepo !== true ||
    // A side chat or subagent works where its parent does.
    (shell !== null && !isListedThreadLineage(shell.lineage))
  ) {
    return null;
  }

  const byName = new Map(
    branches.refs.flatMap((each) => (each.current ? [] : [[each.name, each] as const])),
  );
  const base = (ownPath === null ? mainBranch : ownBranch) ?? main.headSha ?? null;
  const createItem =
    newName !== "" && base !== null && !branches.refs.some((ref) => ref.name === newName)
      ? CREATE
      : null;
  const items = [
    MAIN,
    ...(chat.kind === "draft" && mainBranch !== null ? [AUTO] : []),
    ...(createItem === null ? [] : [createItem]),
    ...byName.keys(),
  ];
  const normalizedQuery = trimAsciiWhitespace(query).toLowerCase();
  const filteredItems = items.filter((item) =>
    item === AUTO
      ? normalizedQuery === ""
      : shouldIncludeBranchPickerItem({
          itemValue: item === MAIN ? `main folder ${mainBranch ?? ""}` : item,
          normalizedQuery,
          createBranchItemValue: createItem,
          checkoutPullRequestItemValue: null,
        }),
  );
  const isCurrent = (item: string) =>
    item === MAIN
      ? ownPath === null && !namedFromMessage
      : item === AUTO
        ? namedFromMessage
        : ownPath !== null && byName.get(item)?.worktreePath === ownPath;
  const blocked =
    chat.kind === "thread" &&
    isWorktreeChangeBlocked({
      runtime: shell?.runtime ?? null,
      currentWorktreePath: ownPath,
      nextWorktreePath: `${ownPath ?? ""}/other`,
    });

  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const run = async (label: string, choice: BranchChoice) => {
    const resolved = resolveProjectSettings(settings, project.id, project).settings;
    setPending(label);
    await pickChatBranch({
      router,
      chat,
      project,
      scripts: resolveProjectScripts(resolved, project),
      choice,
      leavesChangesIn:
        (ownPath === null ? main : own)?.hasWorkingTreeChanges === true
          ? ownPath === null
            ? "the main folder"
            : `the folder of ${ownBranch ?? "the old branch"}`
          : null,
    });
    setPending(null);
  };
  const select = (item: string) => {
    if (blocked) return;
    close();
    const chatRef =
      threadRef ?? (draft === null ? null : scopeThreadRef(environmentId, draft.threadId));
    if (item === MAIN && chatRef !== null) rememberChosenFolder(chatRef);
    if (isCurrent(item)) return;
    if (item === MAIN) {
      void run(mainBranch ?? "main folder", { kind: "main", branch: mainBranch });
    } else if (item === AUTO) {
      if (draftId === null) return;
      nameBranchFromMessage(
        draftId,
        mainBranch,
        resolveProjectSettings(settings, project.id, project).settings.newWorktreesStartFromOrigin,
      );
    } else if (item === createItem) {
      if (base !== null) void run(newName, { kind: "create", name: newName, from: base });
    } else {
      const ref = byName.get(item);
      if (ref !== undefined) void run(ref.name, { kind: "existing", ref });
    }
  };

  const row = (item: string, index: number, icon: ReactNode, label: ReactNode, end?: ReactNode) => (
    <ComboboxItem
      hideIndicator
      key={item}
      index={index}
      value={item}
      disabled={blocked}
      onClick={() => select(item)}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        {icon}
        {label}
        <span className="ms-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          {end}
          {isCurrent(item) ? <CheckIcon aria-label="Current" className="size-3.5" /> : null}
        </span>
      </span>
    </ComboboxItem>
  );
  const refRow = (ref: VcsRef, index: number) => {
    const removable =
      ref.worktreePath !== null && ref.worktreePath !== ownPath && !isWorking(ref.worktreePath);
    return row(
      ref.name,
      index,
      <GitBranchIcon className="size-3.5 shrink-0" />,
      <MiddleTruncate value={ref.name} className="flex-1" />,
      <>
        {ref.worktreePath !== null ? "has a folder" : ref.isRemote ? "remote" : null}
        {removable ? (
          <Button
            size="icon-micro"
            variant="ghost-destructive"
            aria-label={`Remove the folder of ${ref.name}`}
            title="Remove its folder; the branch stays"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              close();
              void removeBranchFolder(project, ref);
            }}
          >
            <Trash2Icon />
          </Button>
        ) : null}
      </>,
    );
  };

  const separate = ownPath !== null || namedFromMessage;
  const branchLabel = namedFromMessage ? "new branch" : (ownBranch ?? "no branch");
  const label = pending ?? (separate ? `Separate: ${branchLabel}` : "Main folder");
  const hint =
    pending !== null
      ? `Getting ${pending} ready…`
      : namedFromMessage
        ? "This chat starts in a separate folder, on a new branch named from your message."
        : separate
          ? `This chat works in a separate folder, on ${branchLabel}. Other chats are not affected.\n${ownPath}`
          : `This chat works in the main folder${mainBranch === null ? "" : `, on ${mainBranch}`}. Click to give it a separate folder.`;
  return (
    <BranchPicker
      items={items}
      filteredItems={filteredItems}
      value={items.find(isCurrent) ?? null}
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
      notice={
        blocked
          ? "The agent is working. Switch when it finishes, or stop it first."
          : "A branch opens in a separate folder: its own copy of the project, so chats can work side by side without touching each other’s files."
      }
      heading="Where should this chat work?"
      searchPlaceholder="Search, or type a new branch name"
      footer={<SharedFolderRulePicker />}
      popupProps={{
        align: "end",
        side: "top",
        className: "flex w-88 flex-col",
        ...composerFloatingLayerProps,
      }}
      getItemType={(item) => (byName.has(item) ? "branch" : item)}
      renderItem={(item, index) => {
        if (item === MAIN) {
          return row(
            item,
            index,
            <FolderIcon className="size-3.5 shrink-0" />,
            <span className="shrink-0">Main folder</span>,
            mainBranch === null ? null : <MiddleTruncate value={mainBranch} className="max-w-40" />,
          );
        }
        if (item === AUTO) {
          return row(
            item,
            index,
            <MessageSquarePlusIcon className="size-3.5 shrink-0" />,
            <span className="shrink-0">Separate folder</span>,
            "branch named from message",
          );
        }
        if (item === createItem) {
          return row(
            item,
            index,
            <GitBranchPlusIcon className="size-3.5 shrink-0" />,
            <span className="truncate">
              Create <bdi dir="ltr">{newName}</bdi> in a separate folder
            </span>,
            <span className="max-w-32 truncate">from {base}</span>,
          );
        }
        const ref = byName.get(item);
        return ref === undefined ? null : refRow(ref, index);
      }}
    >
      <ComboboxTrigger
        disabled={props.disabled || pending !== null || !canWrite || !canOperate}
        render={
          <ComposerControl
            data-composer-pinned=""
            size={props.size}
            className={
              separate
                ? "ps-1.5 text-info-foreground data-popup-open:bg-accent"
                : "ps-1.5 data-popup-open:bg-accent data-popup-open:text-foreground"
            }
            aria-label={`Works in: ${label}`}
            title={hint}
            data-composer-shortcut="composer.workspace composer.branch"
          />
        }
      >
        {pending !== null ? (
          <Spinner className="size-3.5" />
        ) : (
          <ComposerControlIcon
            icon={separate ? FolderGit2Icon : FolderIcon}
            size={props.size}
            className="text-current"
          />
        )}
        <span
          data-composer-control-label
          className="max-w-44 truncate @max-[500px]/composer-surface:hidden"
          dir="ltr"
        >
          {label}
        </span>
      </ComboboxTrigger>
    </BranchPicker>
  );
}

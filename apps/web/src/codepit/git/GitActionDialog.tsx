import type { GitPanelAction } from "@codepit/contracts/codepitGit";
import type { VcsRef } from "@codepit/contracts/git";
import { ChevronDownIcon, GitBranchIcon } from "lucide-react";
import { useState } from "react";

import { sanitizeNewRefName } from "../../components/BranchToolbar.logic";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { ComboboxTrigger } from "../../components/ui/combobox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { MiddleTruncate } from "../../components/ui/middle-truncate";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { readLocalApi } from "../../localApi";
import { GitRefPicker } from "./GitRefPicker";
import type { GitFolder } from "./useGitFolder";

export type GitDialog =
  | { readonly kind: "stash" }
  | { readonly kind: "create"; readonly from: string }
  | { readonly kind: "rename"; readonly name: string }
  | { readonly kind: "delete" }
  | { readonly kind: "merge"; readonly into: string }
  | { readonly kind: "rebase"; readonly branch: string };

type MergeMode = Extract<GitPanelAction, { kind: "merge" }>["mode"];

const MERGE_MODES: ReadonlyArray<{ value: MergeMode; label: string; hint: string }> = [
  {
    value: "auto",
    label: "Default",
    hint: "Moves the branch forward when it can, and adds a merge commit when it cannot.",
  },
  { value: "no-ff", label: "Merge commit", hint: "Always adds a merge commit." },
  {
    value: "squash",
    label: "Squash",
    hint: "Stages all of its changes as one, for you to commit.",
  },
];

function copy(dialog: GitDialog): { title: string; description: string; submit: string } {
  switch (dialog.kind) {
    case "stash":
      return {
        title: "Stash changes",
        description: "Sets your uncommitted changes aside and leaves the folder clean.",
        submit: "Stash",
      };
    case "create":
      return {
        title: "New branch",
        description: `Starts at commit ${dialog.from.slice(0, 7)}.`,
        submit: "Create",
      };
    case "rename":
      return {
        title: `Rename ${dialog.name}`,
        description: "A branch of the same name on the remote keeps its name.",
        submit: "Rename",
      };
    case "delete":
      return {
        title: "Delete a branch",
        description: "Deletes the local branch. The remote's copy stays.",
        submit: "Delete",
      };
    case "merge":
      return {
        title: `Merge into ${dialog.into}`,
        description: "Brings another branch's commits into this one.",
        submit: "Merge",
      };
    case "rebase":
      return {
        title: `Rebase ${dialog.branch}`,
        description:
          "Replays this branch's own commits on top of another branch. If it was already pushed, it needs a force push afterwards.",
        submit: "Rebase",
      };
  }
}

/** Mount it with a new key for each dialog, so its fields start fresh. */
export function GitActionDialog(props: {
  readonly folder: GitFolder;
  readonly dialog: GitDialog;
  readonly onClose: () => void;
}) {
  const { folder, dialog, onClose } = props;
  const [text, setText] = useState(dialog.kind === "rename" ? dialog.name : "");
  const [checked, setChecked] = useState(true);
  const [ref, setRef] = useState<VcsRef | null>(null);
  const [mode, setMode] = useState<MergeMode>("auto");
  const { title, description, submit } = copy(dialog);
  const name = sanitizeNewRefName(text);

  const action = ((): GitPanelAction | null => {
    switch (dialog.kind) {
      case "stash":
        return { kind: "stash", message: text.trim(), includeUntracked: checked };
      case "create":
        return name === ""
          ? null
          : { kind: "create_branch", name, from: dialog.from, switchTo: checked };
      case "rename":
        return name === "" || name === dialog.name
          ? null
          : { kind: "rename_branch", name: dialog.name, newName: name };
      case "delete":
        return ref && { kind: "delete_branch", name: ref.name, force: false };
      case "merge":
        return ref && { kind: "merge", ref: ref.name, mode };
      case "rebase":
        return ref && { kind: "rebase", onto: ref.name };
    }
  })();
  const ready = action !== null && folder.running === null;

  const run = async () => {
    if (action === null || !ready) return;
    let unmerged = false;
    const result = await folder.act(action, (detail) => {
      unmerged = action.kind === "delete_branch" && /not fully merged/.test(detail);
      return unmerged;
    });
    if (result !== null) return onClose();
    if (!unmerged || action.kind !== "delete_branch") return;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      `${action.name} has commits that are not merged. Delete it anyway?`,
      { variant: "destructive" },
    );
    if (confirmed && (await folder.act({ ...action, force: true })) !== null) onClose();
  };

  const field = { stash: "Message (optional)", create: "Branch name", rename: "New name" };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {dialog.kind === "stash" || dialog.kind === "create" || dialog.kind === "rename" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="git-dialog-text">{field[dialog.kind]}</Label>
                <Input
                  id="git-dialog-text"
                  autoFocus
                  dir={dialog.kind === "stash" ? "auto" : "ltr"}
                  maxLength={dialog.kind === "stash" ? 500 : 250}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) void run();
                  }}
                />
              </div>
            ) : (
              <GitRefPicker
                environmentId={folder.environmentId}
                cwd={folder.cwd}
                value={ref?.name ?? null}
                isDisabled={(candidate) =>
                  candidate.current ||
                  (dialog.kind === "delete" &&
                    (candidate.isRemote === true || candidate.worktreePath !== null))
                }
                onPick={setRef}
              >
                <ComboboxTrigger
                  aria-label="Branch"
                  render={<Button variant="outline" size="sm" />}
                  className="w-full justify-between"
                >
                  <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <MiddleTruncate
                    value={ref?.name ?? "Choose a branch"}
                    className="flex-1 text-left"
                  />
                  <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
                </ComboboxTrigger>
              </GitRefPicker>
            )}
            {dialog.kind === "stash" || dialog.kind === "create" ? (
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox checked={checked} onCheckedChange={(next) => setChecked(next === true)} />
                {dialog.kind === "stash" ? "Include new, untracked files" : "Switch to it"}
              </label>
            ) : null}
            {dialog.kind === "merge" ? (
              <div className="flex flex-col gap-1.5">
                <ToggleGroup
                  aria-label="How to merge"
                  value={[mode]}
                  onValueChange={([next]) => {
                    const picked = MERGE_MODES.find(({ value }) => value === next);
                    if (picked) setMode(picked.value);
                  }}
                >
                  {MERGE_MODES.map(({ value, label }) => (
                    <Toggle key={value} value={value}>
                      {label}
                    </Toggle>
                  ))}
                </ToggleGroup>
                <p className="text-xs text-muted-foreground">
                  {MERGE_MODES.find(({ value }) => value === mode)?.hint}
                </p>
              </div>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={dialog.kind === "delete" ? "destructive" : "default"}
            disabled={!ready}
            onClick={() => void run()}
          >
            {submit}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

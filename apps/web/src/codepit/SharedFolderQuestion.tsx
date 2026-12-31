import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { readCodepitState } from "./codepitStore";
import { useSharedFolderQuestion } from "./sharedFolder";

const cancel = () => useSharedFolderQuestion.getState().question?.resolve(null);

/** Asks where a chat should work when another agent is already busy in the main folder. */
export function SharedFolderQuestion() {
  const question = useSharedFolderQuestion((state) => state.question);
  const [always, setAlways] = useState(false);
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- a send waits for the answer, which nobody can give once this dialog is gone
  useEffect(() => cancel, []);
  if (question === null) return null;
  const { others, base, newBranch, hasUncommittedChanges } = question;
  const answer = (choice: "separate" | "share") => {
    if (always) readCodepitState().setSharedFolderRule(choice);
    setAlways(false);
    question.resolve(choice);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        setAlways(false);
        cancel();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {others.length === 1
              ? "Another agent is working in the main folder"
              : `${others.length} other agents are working in the main folder`}
          </DialogTitle>
          <DialogDescription>
            {others.length === 1 ? `“${others[0]}” is not finished yet. ` : null}
            Agents in the same folder can overwrite each other’s changes. Where should this chat
            work?
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4 text-sm">
            <dl className="flex flex-col gap-3">
              <div>
                <dt className="font-medium">Separate folder</dt>
                <dd className="text-muted-foreground">
                  This chat gets its own copy of the project, on a new branch{" "}
                  {newBranch === null ? (
                    "named from your message"
                  ) : (
                    <>
                      called <strong className="text-foreground">{newBranch}</strong>
                    </>
                  )}
                  . Merge that branch into {base} when the work is done.
                  {hasUncommittedChanges
                    ? ` The copy starts from the last commit, so it does not have the main folder’s uncommitted changes${newBranch === null ? "" : ", including any this chat made"}.`
                    : null}
                </dd>
              </div>
              <div>
                <dt className="font-medium">Main folder</dt>
                <dd className="text-muted-foreground">
                  The agents change the same files at the same time, on {base}.
                </dd>
              </div>
            </dl>
            {newBranch === null ? (
              <label className="flex cursor-pointer items-start gap-2">
                <Checkbox checked={always} onCheckedChange={setAlways} />
                <span>
                  Always do this
                  <span className="block text-xs text-muted-foreground">
                    You can change it in the folder menu next to the model.
                  </span>
                </span>
              </label>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => answer("share")}>
            Work here anyway
          </Button>
          <DialogAction onClick={() => answer("separate")}>Use a separate folder</DialogAction>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

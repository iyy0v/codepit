import { useRouter } from "@tanstack/react-router";
import { SendIcon } from "lucide-react";

import { notesForAgent } from "../cockpitNavigation";
import { readCockpitState, type CockpitWorkspace } from "../cockpitStore";
import { sendToWorkspaceAgent } from "../terminalToAgent";

export function NotesTool({ workspace }: { readonly workspace: CockpitWorkspace }) {
  const router = useRouter();
  const empty = workspace.notes.trim() === "";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <textarea
        aria-label={`Notes for ${workspace.name}`}
        className="min-h-0 flex-1 resize-none bg-transparent px-3 py-2 font-mono text-xs leading-relaxed outline-none"
        placeholder={"Todos, links, commands…\n\n- [ ] something to do"}
        value={workspace.notes}
        onChange={(event) => readCockpitState().setNotes(workspace.id, event.target.value)}
      />
      <footer className="flex shrink-0 flex-col gap-2 border-t border-border px-3 py-2 text-xs">
        <label className="flex cursor-pointer items-start gap-2 text-muted-foreground">
          <input
            type="checkbox"
            className="mt-0.5 accent-(--primary)"
            checked={workspace.shareNotes ?? false}
            onChange={(event) =>
              readCockpitState().setShareNotes(workspace.id, event.target.checked)
            }
          />
          <span>Start new agent chats in this workspace with these notes</span>
        </label>
        <button
          type="button"
          disabled={empty}
          className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border px-2 py-1 text-foreground hover:bg-accent disabled:cursor-default disabled:opacity-50"
          onClick={() => sendToWorkspaceAgent(router, workspace, notesForAgent(workspace.notes))}
        >
          <SendIcon className="size-3.5" />
          Add notes to the agent's message
        </button>
      </footer>
    </div>
  );
}

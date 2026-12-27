import { useRouter } from "@tanstack/react-router";
import { SendIcon } from "lucide-react";

import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { notesForAgent } from "../codepitNavigation";
import { readCodepitState, useCodepitStore, type CodepitWorkspace } from "../codepitStore";
import { sendToWorkspaceAgent } from "../terminalToAgent";

export function NotesTool({ workspace }: { readonly workspace: CodepitWorkspace | null }) {
  const router = useRouter();
  const picked = useCodepitStore((state) => state.notesScope);
  const globalNotes = useCodepitStore((state) => state.globalNotes);
  const shareGlobalNotes = useCodepitStore((state) => state.shareGlobalNotes);
  // Without a workspace there are only the global notes; the pick is kept for later.
  const scope = workspace ? picked : "global";
  const local = scope === "workspace" ? workspace : null;
  const notes = local ? local.notes : globalNotes;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 pt-2">
        <ToggleGroup
          aria-label="Notes shown"
          className="w-full"
          value={[scope]}
          onValueChange={(value) => {
            const next = value[0];
            if (next === "global" || next === "workspace") readCodepitState().setNotesScope(next);
          }}
        >
          <ToggleGroupItem className="min-w-0 flex-1" value="global">
            Global
          </ToggleGroupItem>
          <ToggleGroupItem className="min-w-0 flex-1" value="workspace" disabled={!workspace}>
            <span className="truncate" dir="auto">
              {workspace?.name ?? "Workspace"}
            </span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <textarea
        // A fresh box per scope keeps undo from writing one note into the other.
        key={local?.id ?? "global"}
        aria-label={local ? `Notes for ${local.name}` : "Global notes"}
        className="min-h-0 flex-1 resize-none bg-transparent px-3 py-2 font-mono text-xs leading-relaxed outline-none"
        placeholder={"Todos, links, commands…\n\n- [ ] something to do"}
        value={notes}
        onChange={(event) => {
          if (local) readCodepitState().setNotes(local.id, event.target.value);
          else readCodepitState().setGlobalNotes(event.target.value);
        }}
      />
      <footer className="flex shrink-0 flex-col gap-2 border-t border-border px-3 py-2 text-xs">
        <label className="flex cursor-pointer items-start gap-2 text-muted-foreground">
          <input
            type="checkbox"
            className="mt-0.5 accent-(--primary)"
            checked={local ? (local.shareNotes ?? false) : shareGlobalNotes}
            onChange={(event) => {
              if (local) readCodepitState().setShareNotes(local.id, event.target.checked);
              else readCodepitState().setShareGlobalNotes(event.target.checked);
            }}
          />
          <span>
            {local
              ? "Start new agent chats in this workspace with these notes"
              : "Start new agent chats in every workspace with these notes"}
          </span>
        </label>
        <button
          type="button"
          disabled={!workspace || notes.trim() === ""}
          className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border px-2 py-1 text-foreground hover:bg-accent disabled:cursor-default disabled:opacity-50"
          onClick={() => {
            if (workspace) sendToWorkspaceAgent(router, workspace, notesForAgent(notes, scope));
          }}
        >
          <SendIcon className="size-3.5" />
          Add notes to the agent's message
        </button>
      </footer>
    </div>
  );
}

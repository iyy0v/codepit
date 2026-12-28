import type { ContextMenuItem } from "@codepit/contracts/ipc";
import type { DatabaseConnection } from "@codepit/contracts/codepitDatabase";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { createContext, use, type MouseEvent } from "react";

import { toastManager } from "../../components/ui/toast";
import { useComposerDraftStore } from "../../composerDraftStore";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import type { CodepitWorkspace } from "../codepitStore";
import { openWorkspaceAgent, workspaceAgentComposer } from "../terminalToAgent";
import { databaseReference, type Picked } from "./databaseReferences";

export type AddToChat = (picked: Picked) => void;

/** Null where there is no workspace whose agent could get it. */
export const AddToChatContext = createContext<AddToChat | null>(null);
export const useAddToChat = () => use(AddToChatContext);

async function addToChat(
  router: AnyRouter,
  workspace: CodepitWorkspace,
  connection: DatabaseConnection,
  picked: Picked,
) {
  const composer = await workspaceAgentComposer(router, workspace);
  if (composer === null) {
    toastManager.add({
      type: "error",
      title: "This workspace has no agent",
      description: "Agents need a project. Make a workspace from one to use this.",
    });
    return;
  }
  useComposerDraftStore
    .getState()
    .addEnvironmentContexts(composer.target, [databaseReference(connection, picked)]);
  // More things are often picked one after another, so this stays where the user is.
  const id = toastManager.add({
    type: "success",
    title: `${picked.label} added to ${composer.title}`,
    actionProps: {
      children: "Open chat",
      onClick: () => {
        toastManager.close(id);
        openWorkspaceAgent(router, workspace);
      },
    },
  });
}

/** Null without a workspace: there is no chat to add to. */
export function useAddToWorkspaceChat(
  workspace: CodepitWorkspace | null,
  connection: DatabaseConnection | undefined,
): AddToChat | null {
  const router = useRouter();
  if (workspace === null || connection === undefined) return null;
  return (picked) => void addToChat(router, workspace, connection, picked);
}

interface MenuEntry {
  readonly label: string;
  readonly run: () => void;
  readonly separatorBefore?: boolean;
}

export async function showDatabaseMenu(
  event: Pick<MouseEvent, "preventDefault" | "clientX" | "clientY" | "nativeEvent">,
  entries: ReadonlyArray<MenuEntry>,
) {
  const api = readLocalApi();
  if (api === undefined || entries.length === 0) return;
  event.preventDefault();
  const items = entries.map(({ label, separatorBefore }, at): ContextMenuItem => ({
    id: String(at),
    label,
    ...(separatorBefore === undefined ? {} : { separatorBefore }),
  }));
  const clicked = await api.contextMenu
    .show(items, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event.nativeEvent))
    .catch(() => null);
  if (clicked !== null) entries[Number(clicked)]?.run();
}

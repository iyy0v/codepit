import type { DatabaseConnection } from "@codepit/contracts/codepitDatabase";
import { useRouter } from "@tanstack/react-router";
import { createContext, use } from "react";

import type { CodepitWorkspace } from "../codepitStore";
import { addToWorkspaceChat } from "../terminalToAgent";
import { databaseReference, type Picked } from "./databaseReferences";

export type AddToChat = (picked: Picked) => void;

/** Null where there is no workspace whose agent could get it. */
export const AddToChatContext = createContext<AddToChat | null>(null);
export const useAddToChat = () => use(AddToChatContext);

/** Null without a workspace: there is no chat to add to. */
export function useAddToWorkspaceChat(
  workspace: CodepitWorkspace | null,
  connection: DatabaseConnection | undefined,
): AddToChat | null {
  const router = useRouter();
  if (workspace === null || connection === undefined) return null;
  return (picked) =>
    void addToWorkspaceChat(router, workspace, databaseReference(connection, picked));
}

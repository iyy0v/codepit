import { createContext } from "react";

/** Set inside a workspace page. */
export const CodepitFrameContext = createContext<{
  readonly workspaceId: string;
  /** Where a chat puts its panel buttons, in the tab bar. */
  readonly toolbarSlot: HTMLElement | null;
} | null>(null);

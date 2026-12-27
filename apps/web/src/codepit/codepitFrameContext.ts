import { createContext } from "react";

/** Set inside a workspace page: where a chat puts its panel buttons, in the tab bar. */
export const CodepitFrameContext = createContext<{
  readonly toolbarSlot: HTMLElement | null;
} | null>(null);

import type { ContextMenuItem } from "@codepit/contracts/ipc";
import type { MouseEvent } from "react";

import { contextMenuSourceOf } from "../contextMenuSource";
import { readLocalApi } from "../localApi";

interface MenuEntry {
  readonly label: string;
  readonly run: () => void;
  readonly separatorBefore?: boolean;
}

export async function showContextMenu(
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

import { useState } from "react";

import { cn } from "../lib/utils";

export function InlineRename(props: {
  readonly value: string;
  readonly className?: string;
  /** Null when the name should stay as it was. */
  readonly onDone: (next: string | null) => void;
}) {
  const [draft, setDraft] = useState(props.value);
  const save = () => {
    const next = draft.trim();
    props.onDone(next === "" || next === props.value ? null : next);
  };
  return (
    <input
      autoFocus
      aria-label="Name"
      className={cn(
        "min-w-0 flex-1 rounded-sm bg-background px-1 text-sm outline-1 outline-ring",
        props.className,
      )}
      value={draft}
      onFocus={(event) => event.target.select()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") save();
        if (event.key === "Escape") props.onDone(null);
      }}
    />
  );
}

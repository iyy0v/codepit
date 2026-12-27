import type { DatabaseContextRecord } from "@codepit/contracts/composerContext";
import { DatabaseIcon } from "lucide-react";

import { ContextChipPopover } from "../../components/contextChipParts";

/** Something picked in a database, in the message box and in sent messages. Opens to all of it. */
export function DatabaseContextChip(props: {
  readonly record: DatabaseContextRecord;
  readonly copyMarkdown?: string | undefined;
}) {
  const { database, label, text, what } = props.record;
  return (
    <ContextChipPopover
      kind="database"
      icon={<DatabaseIcon />}
      label={label}
      accessibleLabel={`Database reference, ${label}`}
      copyMarkdown={props.copyMarkdown}
    >
      <div className="flex flex-col gap-2 text-xs">
        <div className="flex flex-col">
          <span className="font-medium">{what}</span>
          <span className="text-muted-foreground">{database}</span>
        </div>
        <pre className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono whitespace-pre-wrap select-text">
          {text}
        </pre>
      </div>
    </ContextChipPopover>
  );
}

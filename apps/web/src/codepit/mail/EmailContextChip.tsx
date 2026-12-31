import type { EmailContextRecord } from "@codepit/contracts/composerContext";
import { MailIcon } from "lucide-react";

import { ContextChipPopover } from "../../components/contextChipParts";

/** An email given to a chat, in the message box and in sent messages. Opens to all of it. */
export function EmailContextChip(props: {
  readonly record: EmailContextRecord;
  readonly copyMarkdown?: string | undefined;
}) {
  const { account, label, text, what } = props.record;
  return (
    <ContextChipPopover
      kind="email"
      icon={<MailIcon />}
      label={label}
      accessibleLabel={`Email reference, ${label}`}
      copyMarkdown={props.copyMarkdown}
    >
      <div className="flex flex-col gap-2 text-xs">
        <div className="flex flex-col">
          <span className="font-medium">{what}</span>
          <span className="text-muted-foreground">{account}</span>
        </div>
        <pre
          dir="auto"
          className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-sans whitespace-pre-wrap select-text"
        >
          {text}
        </pre>
      </div>
    </ContextChipPopover>
  );
}

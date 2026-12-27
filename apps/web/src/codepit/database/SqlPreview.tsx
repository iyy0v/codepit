import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { DatabaseConnection } from "@codepit/contracts/codepitDatabase";
import { CopyIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { randomUUID } from "../../lib/utils";
import { callDatabase, showProblem } from "./databaseClient";

/** Statements the user can read before they run. All or none are kept, where the server allows. */
export function SqlPreview(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly statements: ReadonlyArray<string>;
  readonly action: string;
  readonly onDone: () => void;
}) {
  const [running, setRunning] = useState(false);
  const text = props.statements.join("\n");
  const run = async () => {
    setRunning(true);
    const session = randomUUID();
    // Building an index without locking its table can't be part of a transaction.
    const together = !/\bconcurrently\b/i.test(text) && props.statements.length > 1;
    const attempt = async () => {
      const answer = await callDatabase(props.environmentId, props.connection, {
        op: "run",
        session,
        run: randomUUID(),
        text: together ? `begin;\n${text}\ncommit;` : text,
        limit: 1,
        explain: null,
      });
      if (answer?.op !== "run") return;
      const failed = answer.results.find((result) => result.kind === "error");
      if (failed?.kind === "error") {
        showProblem(
          together ? "Nothing was changed" : "Could not change the structure",
          `${failed.message}\n${failed.statement}`,
        );
        return;
      }
      toastManager.add({ type: "success", title: "Structure changed" });
      props.onDone();
    };
    await attempt().catch((error: Error) => showProblem("Could not run it", error.message));
    setRunning(false);
    // A failed one still holds its transaction open.
    void callDatabase(props.environmentId, props.connection, {
      op: "end-session",
      session,
    }).catch(() => undefined);
  };
  return (
    <div className="flex flex-col gap-2">
      <pre className="max-h-80 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap select-text">
        {text}
      </pre>
      <div className="flex gap-2">
        <Button size="sm" disabled={running} onClick={() => void run()}>
          {props.action}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void writeTextToClipboard(text)}>
          <CopyIcon /> Copy
        </Button>
      </div>
    </div>
  );
}

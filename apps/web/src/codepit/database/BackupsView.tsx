import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { DatabaseCall, DatabaseConnection } from "@codepit/contracts/codepitDatabase";
import { ArchiveIcon, CopyIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { askDatabase, askUser, callDatabase, showProblem, useLoaded } from "./databaseClient";
import { Loading, Problem, Toolbar } from "./DatabaseParts";

const size = (bytes: number) =>
  bytes < 1_000_000 ? `${Math.ceil(bytes / 1_000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

export function BackupsView(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
}) {
  const { connection, environmentId } = props;
  const [busy, setBusy] = useState<string | null>(null);
  const { data, error, reload } = useLoaded(connection.id, () =>
    askDatabase<"backups">(environmentId, connection, { op: "backups" }),
  );
  const run = async (doing: string, call: DatabaseCall, done: string) => {
    setBusy(doing);
    try {
      if ((await callDatabase(environmentId, connection, call)) !== null) {
        toastManager.add({ type: "success", title: done });
      }
    } catch (cause) {
      showProblem("It didn't work", cause instanceof Error ? cause.message : String(cause));
    }
    setBusy(null);
    reload();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label="Backups">
        <Button
          size="xs"
          disabled={busy !== null}
          onClick={() => void run("Backing up…", { op: "backup" }, "Backup made")}
        >
          <ArchiveIcon /> Back up now
        </Button>
        <span className="text-xs text-muted-foreground">{busy}</span>
      </Toolbar>
      {error !== null ? (
        <Problem text={error} onRetry={reload} />
      ) : data === null ? (
        <Loading />
      ) : (
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4 text-sm">
          <p className="text-xs text-muted-foreground">
            Backups are files on the machine running Codepit. They hold everything in the database
            and aren't encrypted.
          </p>
          {data.backups.length === 0 ? (
            <p className="text-muted-foreground">There is no backup yet.</p>
          ) : null}
          <ul className="flex flex-col gap-1">
            {data.backups.map((backup) => (
              <li
                key={backup.file}
                className="flex items-center gap-2 rounded-md border border-border px-3 py-2"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span>
                    {new Date(backup.createdAt).toLocaleString()} · {size(backup.bytes)}
                  </span>
                  <span className="truncate font-mono text-xs text-muted-foreground select-text">
                    {backup.path}
                  </span>
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label="Copy the path"
                  onClick={() => void writeTextToClipboard(backup.path)}
                >
                  <CopyIcon />
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      "Restoring…",
                      { op: "restore", file: backup.file },
                      `Restored ${connection.name}`,
                    )
                  }
                >
                  Restore
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  aria-label="Delete the backup"
                  disabled={busy !== null}
                  onClick={() =>
                    void askUser({
                      connection: { ...connection, label: "development" },
                      title: "Delete this backup?",
                      risks: ["The file is removed for good. The database stays as it is."],
                      action: "Delete",
                    }).then((sure) =>
                      sure === null
                        ? undefined
                        : run(
                            "Deleting…",
                            { op: "remove-backup", file: backup.file },
                            "Backup deleted",
                          ),
                    )
                  }
                >
                  <Trash2Icon />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { DatabaseConnection } from "@codepit/contracts/codepitDatabase";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { Label } from "../../components/ui/label";
import { Switch } from "../../components/ui/switch";
import { askDatabase, askUser, callDatabase, showProblem, useLoaded } from "./databaseClient";
import { Loading, Problem, Report, Toolbar } from "./DatabaseParts";

const EVERY_MS = 5_000;

/** What the server is busy with, and what takes up its space and time. */
export function ActivityView(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
}) {
  const { connection, environmentId } = props;
  const [live, setLive] = useState(false);
  const { data, error, loading, reload } = useLoaded(connection.id, () =>
    askDatabase<"activity">(environmentId, connection, { op: "activity" }),
  );
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- asks again a while after each answer
  useEffect(() => {
    if (!live || loading || error !== null) return;
    const timer = setTimeout(reload, EVERY_MS);
    return () => clearTimeout(timer);
  });
  const stop = async (target: string, disconnect: boolean) => {
    const sure = await askUser({
      connection,
      title: disconnect ? "Disconnect this program?" : "Stop this query?",
      risks: [
        disconnect
          ? "Its open transaction is undone, and it has to connect again."
          : "The query fails in the program that sent it.",
      ],
      action: disconnect ? "Disconnect" : "Stop it",
    });
    if (sure === null) return;
    await callDatabase(environmentId, connection, {
      op: "stop",
      target,
      disconnect: disconnect || connection.target.engine === "redis",
    }).catch((cause: Error) => showProblem("Could not stop it", cause.message));
    reload();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label="Activity">
        <Button size="xs" variant="ghost" disabled={loading} onClick={reload}>
          <RefreshCwIcon /> Refresh
        </Button>
        <Label>
          <Switch checked={live} onCheckedChange={setLive} />
          Every 5 seconds
        </Label>
      </Toolbar>
      {error !== null ? (
        <Problem text={error} onRetry={reload} />
      ) : data === null ? (
        <Loading />
      ) : (
        <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
          {data.reports.map((report) => (
            <Report
              key={report.title}
              report={report}
              onStop={(target, disconnect) => void stop(target, disconnect)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

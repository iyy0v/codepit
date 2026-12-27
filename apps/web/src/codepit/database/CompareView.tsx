import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { DatabaseConnection } from "@codepit/contracts/codepitDatabase";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Checkbox } from "../../components/ui/checkbox";
import { loadCatalog, useLoaded } from "./databaseClient";
import { AddToChatButton, Choice, Loading, Problem, Toolbar } from "./DatabaseParts";
import { compareCatalogs, type Difference } from "./schemaSql";
import { SqlPreview } from "./SqlPreview";

const KINDS = { added: "success", removed: "error", changed: "warning" } as const;

function Differences(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly differences: ReadonlyArray<Difference>;
  readonly other: string;
  readonly onDone: () => void;
}) {
  // Whatever deletes something has to be picked by hand.
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        props.differences
          .filter(
            ({ kind, statements }) =>
              kind !== "removed" && !statements.some((sql) => / drop column /.test(sql)),
          )
          .map(({ title }) => title),
      ),
  );
  if (props.differences.length === 0) {
    return (
      <p className="m-auto text-sm text-muted-foreground">
        Tables, indexes and foreign keys are the same.
      </p>
    );
  }
  const statements = props.differences.flatMap((each) =>
    picked.has(each.title) ? each.statements : [],
  );
  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 text-sm">
      <span className="self-start">
        <AddToChatButton
          label="Add the differences to chat"
          text="Add to chat"
          pick={() => ({
            label: `${props.connection.name}: ${props.differences.length} differences`,
            what: `what ${props.connection.name} needs to match ${props.other}`,
            text: props.differences
              .map(({ kind, statements, title }) => `${title} (${kind})\n${statements.join("\n")}`)
              .join("\n\n"),
          })}
        />
      </span>
      <ul className="flex flex-col gap-1">
        {props.differences.map((each) => (
          <li key={each.title}>
            <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent">
              <Checkbox
                checked={picked.has(each.title)}
                onCheckedChange={(checked) => {
                  const next = new Set(picked);
                  if (checked) next.add(each.title);
                  else next.delete(each.title);
                  setPicked(next);
                }}
              />
              <Badge size="sm" variant={KINDS[each.kind]}>
                {each.kind === "added"
                  ? "Missing"
                  : each.kind === "removed"
                    ? "Extra"
                    : "Different"}
              </Badge>
              <span className="flex min-w-0 flex-col">
                {each.title}
                <span className="font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground">
                  {each.statements.join("\n")}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {statements.length === 0 ? null : (
        <SqlPreview
          environmentId={props.environmentId}
          connection={props.connection}
          statements={statements}
          action={`Change ${props.connection.name}`}
          onDone={props.onDone}
        />
      )}
    </div>
  );
}

/** What would make this database's structure the same as another one's. */
export function CompareView(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly others: ReadonlyArray<DatabaseConnection>;
}) {
  const { connection, environmentId } = props;
  const others = props.others.filter(
    ({ id, target }) => id !== connection.id && target.engine === connection.target.engine,
  );
  const [otherId, setOtherId] = useState(others[0]?.id ?? "");
  const other = others.find(({ id }) => id === otherId) ?? null;
  const compared = useLoaded(`${connection.id} ${otherId}`, async () => {
    if (other === null) return [];
    const [source, target] = await Promise.all([
      loadCatalog(environmentId, other),
      loadCatalog(environmentId, connection),
    ]);
    return compareCatalogs(source, target);
  });
  if (other === null) {
    return (
      <p className="m-auto max-w-sm text-center text-sm text-muted-foreground">
        Add another PostgreSQL database to this workspace to compare it with {connection.name}.
      </p>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label="Compare">
        <span className="text-xs">What {connection.name} needs to match</span>
        <Choice
          label="Other database"
          value={otherId}
          options={others.map(({ id, name }) => ({ value: id, label: name }))}
          onPick={setOtherId}
        />
      </Toolbar>
      {compared.error !== null ? (
        <Problem text={compared.error} onRetry={compared.reload} />
      ) : compared.data === null || compared.loading ? (
        <Loading />
      ) : (
        <Differences
          key={compared.key}
          environmentId={environmentId}
          connection={connection}
          differences={compared.data}
          other={other.name}
          onDone={compared.reload}
        />
      )}
    </div>
  );
}

import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseCall,
  DatabaseConnection,
  DatabaseRelation,
} from "@codepit/contracts/codepitDatabase";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { randomUUID } from "../../lib/utils";
import { askDatabase, callDatabase, showProblem } from "./databaseClient";
import { type ExportFormat, FORMATS, rowWriter, saveFile } from "./rowFormats";

type Start = Extract<DatabaseCall, { op: "export" }>["step"];

/** Saves every row, not only those that are shown. */
export function ExportMenu(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly name: string;
  readonly relation: DatabaseRelation | null;
  /** What to export, read when the user picks a format; null when there is nothing. */
  readonly start: () => Start | null;
  readonly formats?: ReadonlyArray<ExportFormat>;
}) {
  const { environmentId, connection } = props;
  const [progress, setProgress] = useState<number | null>(null);

  const run = async (format: ExportFormat) => {
    const step = props.start();
    if (step === null) return;
    const id = randomUUID();
    const ask = (next: Start) =>
      askDatabase<"export">(environmentId, connection, { op: "export", export: id, step: next });
    setProgress(0);
    try {
      let part = await ask(step);
      const writer = rowWriter(format, part.columns, props.relation);
      const parts = [writer.start, writer.rows(part.rows)];
      let count = part.rows.length;
      while (!part.done) {
        setProgress(count);
        part = await ask({ kind: "next" });
        parts.push(writer.rows(part.rows));
        count += part.rows.length;
      }
      parts.push(writer.end);
      saveFile(`${props.name}.${format}`, FORMATS[format].type, parts);
    } catch (error) {
      void callDatabase(environmentId, connection, {
        op: "export",
        export: id,
        step: { kind: "close" },
      }).catch(() => undefined);
      showProblem("Could not export", error instanceof Error ? error.message : String(error));
    }
    setProgress(null);
  };

  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost" disabled={progress !== null} />}>
        <DownloadIcon />
        {progress === null ? "Export" : `${progress.toLocaleString("en")} rows…`}
      </MenuTrigger>
      <MenuPopup align="end">
        {(props.formats ?? ["csv", "json", "sql"]).map((format) => (
          <MenuItem key={format} onClick={() => void run(format)}>
            {FORMATS[format].label}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

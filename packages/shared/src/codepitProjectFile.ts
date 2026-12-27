import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  CodepitProjectFile,
  CODEPIT_PROJECT_FILE_SCHEMA_URL,
} from "@codepit/contracts/codepitProjectFile";

import { fromLenientJson } from "./schemaJson.ts";

export const CodepitProjectFileFromJson = fromLenientJson(CodepitProjectFile);

const decodeCodepitProjectFile = Schema.decodeExit(CodepitProjectFileFromJson);

export function parseCodepitProjectFile(contents: string): CodepitProjectFile | null {
  const decoded = decodeCodepitProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildCodepitProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(CodepitProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: CODEPIT_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}

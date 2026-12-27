import {
  CodepitHostError,
  type CodepitDockerAction,
  type CodepitDockerContainer,
} from "@codepit/contracts/codepit";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import * as ProcessRunner from "../processRunner.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const field = (record: Record<string, unknown>, key: string) =>
  typeof record[key] === "string" ? record[key] : "";

/** Compose labels arrive as one `key=value,key=value` string. */
function parseLabels(raw: string): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  for (const pair of raw.split(",")) {
    const at = pair.indexOf("=");
    if (at > 0) labels.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return labels;
}

export function parseDockerPs(stdout: string): ReadonlyArray<CodepitDockerContainer> {
  return stdout.split("\n").flatMap((line): CodepitDockerContainer[] => {
    if (line.trim() === "") return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return [];
    }
    if (!isRecord(parsed)) return [];
    const labels = parseLabels(field(parsed, "Labels"));
    return [
      {
        id: field(parsed, "ID"),
        name: field(parsed, "Names"),
        image: field(parsed, "Image"),
        state: field(parsed, "State"),
        status: field(parsed, "Status"),
        ports: field(parsed, "Ports"),
        composeProject: labels.get("com.docker.compose.project") ?? null,
        composeService: labels.get("com.docker.compose.service") ?? null,
        composeWorkingDir: labels.get("com.docker.compose.project.working_dir") ?? null,
      },
    ];
  });
}

const runDocker = Effect.fn("Codepit.runDocker")(function* (
  operation: string,
  args: ReadonlyArray<string>,
  timeout: Duration.Input,
) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const output = yield* runner
    .run({
      command: "docker",
      args,
      timeout,
      maxOutputBytes: 4 * 1024 * 1024,
      outputMode: "truncate",
    })
    .pipe(Effect.mapError((error) => new CodepitHostError({ operation, detail: error.message })));
  if (output.code !== 0) {
    return yield* new CodepitHostError({
      operation,
      detail: output.stderr.trim() || `docker exited with code ${String(output.code)}`,
    });
  }
  return output;
});

export const listDockerContainers = Effect.fn("Codepit.listDockerContainers")(function* () {
  return yield* runDocker(
    "list Docker containers",
    ["ps", "-a", "--format", "{{json .}}"],
    "15 seconds",
  ).pipe(
    Effect.map((output) => ({
      available: true,
      detail: null,
      containers: parseDockerPs(output.stdout),
    })),
    // A missing docker command or a stopped daemon is a state to show, not a failure.
    Effect.catchTags({
      CodepitHostError: (error) =>
        Effect.succeed({ available: false, detail: error.detail, containers: [] }),
    }),
  );
});

export const runDockerAction = Effect.fn("Codepit.runDockerAction")(function* (input: {
  readonly id: string;
  readonly action: CodepitDockerAction;
}) {
  yield* runDocker(`${input.action} the container`, [input.action, "--", input.id], "60 seconds");
  return {};
});

export const readDockerLogs = Effect.fn("Codepit.readDockerLogs")(function* (input: {
  readonly id: string;
  readonly tail: number;
}) {
  const output = yield* runDocker(
    "read the container's logs",
    ["logs", "--tail", String(input.tail), "--timestamps", "--", input.id],
    "15 seconds",
  );
  // Containers write to both streams; docker logs passes each through as it came.
  return { text: [output.stdout, output.stderr].filter((part) => part.trim() !== "").join("\n") };
});

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

export interface NetworkedCommand {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

/** Codepit: puts a command on the network its folder uses, such as a project's VPN. */
export class AgentNetwork extends Context.Reference<{
  readonly enter: (cwd: string, command: NetworkedCommand) => Effect.Effect<NetworkedCommand>;
}>("codepit/process/AgentNetwork", {
  defaultValue: () => ({ enter: (_cwd, command) => Effect.succeed(command) }),
}) {}

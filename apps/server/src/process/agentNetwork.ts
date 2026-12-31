import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export interface NetworkedCommand {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

export class NetworkUnavailableError extends Schema.TaggedError<NetworkUnavailableError>()(
  "NetworkUnavailableError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

export interface AgentNetworkShape {
  /** For terminals and agents, which outlive a lost connection. */
  readonly enter: (cwd: string, command: NetworkedCommand) => Effect.Effect<NetworkedCommand>;
  /**
   * For one command that needs the network now, such as a push. Fails while the network is down;
   * `connect` first tries to bring it up. `offline` is for one that can do without, such as a
   * commit whose hooks may use it: it runs either way, but never on the host's network.
   */
  readonly reach: (
    cwd: string,
    command: NetworkedCommand,
    options: { readonly connect: boolean; readonly offline?: boolean },
  ) => Effect.Effect<NetworkedCommand, NetworkUnavailableError>;
  /** Identifies the network a folder uses; null is the host's own. */
  readonly networkOf: (cwd: string) => Effect.Effect<string | null>;
  /** One process inside each network now open, whose `/proc/<pid>/net` shows that network. */
  readonly insiders: Effect.Effect<ReadonlyArray<number>>;
}

/** Codepit: puts a command on the network its folder uses, such as a project's VPN. */
export class AgentNetwork extends Context.Reference<AgentNetworkShape>(
  "codepit/process/AgentNetwork",
  {
    defaultValue: () => ({
      enter: (_cwd, command) => Effect.succeed(command),
      reach: (_cwd, command) => Effect.succeed(command),
      networkOf: () => Effect.succeed(null),
      insiders: Effect.succeed([]),
    }),
  },
) {}

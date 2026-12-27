import { WS_METHODS } from "@codepit/contracts/rpc";
import { createEnvironmentRpcCommand } from "@codepit/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const codepitReadHerdrSession = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:read-herdr-session",
  tag: WS_METHODS.codepitReadHerdrSession,
});

export const codepitDockerList = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:docker-list",
  tag: WS_METHODS.codepitDockerList,
});

export const codepitDockerAction = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:docker-action",
  tag: WS_METHODS.codepitDockerAction,
});

export const codepitDockerLogs = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:docker-logs",
  tag: WS_METHODS.codepitDockerLogs,
});

export const codepitListPorts = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:list-ports",
  tag: WS_METHODS.codepitListPorts,
});

export const codepitFolderUsage = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:folder-usage",
  tag: WS_METHODS.codepitFolderUsage,
});

import { WS_METHODS } from "@t3tools/contracts/rpc";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const cockpitReadHerdrSession = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:cockpit:read-herdr-session",
  tag: WS_METHODS.cockpitReadHerdrSession,
});

export const cockpitDockerList = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:cockpit:docker-list",
  tag: WS_METHODS.cockpitDockerList,
});

export const cockpitDockerAction = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:cockpit:docker-action",
  tag: WS_METHODS.cockpitDockerAction,
});

export const cockpitDockerLogs = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:cockpit:docker-logs",
  tag: WS_METHODS.cockpitDockerLogs,
});

export const cockpitListPorts = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:cockpit:list-ports",
  tag: WS_METHODS.cockpitListPorts,
});

export const cockpitFolderUsage = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:cockpit:folder-usage",
  tag: WS_METHODS.cockpitFolderUsage,
});

import { WS_METHODS } from "@codepit/contracts/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@codepit/client-runtime/state/runtime";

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

export const codepitUsageOverview = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:usage-overview",
  tag: WS_METHODS.codepitUsageOverview,
});

export const codepitUsageChat = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:usage-chat",
  tag: WS_METHODS.codepitUsageChat,
});

export const codepitPlanRunLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  { label: "environment-data:codepit:plan-run", tag: WS_METHODS.codepitPlanRunSubscribe },
);

export const codepitPlanRunStart = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:plan-run-start",
  tag: WS_METHODS.codepitPlanRunStart,
});

export const codepitPlanRunAct = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:plan-run-act",
  tag: WS_METHODS.codepitPlanRunAct,
});

export const codepitVpnLive = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:codepit:vpn",
  tag: WS_METHODS.codepitVpnSubscribe,
});

export const codepitVpnInstall = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:vpn-install",
  tag: WS_METHODS.codepitVpnInstall,
});

export const codepitVpnImport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:vpn-import",
  tag: WS_METHODS.codepitVpnImport,
});

export const codepitVpnAct = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:vpn-act",
  tag: WS_METHODS.codepitVpnAct,
});

export const codepitVpnLogin = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:vpn-login",
  tag: WS_METHODS.codepitVpnLogin,
});

export const databaseLive = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:codepit:databases",
  tag: WS_METHODS.codepitDatabaseSubscribe,
});

export const databaseDiscover = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:database-discover",
  tag: WS_METHODS.codepitDatabaseDiscover,
});

export const databaseSave = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:database-save",
  tag: WS_METHODS.codepitDatabaseSave,
});

export const databaseAct = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:database-act",
  tag: WS_METHODS.codepitDatabaseAct,
});

export const databaseCall = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:database-call",
  tag: WS_METHODS.codepitDatabaseCall,
});

export const mailLive = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:codepit:mail",
  tag: WS_METHODS.codepitMailSubscribe,
});

export const mailSave = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:mail-save",
  tag: WS_METHODS.codepitMailSave,
});

export const mailAct = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:mail-act",
  tag: WS_METHODS.codepitMailAct,
});

export const mailCall = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:mail-call",
  tag: WS_METHODS.codepitMailCall,
});

export const codepitGitState = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:codepit:git-state",
  tag: WS_METHODS.codepitGitState,
});

export const codepitGitLog = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:codepit:git-log",
  tag: WS_METHODS.codepitGitLog,
});

export const codepitGitAct = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:git-act",
  tag: WS_METHODS.codepitGitAct,
});

export const codepitVpnAssign = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:vpn-assign",
  tag: WS_METHODS.codepitVpnAssign,
});

export const codepitVpnSetHosts = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:codepit:vpn-set-hosts",
  tag: WS_METHODS.codepitVpnSetHosts,
});

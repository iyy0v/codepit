import { Navigate, createFileRoute } from "@tanstack/react-router";

import { CodepitWorkspaceFrame } from "../codepit/CodepitWorkspaceFrame";
import { useRouteCodepitTab } from "../codepit/useRouteCodepitTab";
import { WorkspaceTerminalPane } from "../codepit/WorkspaceTerminalPane";
import { SidebarInset } from "../components/ui/sidebar";

function CodepitTerminalRoute() {
  const current = useRouteCodepitTab();
  if (current === null) return <Navigate to="/" replace />;
  if (current.tab.kind !== "terminal") return <Navigate to="/" replace />;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <CodepitWorkspaceFrame current={current}>
        <WorkspaceTerminalPane
          key={current.tab.id}
          workspace={current.workspace}
          tab={current.tab}
        />
      </CodepitWorkspaceFrame>
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/codepit/$workspaceId/$tabId")({
  component: CodepitTerminalRoute,
});

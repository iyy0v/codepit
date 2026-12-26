import { Navigate, createFileRoute } from "@tanstack/react-router";

import { CockpitWorkspaceFrame } from "../cockpit/CockpitWorkspaceFrame";
import { useRouteCockpitTab } from "../cockpit/useRouteCockpitTab";
import { WorkspaceTerminalPane } from "../cockpit/WorkspaceTerminalPane";
import { SidebarInset } from "../components/ui/sidebar";

function CockpitTerminalRoute() {
  const current = useRouteCockpitTab();
  if (current === null) return <Navigate to="/" replace />;
  if (current.tab.kind !== "terminal") return <Navigate to="/" replace />;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <CockpitWorkspaceFrame current={current}>
        <WorkspaceTerminalPane
          key={current.tab.id}
          workspace={current.workspace}
          tab={current.tab}
        />
      </CockpitWorkspaceFrame>
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/cockpit/$workspaceId/$tabId")({
  component: CockpitTerminalRoute,
});

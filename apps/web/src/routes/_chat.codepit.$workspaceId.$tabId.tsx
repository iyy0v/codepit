import { Navigate, createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

import { CodepitWorkspaceFrame } from "../codepit/CodepitWorkspaceFrame";
import { useRouteCodepitTab } from "../codepit/useRouteCodepitTab";
import { WorkspaceTerminalPane } from "../codepit/WorkspaceTerminalPane";
import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";

const DatabaseTab = lazy(() => import("../codepit/database/DatabaseTab"));

function CodepitTabRoute() {
  const current = useRouteCodepitTab();
  if (current === null) return <Navigate to="/" replace />;
  const { tab, workspace } = current;
  if (tab.kind === "agent") return <Navigate to="/" replace />;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <CodepitWorkspaceFrame current={current}>
        {tab.kind === "terminal" ? (
          <WorkspaceTerminalPane key={tab.id} workspace={workspace} tab={tab} />
        ) : (
          <Suspense fallback={<Spinner className="m-auto" />}>
            <DatabaseTab key={tab.id} workspace={workspace} tab={tab} />
          </Suspense>
        )}
      </CodepitWorkspaceFrame>
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/codepit/$workspaceId/$tabId")({
  component: CodepitTabRoute,
});

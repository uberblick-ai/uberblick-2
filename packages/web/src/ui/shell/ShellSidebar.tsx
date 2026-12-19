import { Sidebar } from "../sidebar/Sidebar.js";
import { HistorySidebar } from "../sidebar/HistorySidebar.js";
import type { AppShell } from "./use-app-shell.js";

export function ShellSidebar({ shell }: { shell: AppShell }) {
  const { workspace, workspaceLocation, serving, account, listing, settings, route, hubAdministration, settingsAccess } = shell.environment;
  const { narrowLayout, collapsed, sidebarOpen, sidebarContainer, sidebarCloseLabel, closeSidebarDrawer } = shell.layout;
  const { directory, sidebar } = shell.rooms;
  const { sidebarGroups, sidebarSelection } = shell.pins;
  const { workspaces, workspaceNames, setWorkspaceMenuOpen, onSwitchWorkspace, onSelect, onOpenAll, onOpenSettings, onBackToWorkspace } = shell.navigation;
  const { servingStatus, meta } = shell.readings;
  const { onCreate } = shell;
  const historyOpen = shell.history.active && !shell.rooms.deleted;
  return <Sidebar
      collapsed={narrowLayout ? false : collapsed}
      containerRef={sidebarContainer}
      collapseLabel={sidebarCloseLabel}
      onCollapse={() => closeSidebarDrawer()}
      connection={directory}
      sidebar={sidebar}
      groups={sidebarGroups}
      workspaces={workspaces}
      workspace={workspace}
      workspaceNames={workspaceNames}
      workspaceLocation={workspaceLocation}
      hubAcked={serving === null ? undefined : servingStatus?.hubAcked ?? null}
      notSharedReason={servingStatus?.notSharedReason ?? null}
      onWorkspaceMenuOpenChange={setWorkspaceMenuOpen}
      onSwitchWorkspace={onSwitchWorkspace}
      account={servingStatus?.notSharedReason ? { state: "unavailable" } : account}
      selected={sidebarSelection}
      onSelect={onSelect}
      onCreate={onCreate}
      onOpenAll={onOpenAll}
      onOpenSettings={onOpenSettings}
      onBackToWorkspace={onBackToWorkspace}
      allOpen={listing}
      settingsOpen={settings}
      settingsPage={route.kind === "settings" ? route.page : null}
      hubAdmin={hubAdministration.admin}
      workspaceAdmin={settingsAccess.workspaceAdmin}
      workspaceMember={settingsAccess.workspaceMember}
      devicesAvailable={settingsAccess.devicesAvailable}
      historyPane={historyOpen ? <HistorySidebar history={shell.history} title={meta?.title ?? ""} onNow={() => {
        if (narrowLayout && sidebarOpen) closeSidebarDrawer(shell.historyBack.current);
        shell.history.now();
      }} /> : null}
    />;
}

import { createContext, useContext } from "react";
import type { ReactElement, ReactNode } from "react";
import { ACTION_CLASSES, ACTION_FACE_CLASSES } from "../header-actions.js";
import { Button } from "../shadcn/button.js";
import type { ShellLayout } from "./layout.js";

const PaneSidebarContext = createContext<ShellLayout | null>(null);

export function PaneSidebarToggleProvider({ layout, children }: {
  layout: ShellLayout;
  children: ReactNode;
}): ReactElement {
  return <PaneSidebarContext.Provider value={layout}>{children}</PaneSidebarContext.Provider>;
}

export function PaneSidebarToggle(): ReactElement | null {
  const layout = useContext(PaneSidebarContext);
  if (layout === null) return null;
  const { sidebarToggle, sidebarToggleLabel, sidebarHidden, narrowLayout, setSidebarOpen, collapsed, setCollapsed } = layout;
  return <Button variant="plain" size="custom"
    ref={sidebarToggle}
    type="button"
    className={`ub-pane-sidebar-toggle ub-sidebar-toggle ${ACTION_CLASSES}`}
    aria-expanded={!sidebarHidden}
    aria-label={sidebarToggleLabel}
    title={sidebarToggleLabel}
    onClick={() => narrowLayout ? setSidebarOpen(true) : setCollapsed(!collapsed)}
  >
    <span className={ACTION_FACE_CLASSES}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" width="16" height="16" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M9 4v16" />
      </svg>
    </span>
  </Button>;
}

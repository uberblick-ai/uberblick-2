import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { Dispatch, RefCallback, RefObject, SetStateAction } from "react";
import { useStoredFlag } from "../hooks.js";

/** Sidebar preference, persisted per browser. */
const SIDEBAR_COLLAPSED_KEY = "uberblick.sidebar.collapsed";
/** Exact complement of Tailwind xl, including fractional CSS widths. */
const NARROW_LAYOUT_QUERY = "(width < 80rem)";

export interface ShellLayout {
  sidebarOpen: boolean;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  sidebarToggle: RefCallback<HTMLButtonElement>;
  sidebarContainer: RefObject<HTMLElement | null>;
  narrowLayout: boolean;
  closeSidebarDrawer(returnFocus?: HTMLElement | null): void;
  collapsed: boolean;
  setCollapsed(next: boolean): void;
  restoreSidebarFocus(event: Event): void;
  sidebarHidden: boolean;
  sidebarName: string;
  sidebarToggleLabel: string;
  sidebarCloseLabel: string;
}

/**
 * The sidebar and the threads rail share one narrow layout. `beforeChange`
 * runs on every reading, before React switches the layout branches.
 */
function useNarrowLayout(beforeChange: (narrow: boolean) => void): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(NARROW_LAYOUT_QUERY).matches ?? false);
  const notify = useEffectEvent(beforeChange);
  useEffect(() => {
    const query = window.matchMedia?.(NARROW_LAYOUT_QUERY);
    if (query === undefined) return;
    const update = (): void => {
      notify(query.matches);
      setNarrow(query.matches);
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

export function useShellLayout(settings: boolean): ShellLayout {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarToggleElement = useRef<HTMLButtonElement | null>(null);
  const focusedToggle = useRef(false);
  const sidebarToggle = useCallback((element: HTMLButtonElement | null) => {
    // Loading panes can replace their row; keep focus on its successor.
    if (element === null) focusedToggle.current = sidebarToggleElement.current === document.activeElement;
    sidebarToggleElement.current = element;
    if (element !== null && focusedToggle.current) {
      focusedToggle.current = false;
      element.focus({ preventScroll: true });
    }
  }, []);
  const sidebarContainer = useRef<HTMLElement | null>(null);
  const drawerReturnFocus = useRef<HTMLElement | null>(null);
  const focusAfterNarrowing = useRef(false);
  const narrowLayout = useNarrowLayout((narrow) => {
    // Capture focus before switching branches unmounts the docked sidebar.
    focusAfterNarrowing.current = narrow && sidebarContainer.current?.contains(document.activeElement) === true;
    setSidebarOpen(false);
  });
  useEffect(() => {
    if (!narrowLayout || !focusAfterNarrowing.current) return;
    focusAfterNarrowing.current = false;
    sidebarToggleElement.current?.focus();
  }, [narrowLayout]);
  // Navigation shares this callback with editor links; keep it stable across drawer changes.
  const closeSidebarDrawer = useCallback((returnFocus: HTMLElement | null = null) => {
    drawerReturnFocus.current = returnFocus;
    setSidebarOpen(false);
  }, []);
  const [collapsed, setCollapsed] = useStoredFlag(SIDEBAR_COLLAPSED_KEY, false);
  const previousCollapsed = useRef(collapsed);
  // Restore focus after a collapsing sidebar retires any portaled menu;
  // reading the initial stored preference must not steal focus.
  useEffect(() => {
    if (previousCollapsed.current === collapsed) return;
    previousCollapsed.current = collapsed;
    if (!narrowLayout) sidebarToggleElement.current?.focus();
  }, [collapsed, narrowLayout]);
  const restoreSidebarFocus = useCallback((event: Event) => {
    event.preventDefault();
    const target = drawerReturnFocus.current ?? sidebarToggleElement.current;
    drawerReturnFocus.current = null;
    target?.focus();
  }, []);
  const sidebarHidden = narrowLayout ? !sidebarOpen : collapsed;
  const sidebarName = settings ? "sidebar" : "document list";
  const sidebarToggleLabel = `${sidebarHidden ? "Show" : "Hide"} ${sidebarName}`;
  const sidebarCloseLabel = `Close ${sidebarName}`;

  return {
    sidebarOpen, setSidebarOpen, sidebarToggle, sidebarContainer, narrowLayout,
    closeSidebarDrawer, collapsed, setCollapsed, restoreSidebarFocus,
    sidebarHidden, sidebarName, sidebarToggleLabel, sidebarCloseLabel,
  };
}

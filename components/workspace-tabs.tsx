"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import { FileText, X } from "lucide-react";
import { navigation, viewNames, type View } from "./billing-ui";
import type { MasterRequest } from "./directory";
import type { EditorRequest } from "./document-editor";

type TabInfo = { id: string; title: string; view: View };
export type WorkspaceTab = TabInfo & (
  { type: "page" } | { type: "document"; documentId: string } |
  { type: "editor"; request: EditorRequest } | { type: "master"; request: MasterRequest }
);
export type WorkspaceTabsState = { tabs: WorkspaceTab[]; activeId: string };

export function pageTab(view: View): WorkspaceTab {
  return { id: "page-" + view, type: "page", view, title: viewNames[view] };
}

export function documentTab(view: View, documentId: string, title = "Document"): WorkspaceTab {
  return { id: "document-" + documentId, type: "document", view, documentId, title };
}

export function activeWorkspaceTab(state: WorkspaceTabsState) {
  return state.tabs.find(tab => tab.id === state.activeId) ?? state.tabs[0];
}

export function openWorkspaceTab(state: WorkspaceTabsState, tab: WorkspaceTab): WorkspaceTabsState {
  if (state.activeId === tab.id) return state;
  const tabs = state.tabs.some(item => item.id === tab.id) ? state.tabs : [...state.tabs, tab];
  return { tabs, activeId: tab.id };
}

export function closeWorkspaceTab(state: WorkspaceTabsState, id: string): WorkspaceTabsState {
  const index = state.tabs.findIndex(tab => tab.id === id);
  if (index < 0) return state;
  const tabs = state.tabs.filter(tab => tab.id !== id);
  if (!tabs.length) {
    const overview = pageTab("overview");
    return { tabs: [overview], activeId: overview.id };
  }
  return { tabs, activeId: state.activeId === id ? tabs[Math.min(index, tabs.length - 1)].id : state.activeId };
}

export function replaceWorkspaceTab(state: WorkspaceTabsState, id: string, tab: WorkspaceTab): WorkspaceTabsState {
  if (id === tab.id || !state.tabs.some(item => item.id === id)) return state;
  const tabs = state.tabs.some(item => item.id === tab.id)
    ? state.tabs.filter(item => item.id !== id)
    : state.tabs.map(item => item.id === id ? tab : item);
  return { tabs, activeId: state.activeId === id ? tab.id : state.activeId };
}

export const tabButtonId = (id: string) => "workspace-tab-" + id;
export const tabPanelId = (id: string) => "workspace-panel-" + id;

export function WorkspaceTabBar({ state, activate, close }: {
  state: WorkspaceTabsState; activate: (tab: WorkspaceTab) => void; close: (id: string) => void;
}) {
  const { tabs, activeId } = state;
  const [focusId, setFocusId] = useState<string | null>(null);
  const tabStop = tabs.some(tab => tab.id === focusId) ? focusId : activeId;

  useEffect(() => {
    document.getElementById(tabButtonId(activeId))?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  function keys(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Delete") {
      if (tabs.length === 1 && tabs[index].id === "page-overview") return;
      event.preventDefault();
      close(tabs[index].id);
      return;
    }
    if (event.key === "ArrowDown" && tabs[index].id === activeId) {
      event.preventDefault();
      document.getElementById(tabPanelId(activeId))?.focus();
      return;
    }
    const positions: Partial<Record<string, number>> = { ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 };
    const next = positions[event.key];
    if (next === undefined) return;
    event.preventDefault();
    document.getElementById(tabButtonId(tabs[next].id))?.focus();
  }

  return <div className="workspace-tabs" role="tablist" aria-label="Open workspace tabs" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocusId(null);
  }}>
    {tabs.map((tab, index) => {
      const selected = tab.id === activeId;
      const Icon = tab.type === "page" ? navigation.flatMap(group => [...group.items]).find(item => item.id === tab.view)?.icon ?? FileText : FileText;
      const closable = tabs.length > 1 || tab.id !== "page-overview";
      return <div key={tab.id} className="workspace-tab" data-selected={selected} role="presentation">
        <button type="button" role="tab" id={tabButtonId(tab.id)} aria-controls={tabPanelId(tab.id)} aria-selected={selected}
          aria-keyshortcuts={closable ? "ArrowDown Delete" : "ArrowDown"} tabIndex={tab.id === tabStop ? 0 : -1} title={tab.title}
          onClick={() => activate(tab)} onFocus={() => setFocusId(tab.id)} onKeyDown={event => keys(event, index)}>
          <Icon size={15} aria-hidden="true" /><span>{tab.title}</span>
        </button>
        {closable && <button type="button" className="workspace-tab-close" tabIndex={-1} aria-label={"Close " + tab.title} title={"Close " + tab.title}
          onClick={() => close(tab.id)}><X size={14} aria-hidden="true" /></button>}
      </div>;
    })}
  </div>;
}

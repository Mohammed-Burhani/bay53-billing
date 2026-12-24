"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowRight, Check, ChevronRight, CircleHelp, Command, LogOut, Menu, Plus, Search, Settings2, X } from "lucide-react";
import { allKinds, classificationLabel, kinds, matches, returnKinds, type BillingDocument, type Company, type InvoicePayment, type Kind, type Party, type Product, type Status, type Workspace } from "@/lib/billing";
import { useBillingAnalytics, useDirectoryPage, useDocumentContext, useDocumentPage, useLookupQuery } from "@/lib/billing-queries";
import { BillingConnectionError } from "@/lib/supabase/request";
import { StockShortageError, useDraftQuery, useEditorDrafts, useSaveCompany, useSaveDocument, useSaveMaster, useWorkspace, type DocumentSave } from "@/lib/workspace";
import { Brand, KindIcon, navigation, viewNames, WorkspaceAvatar, type View } from "./billing-ui";
import { Directory, MasterEditor, Settings, type DirectoryView, type MasterRequest } from "./directory";
import { DocumentEditor, type EditorRequest } from "./document-editor";
import { DocumentDetail, Documents } from "./documents";
import { InvoicePaymentDialog } from "./invoice-payment";
import { GstReports } from "./gst-reports";
import { LedgerReports } from "./ledger-reports";
import { Overview } from "./overview";
import { DraftButton, DraftDrawer } from "./saved-drafts";
import { WorkspaceAuth, WorkspaceMessage, type WorkspaceAccount } from "./workspace-auth";
import { activeWorkspaceTab, closeWorkspaceTab, documentTab, openWorkspaceTab, pageTab, replaceWorkspaceTab, tabButtonId, tabPanelId,
  WorkspaceTabBar, type WorkspaceTab, type WorkspaceTabsState } from "./workspace-tabs";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

type Route = { view: View; id?: string };
type Picker = "create" | "return" | "search" | "drafts";
type SearchResult = { key: string; title: string; description: string; kind?: Kind; action: () => void };

function readRoute(): Route {
  if (typeof window === "undefined") return { view: "overview" };
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view") ?? "overview";
  return { view: Object.hasOwn(viewNames, view) ? view as View : "overview", id: params.get("doc") || undefined };
}

function routeUrl(route: Route) {
  const url = new URL(window.location.href);
  url.searchParams.delete("view");
  url.searchParams.delete("doc");
  if (route.view !== "overview") url.searchParams.set("view", route.view);
  if (route.id) url.searchParams.set("doc", route.id);
  return url;
}

function tabFromRoute({ view, id }: Route) {
  return id ? documentTab(view, id) : pageTab(view);
}

function initialTabs(): WorkspaceTabsState {
  const tab = tabFromRoute(readRoute());
  return { tabs: tab.type === "document" ? [pageTab(tab.view), tab] : [tab], activeId: tab.id };
}

function DocumentWindow({ tab, label, workspace, actions, savingStatus }: {
  tab: Extract<WorkspaceTab, { type: "document" }>; label: (id: string, title: string) => void;
  workspace: Workspace; actions: {
    open: (doc: BillingDocument) => void; edit: (doc: BillingDocument) => void; create: (kind: Kind, sourceId: string) => void;
    changeStatus: (doc: BillingDocument, status: Status) => Promise<boolean>; copyLink: (doc: BillingDocument) => void;
  }; savingStatus: boolean;
}) {
  const context = useDocumentContext(tab.documentId);
  const detail = context.data?.doc;
  const number = detail?.number;

  useEffect(() => { if (number) label(tab.id, number); }, [number, label, tab.id]);

  if (!detail) return <header className="dialog-heading"><div><h2>{context.isPending ? "Loading document" : "Document unavailable"}</h2>
    <p>{context.error?.message ?? (context.isPending ? "Looking up the document." : "Check the reference and workspace.")}</p></div><CircleHelp size={20} /></header>;

  return <DocumentDetail doc={detail} workspace={{ ...workspace, documents: [detail, ...(context.data?.related ?? [])] }}
    open={actions.open} edit={() => actions.edit(detail)} create={kind => actions.create(kind, detail.id)} changeStatus={status => actions.changeStatus(detail, status)}
    savingStatus={savingStatus} copyLink={() => actions.copyLink(detail)} />;
}

function Sidebar({ workspace, account, view, mobile, go, close }: {
  workspace: Workspace; account: WorkspaceAccount; view: View; mobile: boolean; go: (view: View) => void; close: () => void;
}) {
  const [error, setError] = useState("");
  return <>
    {mobile && <button type="button" aria-label="Close navigation" className="nav-scrim" onClick={close} />}
    <aside className={"sidebar" + (mobile ? " nav-open" : "")}>
      <div className="sidebar-brand"><button type="button" onClick={() => go("overview")} aria-label="Bay53 overview"><Brand /></button><Button variant="ghost" size="icon" className="mobile-nav-close" aria-label="Close navigation" onClick={close}><X size={20} /></Button></div>
      <nav aria-label="Workspace">
        {navigation.map(group => <div className="nav-group" key={group.label || "overview"}>
          {group.label && <p>{group.label}</p>}
          {group.items.map(({ id, icon: Icon }) => <button type="button" key={id} aria-current={view === id || id === "returns" && returnKinds.includes(view as Kind) ? "page" : undefined} onClick={() => go(id)}><Icon size={17} strokeWidth={1.8} /><span>{viewNames[id]}</span></button>)}
        </div>)}
      </nav>
      <div className="sidebar-bottom">
        {account.organizations.length > 1 && <label className="workspace-selector"><span>Workspace</span>
          <select value={account.current.id} onChange={event => account.select(event.target.value)}>
            {account.organizations.map(item => <option key={item.id} value={item.id}>{item.profile.name}</option>)}
          </select>
        </label>}
        <button type="button" onClick={() => go("settings")} aria-current={view === "settings" ? "page" : undefined} className="sidebar-settings"><Settings2 size={17} /><span>Settings</span></button>
        <div className="sidebar-account"><WorkspaceAvatar workspace={workspace} /><span><b>{workspace.company.name}</b><small>Billing workspace</small></span><Button variant="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={() => void account.signOut().catch(cause => setError(cause.message))}><LogOut size={16} /></Button></div>
        {error && <small className="sidebar-error" role="alert">{error}</small>}
      </div>
    </aside>
  </>;
}

function CreatePicker({ returnsOnly, transaction, master }: { returnsOnly: boolean; transaction: (kind: Kind) => void; master: (view: DirectoryView) => void }) {
  return <>
    <header className="dialog-heading"><div><DialogTitle>{returnsOnly ? "New return or note" : "Create new"}</DialogTitle><DialogDescription>{returnsOnly ? "Choose how to record this adjustment." : "Start a transaction or add something to your directory."}</DialogDescription></div></header>
    <div className="create-list">
      {(returnsOnly ? returnKinds : allKinds).map(kind => <button type="button" key={kind} onClick={() => transaction(kind)}><KindIcon kind={kind} /><b>{kinds[kind].name}</b><ArrowRight size={15} /></button>)}
    </div>
    {!returnsOnly && <div className="create-masters"><span>Add to directory</span><div>{(["customers", "suppliers", "products"] as const).map(view => <Button key={view} onClick={() => master(view)} size="sm" variant="outline"><Plus size={14} />{viewNames[view].slice(0, -1)}</Button>)}</div></div>}
  </>;
}

function GlobalSearch({ open, master, start, drafts }: { open: (doc: BillingDocument) => void; master: (request: MasterRequest, name?: string) => void; start: (kind: Kind) => void; drafts: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(-1);
  const draftCount = useEditorDrafts().length;
  const term = useLookupQuery(query);
  const documents = useDocumentPage({ query: term, size: term ? 8 : 4 });
  const customers = useDirectoryPage<Party>("customers", term, 0, 4, !!term);
  const suppliers = useDirectoryPage<Party>("suppliers", term, 0, 4, !!term);
  const products = useDirectoryPage<Product>("products", term, 0, 5, !!term);
  const currentTerm = query.trim().replace(/\s+/g, " ") === term;
  const waiting = !currentTerm || documents.isFetching || !!term && (customers.isFetching || suppliers.isFetching || products.isFetching);
  const visibleDocs = currentTerm && !documents.isPlaceholderData ? documents.data?.rows ?? [] : [];
  const visibleParties = currentTerm && term ? [
    ...(customers.isPlaceholderData ? [] : customers.data?.rows ?? []), ...(suppliers.isPlaceholderData ? [] : suppliers.data?.rows ?? []),
  ] : [];
  const visibleProducts = currentTerm && term && !products.isPlaceholderData ? products.data?.rows ?? [] : [];
  const rows: SearchResult[] = [
    ...(draftCount && matches(query, "resume saved drafts unfinished documents") ? [{ key: "drafts", title: "Resume drafts", description: draftCount + " unfinished " + (draftCount === 1 ? "document" : "documents"), action: drafts }] : []),
    ...visibleDocs
      .map(doc => ({ key: doc.id, title: doc.number, description: kinds[doc.kind].name + " · " + doc.party.name, kind: doc.kind, action: () => open(doc) })),
    ...visibleParties.map(party => ({
      key: party.id, title: party.name, description: party.role === "customer" ? "Customer" : "Supplier", action: () => master({ view: party.role === "customer" ? "customers" : "suppliers", id: party.id }, party.name),
    })),
    ...visibleProducts.map(product => ({
      key: product.id, title: product.name, description: ["Product", product.sku, classificationLabel(product)].filter(Boolean).join(" · "), action: () => master({ view: "products", id: product.id }, product.name),
    })),
    ...allKinds.filter(kind => matches(query, "New " + kinds[kind].name)).slice(0, query ? 6 : 2).map(kind => ({
      key: kind, title: "New " + kinds[kind].name.toLowerCase(), description: "Quick create", kind, action: () => start(kind),
    })),
  ];
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!rows.length) return;
      event.preventDefault();
      const next = event.key === "ArrowDown" ? (index + 1) % rows.length : index < 0 ? rows.length - 1 : (index - 1 + rows.length) % rows.length;
      setIndex(next);
      document.getElementById("result-" + next)?.scrollIntoView({ block: "nearest" });
    }
  }

  return <div onKeyDown={keys} className="global-search">
    <header className="dialog-heading"><div><DialogTitle>Search workspace</DialogTitle><DialogDescription>Find documents, references, people, and products.</DialogDescription></div></header>
    <form onSubmit={(event: FormEvent) => { event.preventDefault(); rows[Math.max(index, 0)]?.action(); }} className="command-input"><Search size={20} /><input autoFocus aria-label="Search workspace" role="combobox" aria-haspopup="listbox" aria-expanded={rows.length > 0} aria-controls="search-results" aria-activedescendant={index >= 0 ? "result-" + index : undefined} placeholder="Try INV-1048 or Meridian…" value={query} onChange={event => { setQuery(event.target.value); setIndex(-1); }} /></form>
    <div className="command-results" id="search-results" role="listbox" aria-label="Search results">
      {rows.length === 0 && <p className="empty-line">{waiting ? "Searching…" : "No matches. Try a shorter search."}</p>}
      {rows.map((row, position) => <button id={"result-" + position} key={row.key} type="button" role="option" aria-selected={index === position} onClick={row.action}>{row.kind ? <KindIcon kind={row.kind} /> : <span className="kind-icon tone-lime"><Search size={15} /></span>}<span><b>{row.title}</b><small>{row.description}</small></span><ChevronRight size={16} /></button>)}
    </div>
    <footer className="command-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>Enter</kbd> Open</span><span><kbd>Esc</kbd> Close</span></footer>
  </div>;
}

function WorkspaceShell({ workspace, account }: { workspace: Workspace; account: WorkspaceAccount }) {
  const documentMutation = useSaveDocument();
  const masterMutation = useSaveMaster();
  const companyMutation = useSaveCompany();
  const [tabState, setTabState] = useState(initialTabs);
  const currentTabs = useRef(tabState);
  const activeTab = activeWorkspaceTab(tabState);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [paymentInvoice, setPaymentInvoice] = useState<BillingDocument | null>(null);
  const [mobile, setMobile] = useState(false);
  const [toast, setToast] = useState("");
  const statusRequests = useRef(new Map<string, Promise<void>>());
  const [savingStatuses, setSavingStatuses] = useState<ReadonlySet<string>>(() => new Set());
  const tabSaves = useRef(new Set<string>());
  const draftButton = useRef<HTMLButtonElement>(null);
  const pickerOrigin = useRef<HTMLElement | null>(null);
  const paymentOrigin = useRef<HTMLElement | null>(null);
  const overview = useBillingAnalytics(activeTab.view === "overview");

  const openPicker = useCallback((next: Picker) => {
    if (!document.querySelector('[data-slot="dialog-content"]')) {
      pickerOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setPicker(next);
  }, []);

  const updateTabs = useCallback((update: (state: WorkspaceTabsState) => WorkspaceTabsState, history: "push" | "replace" | "none") => {
    const previous = currentTabs.current;
    const next = update(previous);
    if (next === previous) return next;
    currentTabs.current = next;
    setTabState(next);
    if (history !== "none" && previous.activeId !== next.activeId) {
      const tab = activeWorkspaceTab(next);
      const url = routeUrl({ view: tab.view, id: tab.type === "document" ? tab.documentId : tab.type === "editor" ? tab.request.id : undefined });
      const state = { workspaceTab: tab.id };
      if (history === "replace") window.history.replaceState(state, "", url);
      else window.history.pushState(state, "", url);
      window.scrollTo(0, 0);
    }
    return next;
  }, []);

  const labelTab = useCallback((id: string, title: string) => {
    updateTabs(state => state.tabs.some(tab => tab.id === id && tab.title !== title)
      ? { ...state, tabs: state.tabs.map(tab => tab.id === id ? { ...tab, title } : tab) }
      : state, "none");
  }, [updateTabs]);

  useEffect(() => {
    function popstate() {
      const route = readRoute();
      const id = window.history.state?.workspaceTab;
      updateTabs(state => openWorkspaceTab(state, state.tabs.find(tab => tab.id === id) ?? tabFromRoute(route)), "none");
      pickerOrigin.current = null;
      setPicker(null);
      setMobile(false);
    }
    window.addEventListener("popstate", popstate);
    return () => window.removeEventListener("popstate", popstate);
  }, [updateTabs]);

  useEffect(() => {
    function shortcuts(event: globalThis.KeyboardEvent) {
      if (!event.defaultPrevented && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (picker || document.querySelector('[data-slot="dialog-content"]')) return;
        event.preventDefault();
        openPicker("search");
      }
      if (event.key === "Escape") setMobile(false);
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [openPicker, picker]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 3800);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function focusTab(id: string) {
    window.requestAnimationFrame(() => document.getElementById(tabButtonId(id))?.focus({ preventScroll: true }));
  }

  function showTab(tab: WorkspaceTab, focus = false) {
    updateTabs(state => openWorkspaceTab(state, tab), "push");
    pickerOrigin.current = null;
    setPicker(null);
    setMobile(false);
    if (focus) focusTab(tab.id);
  }

  function go(view: View) { showTab(pageTab(view), true); }

  function closeTab(id: string) {
    if (tabSaves.current.has(id)) return setToast("Wait for this tab to finish saving.");
    const next = updateTabs(state => closeWorkspaceTab(state, id), "replace");
    focusTab(next.activeId);
  }

  function open(doc: Pick<BillingDocument, "id" | "number" | "kind">) {
    showTab(documentTab(returnKinds.includes(doc.kind) ? "returns" : doc.kind, doc.id, doc.number), true);
  }

  function openEditor(request: EditorRequest, title: string) {
    const draftKey = request.draftKey ?? (request.id ? "edit:" + request.id : crypto.randomUUID());
    showTab({ id: "editor-" + draftKey, title, view: returnKinds.includes(request.kind) ? "returns" : request.kind,
      type: "editor", request: { ...request, draftKey } }, true);
  }

  function start(kind?: Kind, sourceId?: string) {
    if (kind) openEditor({ kind, sourceId }, "New " + kinds[kind].name.toLowerCase());
    else openPicker(activeTab.view === "returns" ? "return" : "create");
  }

  function editMaster(request: MasterRequest, name?: string) {
    const title = (request.id ? "Edit " : "Add ") + (name ?? viewNames[request.view].slice(0, -1).toLowerCase());
    showTab({ id: "master-" + request.view + "-" + (request.id ?? crypto.randomUUID()), type: "master", view: request.view, title, request }, true);
  }

  function editDocument(doc: BillingDocument) { openEditor({ kind: doc.kind, id: doc.id }, "Edit " + doc.number); }

  async function saveDocument(tabId: string, request: DocumentSave) {
    tabSaves.current.add(tabId);
    try {
      const saved = await documentMutation.mutateAsync(request);
      const tab = documentTab(returnKinds.includes(saved.kind) ? "returns" : saved.kind, saved.id, saved.number);
      const wasActive = currentTabs.current.activeId === tabId;
      updateTabs(state => replaceWorkspaceTab(state, tabId, tab), "replace");
      if (wasActive) focusTab(tab.id);
      setToast(saved.number + " saved");
    } finally { tabSaves.current.delete(tabId); }
  }

  function saveDocumentStatus(doc: BillingDocument, status: Status, payment?: InvoicePayment) {
    const pending = statusRequests.current.get(doc.id);
    if (pending) return pending;
    const request = documentMutation.mutateAsync({ doc: { ...doc, status, ...payment } })
      .then(saved => { setToast(saved.number + " marked " + saved.status.toLowerCase()); })
      .catch(error => {
        if (error instanceof BillingConnectionError) throw new Error("Could not confirm the status change. Check the current status before trying again.");
        if (error instanceof StockShortageError) throw new Error("Use Edit to review stock shortages before posting this " + kinds[doc.kind].name.toLowerCase() + ".");
        throw error;
      })
      .finally(() => {
        statusRequests.current.delete(doc.id);
        setSavingStatuses(new Set(statusRequests.current.keys()));
      });
    statusRequests.current.set(doc.id, request);
    setSavingStatuses(new Set(statusRequests.current.keys()));
    return request;
  }

  async function changeDocumentStatus(doc: BillingDocument, status: Status) {
    if (doc.kind === "invoice" && status === "Paid" && doc.status !== "Paid") {
      paymentOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPaymentInvoice(doc);
      return false;
    }
    await saveDocumentStatus(doc, status);
    return true;
  }

  async function saveMaster(tabId: string, item: Party | Product, openingStock?: number) {
    tabSaves.current.add(tabId);
    try {
      await masterMutation.mutateAsync({ item, openingStock });
      const wasActive = currentTabs.current.activeId === tabId;
      const next = updateTabs(state => closeWorkspaceTab(state, tabId), "replace");
      if (wasActive) focusTab(next.activeId);
      setToast(item.name + " saved");
    } finally { tabSaves.current.delete(tabId); }
  }

  async function saveCompany(company: Company) {
    await companyMutation.mutateAsync(company);
    setToast("Business profile saved");
  }

  async function copyLink(doc: BillingDocument) {
    const url = routeUrl({ view: returnKinds.includes(doc.kind) ? "returns" : doc.kind, id: doc.id });
    url.searchParams.set("org", account.current.id);
    try {
      await navigator.clipboard.writeText(url.href);
      setToast(doc.number + " link copied");
    } catch {
      open(doc);
      setToast("Copy the reference link from the address bar.");
    }
  }

  const view = activeTab.view;
  function openDrafts() {
    openPicker("drafts");
    pickerOrigin.current = draftButton.current;
  }
  const documentActions = { open, edit: editDocument, create: start, changeStatus: changeDocumentStatus, copyLink: (doc: BillingDocument) => void copyLink(doc) };

  function renderPage(page: View, active: boolean) {
    if (page === "overview") return <Overview workspace={{ ...workspace, documents: overview.data ?? [] }} go={go} create={start}
      createReturn={() => openPicker("return")} open={open} resumeDrafts={openDrafts}
      activity={{ loading: overview.isPending, error: overview.error?.message, retry: () => void overview.refetch() }} />;
    if (page === "gst") return <GstReports open={open} />;
    if (page === "ledger") return <LedgerReports company={workspace.company} open={open} />;
    if (page === "settings") return <Settings company={workspace.company} save={saveCompany} />;
    if (page === "customers" || page === "suppliers" || page === "products") {
      return <Directory view={page} edit={(id, name) => editMaster({ view: page, id }, name)} />;
    }
    return <Documents view={page} company={workspace.company} active={active} savingStatuses={savingStatuses} {...documentActions} />;
  }

  function renderTab(tab: WorkspaceTab, active: boolean) {
    if (tab.type === "page") return renderPage(tab.view, active);
    if (tab.type === "document") return <DocumentWindow tab={tab} label={labelTab} workspace={workspace} actions={documentActions}
      savingStatus={savingStatuses.has(tab.documentId) || documentMutation.isPending && documentMutation.variables?.doc.id === tab.documentId} />;
    if (tab.type === "editor") return <DocumentEditor active={active} workspace={workspace} request={tab.request}
      onSave={request => saveDocument(tab.id, request)} onOpen={open} onCancel={() => closeTab(tab.id)} />;
    return <MasterEditor inWorkspace company={workspace.company} request={tab.request}
      save={(item, openingStock) => saveMaster(tab.id, item, openingStock)} cancel={() => closeTab(tab.id)} />;
  }

  return <div className="app-shell">
    <a href="#main" className="skip-link">Skip to workspace</a>
    <WorkspaceTabBar state={tabState} activate={showTab} close={closeTab} />
    <Sidebar workspace={workspace} account={account} view={view} mobile={mobile} go={go} close={() => setMobile(false)} />
    <div className="workspace">
      <header className="toolbar">
        <div className="toolbar-location">
          <Button variant="ghost" size="icon" className="toolbar-menu" onClick={() => setMobile(!mobile)} aria-expanded={mobile} aria-label="Toggle navigation"><Menu size={22} /></Button>
          <span>Billing Desk</span><ChevronRight size={14} /><strong>{activeTab.title}</strong>
        </div>
        <div className="toolbar-actions">
          <button type="button" className="search-trigger" onClick={() => openPicker("search")} aria-label="Search workspace"><Search size={16} /><span>Search workspace</span><kbd><Command size={11} /> K</kbd></button>
          <DraftButton buttonRef={draftButton} open={picker === "drafts"} feedbackPaused={!!picker || !!paymentInvoice} onClick={openDrafts} />
          <Button variant="accent" onClick={() => openPicker("create")}><Plus size={17} /><span>Create new</span></Button>
        </div>
      </header>
      <main id="main" className="workspace-main" tabIndex={-1}>
        {tabState.tabs.map(tab => {
          const active = tab.id === activeTab.id;
          return <section key={tab.id} id={tabPanelId(tab.id)} role="tabpanel" aria-labelledby={tabButtonId(tab.id)} hidden={!active}
            className={tab.type === "page" ? "workspace-tab-panel" : "workspace-tab-panel workspace-window"} tabIndex={0}>
            {renderTab(tab, active)}
          </section>;
        })}
      </main>
    </div>
    <Dialog open={!!picker} onOpenChange={isOpen => { if (!isOpen) setPicker(null); }}>
      <DialogContent className={picker === "drafts" ? "draft-drawer" : picker === "search" ? "search-modal" : undefined} onCloseAutoFocus={event => {
        event.preventDefault();
        pickerOrigin.current?.focus();
        pickerOrigin.current = null;
      }}>
        {picker === "search" ? <GlobalSearch open={open} master={editMaster} start={start} drafts={openDrafts} />
          : picker === "drafts" ? <DraftDrawer openKeys={tabState.tabs.flatMap(tab => tab.type === "editor" && tab.request.draftKey ? [tab.request.draftKey] : [])} resume={openEditor} />
          : picker && <CreatePicker returnsOnly={picker === "return"} transaction={start} master={view => editMaster({ view })} />}
      </DialogContent>
    </Dialog>
    {paymentInvoice && <InvoicePaymentDialog key={paymentInvoice.id} invoice={paymentInvoice}
      save={payment => saveDocumentStatus(paymentInvoice, "Paid", payment)} close={() => setPaymentInvoice(null)} restoreFocus={() => {
        const origin = paymentOrigin.current;
        paymentOrigin.current = null;
        if (origin?.isConnected) origin.focus();
        else focusTab(currentTabs.current.activeId);
      }} />}
    {toast && <div className="toast" role="status"><span><Check size={16} /></span>{toast}<Button variant="ghost" size="icon" aria-label="Dismiss notification" onClick={() => setToast("")}><X size={16} /></Button></div>}
  </div>;
}

export function BillingApp() {
  return <WorkspaceAuth>{account => <WorkspaceLoader account={account} />}</WorkspaceAuth>;
}

function WorkspaceLoader({ account }: { account: WorkspaceAccount }) {
  const workspace = useWorkspace();
  const drafts = useDraftQuery();
  if ((!workspace.data && workspace.isError) || (!drafts.data && drafts.isError)) return <WorkspaceMessage title="Could not load billing data">
    <p role="alert">{workspace.error?.message ?? drafts.error?.message}</p>
    <Button onClick={() => { void workspace.refetch(); void drafts.refetch(); }}>Try again</Button>
  </WorkspaceMessage>;
  if (!workspace.data || !drafts.data) return <WorkspaceMessage title="Loading billing data" />;
  return <WorkspaceShell workspace={workspace.data} account={account} />;
}

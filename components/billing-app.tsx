"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowRight, Check, ChevronRight, CircleHelp, Command, LogOut, Menu, Plus, Search, Settings2, X } from "lucide-react";
import { allKinds, classificationLabel, kinds, matches, returnKinds, type BillingDocument, type Company, type Kind, type Party, type Product, type Status, type Workspace } from "@/lib/billing";
import { useBillingAnalytics, useDirectoryPage, useDocumentContext, useDocumentPage, useLookupQuery } from "@/lib/billing-queries";
import { BillingConnectionError } from "@/lib/supabase/request";
import { useDraftQuery, useEditorDrafts, useSaveCompany, useSaveDocument, useSaveMaster, useWorkspace } from "@/lib/workspace";
import { Brand, KindIcon, navigation, viewNames, WorkspaceAvatar, type View } from "./billing-ui";
import { Directory, MasterEditor, Settings, type DirectoryView, type MasterRequest } from "./directory";
import { DocumentEditor, type EditorRequest } from "./document-editor";
import { DocumentDetail, Documents } from "./documents";
import { GstReports } from "./gst-reports";
import { Overview } from "./overview";
import { DraftButton, DraftDrawer } from "./saved-drafts";
import { WorkspaceAuth, WorkspaceMessage, type WorkspaceAccount } from "./workspace-auth";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

type Route = { view: View; id?: string };
type Modal = { type: "create" | "return" | "search" | "drafts" } | { type: "editor"; request: EditorRequest } | { type: "master"; request: MasterRequest };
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

function GlobalSearch({ open, master, start, drafts }: { open: (doc: BillingDocument) => void; master: (request: MasterRequest) => void; start: (kind: Kind) => void; drafts: () => void }) {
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
      key: party.id, title: party.name, description: party.role === "customer" ? "Customer" : "Supplier", action: () => master({ view: party.role === "customer" ? "customers" : "suppliers", id: party.id }),
    })),
    ...visibleProducts.map(product => ({
      key: product.id, title: product.name, description: ["Product", product.sku, classificationLabel(product)].filter(Boolean).join(" · "), action: () => master({ view: "products", id: product.id }),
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
  const [route, setRoute] = useState(readRoute);
  const [modal, setModal] = useState<Modal | null>(null);
  const [mobile, setMobile] = useState(false);
  const [toast, setToast] = useState("");
  const statusRequests = useRef(new Map<string, Promise<void>>());
  const draftButton = useRef<HTMLButtonElement>(null);
  const openedFromDrafts = useRef(false);
  const context = useDocumentContext(route.id);
  const detail = context.data?.doc;
  const overview = useBillingAnalytics(route.view === "overview");

  useEffect(() => {
    function popstate() { setRoute(readRoute()); setModal(null); setMobile(false); }
    window.addEventListener("popstate", popstate);
    return () => window.removeEventListener("popstate", popstate);
  }, []);

  useEffect(() => {
    function shortcuts(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!modal && !route.id) setModal({ type: "search" });
      }
      if (event.key === "Escape") setMobile(false);
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [modal, route.id]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 3800);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function navigate(next: Route, replace = false) {
    const url = routeUrl(next);
    if (url.href !== window.location.href) {
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
    setRoute(next);
  }

  function go(view: View) {
    navigate({ view });
    setModal(null);
    setMobile(false);
    window.scrollTo(0, 0);
  }

  function open(doc: BillingDocument) {
    navigate({ view: route.view, id: doc.id });
    setModal(null);
  }

  function close() {
    if (documentMutation.isPending || masterMutation.isPending) return;
    if (modal) setModal(null);
    else if (route.id) navigate({ view: route.view }, true);
  }

  function start(kind?: Kind, sourceId?: string) {
    setModal(kind ? { type: "editor", request: { kind, sourceId } } : { type: route.view === "returns" ? "return" : "create" });
  }

  function editMaster(request: MasterRequest) {
    setModal({ type: "master", request });
  }

  function editDocument(doc: BillingDocument) {
    setModal({ type: "editor", request: { kind: doc.kind, id: doc.id } });
  }

  async function saveDocument(doc: BillingDocument, draftKey?: string) {
    const saved = await documentMutation.mutateAsync({ doc, draftKey });
    navigate({ view: route.view, id: saved.id });
    setModal(null);
    setToast(saved.number + " saved");
  }

  function changeDocumentStatus(doc: BillingDocument, status: Status) {
    const pending = statusRequests.current.get(doc.id);
    if (pending) return pending;
    const request = documentMutation.mutateAsync({ doc: { ...doc, status } })
      .then(saved => { setToast(saved.number + " marked " + saved.status.toLowerCase()); })
      .catch(error => {
        if (error instanceof BillingConnectionError) throw new Error("Could not confirm the status change. Check the current status before trying again.");
        throw error;
      })
      .finally(() => { statusRequests.current.delete(doc.id); });
    statusRequests.current.set(doc.id, request);
    return request;
  }

  async function saveMaster(item: Party | Product, openingStock?: number) {
    await masterMutation.mutateAsync({ item, openingStock });
    setModal(null);
    setToast(item.name + " saved");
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

  const view = route.view;
  const directory = view === "customers" || view === "suppliers" || view === "products";
  const dialogOpen = !!(modal || route.id);
  function openDrafts() {
    openedFromDrafts.current = true;
    setModal({ type: "drafts" });
  }

  return <div className="app-shell">
    <a href="#main" className="skip-link">Skip to workspace</a>
    <Sidebar workspace={workspace} account={account} view={view} mobile={mobile} go={go} close={() => setMobile(false)} />
    <div className="workspace">
      <header className="toolbar">
        <div className="toolbar-location">
          <Button variant="ghost" size="icon" className="toolbar-menu" onClick={() => setMobile(!mobile)} aria-expanded={mobile} aria-label="Toggle navigation"><Menu size={22} /></Button>
          <span>Billing Desk</span><ChevronRight size={14} /><strong>{viewNames[view]}</strong>
        </div>
        <div className="toolbar-actions">
          <button type="button" className="search-trigger" onClick={() => setModal({ type: "search" })} aria-label="Search workspace"><Search size={16} /><span>Search workspace</span><kbd><Command size={11} /> K</kbd></button>
          <DraftButton buttonRef={draftButton} open={modal?.type === "drafts"} feedbackPaused={dialogOpen} onClick={openDrafts} />
          <Button variant="accent" onClick={() => setModal({ type: "create" })}><Plus size={17} /><span>Create new</span></Button>
        </div>
      </header>
      <main id="main" className="workspace-main" tabIndex={-1}>
        {view === "overview" ? <Overview workspace={{ ...workspace, documents: overview.data ?? [] }} go={go} create={start} createReturn={() => setModal({ type: "return" })} open={open} resumeDrafts={openDrafts}
          activity={{ loading: overview.isPending, error: overview.error?.message, retry: () => void overview.refetch() }} />
          : view === "gst" ? <GstReports open={open} />
          : view === "settings" ? <Settings company={workspace.company} save={saveCompany} />
          : directory ? <Directory key={view} view={view} edit={id => editMaster({ view, id })} />
          : <Documents key={view} view={view} open={open} edit={editDocument} create={start}
            changeStatus={changeDocumentStatus} copyLink={doc => void copyLink(doc)} />}
      </main>
    </div>
    <Dialog open={dialogOpen} onOpenChange={isOpen => { if (!isOpen) close(); }}>
      <DialogContent className={modal?.type === "drafts" ? "draft-drawer" : modal?.type === "editor" ? "document-modal"
        : modal?.type === "search" ? "search-modal" : detail && !modal ? "document-modal print-modal" : "small-modal"} onCloseAutoFocus={event => {
        if (!openedFromDrafts.current) return;
        event.preventDefault();
        openedFromDrafts.current = false;
        draftButton.current?.focus();
      }}>
        {modal?.type === "editor" ? <DocumentEditor key={modal.request.draftKey ?? modal.request.kind + (modal.request.id || modal.request.sourceId || "")} workspace={workspace} request={modal.request} onSave={saveDocument} onOpen={open} onCancel={close} />
          : modal?.type === "master" ? <MasterEditor key={modal.request.view + (modal.request.id || "")} company={workspace.company} request={modal.request} save={saveMaster} cancel={close} />
          : modal?.type === "search" ? <GlobalSearch open={open} master={editMaster} start={start} drafts={openDrafts} />
          : modal?.type === "drafts" ? <DraftDrawer resume={request => setModal({ type: "editor", request })} />
          : modal?.type === "create" || modal?.type === "return" ? <CreatePicker returnsOnly={modal.type === "return"} transaction={start} master={view => editMaster({ view })} />
          : detail ? <DocumentDetail key={detail.id} doc={detail} workspace={{ ...workspace, documents: [detail, ...(context.data?.related ?? [])] }} open={open} edit={() => editDocument(detail)} create={kind => start(kind, detail.id)} changeStatus={status => changeDocumentStatus(detail, status)} savingStatus={documentMutation.isPending && documentMutation.variables?.doc.id === detail.id} copyLink={() => void copyLink(detail)} />
          : <header className="dialog-heading"><div><DialogTitle>{context.isPending ? "Loading document" : "Document unavailable"}</DialogTitle>
            <DialogDescription>{context.error?.message ?? (context.isPending ? "Looking up the document." : "Check the reference and workspace.")}</DialogDescription></div><CircleHelp size={20} /></header>}
      </DialogContent>
    </Dialog>
    {toast && modal?.type !== "editor" && modal?.type !== "master" && <div className="toast" role="status"><span><Check size={16} /></span>{toast}<Button variant="ghost" size="icon" aria-label="Dismiss notification" onClick={() => setToast("")}><X size={16} /></Button></div>}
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

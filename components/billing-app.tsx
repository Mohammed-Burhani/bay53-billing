"use client";

import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowRight, Check, ChevronRight, CircleHelp, Command, LogOut, Menu, Plus, Search, Settings2, X } from "lucide-react";
import { allKinds, documentMatches, duplicateSupplierBill, kinds, matches, nextNumber, remainingQuantity, returnKinds, suggestedActions, type BillingDocument, type Company, type Kind, type Party, type Product, type Workspace } from "@/lib/billing";
import { signOut, updateWorkspace, useEditorDrafts, useSession, useWorkspace } from "@/lib/workspace";
import { Brand, KindIcon, navigation, viewNames, WorkspaceAvatar, type View } from "./billing-ui";
import { Directory, MasterEditor, Settings, type DirectoryView, type MasterRequest } from "./directory";
import { DocumentEditor, type EditorRequest } from "./document-editor";
import { DocumentDetail, Documents } from "./documents";
import { GstReports } from "./gst-reports";
import { Login } from "./login";
import { Overview } from "./overview";
import { DraftPicker, DraftShortcut } from "./saved-drafts";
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

function Sidebar({ workspace, view, mobile, go, close }: { workspace: Workspace; view: View; mobile: boolean; go: (view: View) => void; close: () => void }) {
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
        <button type="button" onClick={() => go("settings")} aria-current={view === "settings" ? "page" : undefined} className="sidebar-settings"><Settings2 size={17} /><span>Settings</span></button>
        <div className="sidebar-account"><WorkspaceAvatar workspace={workspace} /><span><b>{workspace.company.name}</b><small>Demo workspace</small></span><Button variant="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={signOut}><LogOut size={16} /></Button></div>
      </div>
    </aside>
  </>;
}

function CreatePicker({ returnsOnly, transaction, master, drafts }: { returnsOnly: boolean; transaction: (kind: Kind) => void; master: (view: DirectoryView) => void; drafts: () => void }) {
  return <>
    <header className="dialog-heading"><div><DialogTitle>{returnsOnly ? "New return or note" : "Create new"}</DialogTitle><DialogDescription>{returnsOnly ? "Choose how to record this adjustment." : "Start a transaction or add something to your directory."}</DialogDescription></div></header>
    <div className="create-list">
      {(returnsOnly ? returnKinds : allKinds).map(kind => <button type="button" key={kind} onClick={() => transaction(kind)}><KindIcon kind={kind} /><b>{kinds[kind].name}</b><ArrowRight size={15} /></button>)}
    </div>
    {!returnsOnly && <div className="create-masters"><DraftShortcut onClick={drafts} /><span>Add to directory</span><div>{(["customers", "suppliers", "products"] as const).map(view => <Button key={view} onClick={() => master(view)} size="sm" variant="outline"><Plus size={14} />{viewNames[view].slice(0, -1)}</Button>)}</div></div>}
  </>;
}

function GlobalSearch({ workspace, open, master, start, drafts }: { workspace: Workspace; open: (doc: BillingDocument) => void; master: (request: MasterRequest) => void; start: (kind: Kind) => void; drafts: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(-1);
  const draftCount = useEditorDrafts().length;
  const rows: SearchResult[] = [
    ...(draftCount && matches(query, "resume saved drafts unfinished documents") ? [{ key: "drafts", title: "Resume drafts", description: draftCount + " unfinished " + (draftCount === 1 ? "document" : "documents"), action: drafts }] : []),
    ...workspace.documents.filter(doc => documentMatches(doc, query) || matches(query, workspace.documents.find(item => item.id === doc.sourceId)?.number ?? "")).slice(0, query ? 8 : 4)
      .map(doc => ({ key: doc.id, title: doc.number, description: kinds[doc.kind].name + " · " + doc.party.name, kind: doc.kind, action: () => open(doc) })),
    ...(query ? workspace.parties.filter(party => matches(query, party.name, party.gstin, party.email)).slice(0, 5).map(party => ({
      key: party.id, title: party.name, description: party.role === "customer" ? "Customer" : "Supplier", action: () => master({ view: party.role === "customer" ? "customers" : "suppliers", id: party.id }),
    })) : []),
    ...(query ? workspace.products.filter(product => matches(query, product.name, product.sku, product.hsn)).slice(0, 5).map(product => ({
      key: product.id, title: product.name, description: "Product · " + (product.sku || "Directory"), action: () => master({ view: "products", id: product.id }),
    })) : []),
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
      {rows.length === 0 && <p className="empty-line">No matches. Try a shorter search.</p>}
      {rows.map((row, position) => <button id={"result-" + position} key={row.key} type="button" role="option" aria-selected={index === position} onClick={row.action}>{row.kind ? <KindIcon kind={row.kind} /> : <span className="kind-icon tone-lime"><Search size={15} /></span>}<span><b>{row.title}</b><small>{row.description}</small></span><ChevronRight size={16} /></button>)}
    </div>
    <footer className="command-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>Enter</kbd> Open</span><span><kbd>Esc</kbd> Close</span></footer>
  </div>;
}

function WorkspaceShell() {
  const workspace = useWorkspace();
  const [route, setRoute] = useState(readRoute);
  const [modal, setModal] = useState<Modal | null>(null);
  const [mobile, setMobile] = useState(false);
  const [toast, setToast] = useState("");
  const detail = workspace.documents.find(doc => doc.id === route.id);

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

  function persistDocument(doc: BillingDocument, base?: string) {
    const id = doc.id || crypto.randomUUID();
    let number = doc.number;
    updateWorkspace(current => {
      const { documents } = current;
      if (doc.id) {
        const existing = documents.find(item => item.id === doc.id);
        if (!existing) throw new Error("This document is no longer available.");
        if (base !== undefined && base !== JSON.stringify(existing)) throw new Error("This document changed after you started the draft.");
      }
      const duplicate = duplicateSupplierBill(doc, documents);
      if (duplicate) throw new Error("This supplier reference was already recorded as " + duplicate.number + ".");
      if (!doc.id) number = nextNumber(doc.kind, documents);
      const source = documents.find(item => item.id === doc.sourceId);
      const quantityReturn = doc.kind === "salesReturn" || doc.kind === "purchaseReturn";
      if (doc.sourceId && !source) throw new Error("The linked document is no longer available.");
      if (source && doc.date < source.date) throw new Error("The date must be on or after the linked document date.");
      if (source && doc.status !== "Void" && !suggestedActions(source, documents.filter(item => item.id !== id)).includes(doc.kind)) throw new Error("This reference is already converted or cannot be used in its current status.");
      if (source && quantityReturn && doc.status !== "Void") {
        for (const line of doc.lines) {
          const original = source.lines.find(item => item.id === line.sourceLineId);
          if (!original || line.quantity > remainingQuantity(source, original, documents, id)) throw new Error("A return quantity exceeds what remains on the source document.");
        }
      }
      const children = documents.filter(item => item.sourceId === id && item.status !== "Void");
      if (children.length && (doc.status === "Void" || (doc.status === "Draft" && doc.kind !== "quote"))) throw new Error("Void active linked documents before changing this document to " + doc.status.toLowerCase() + ".");
      if (children.some(item => item.date < doc.date)) throw new Error("The date must be on or before the dates of linked documents.");
      const returnedLines = children.filter(item => item.kind === "salesReturn" || item.kind === "purchaseReturn").flatMap(item => item.lines);
      for (const sourceLineId of new Set(returnedLines.map(item => item.sourceLineId))) {
        const line = doc.lines.find(item => item.id === sourceLineId);
        const returned = returnedLines.filter(item => item.sourceLineId === sourceLineId);
        const quantity = returned.reduce((sum, item) => sum + item.quantity, 0);
        if (!line || line.quantity + 1e-8 < quantity || returned.some(item => item.price !== line.price || item.gst !== line.gst || item.discount !== line.discount)) {
          throw new Error("Keep the rates and quantities already used in linked returns.");
        }
      }
      const saved = { ...doc, id, number };
      return { ...current, documents: doc.id ? documents.map(item => item.id === id ? saved : item) : [saved, ...documents] };
    });
    return { id, number };
  }

  function saveDocument(doc: BillingDocument, base?: string) {
    const { id, number } = persistDocument(doc, base);
    navigate({ view: route.view, id });
    setModal(null);
    setToast(number + " saved");
  }

  function markPaidFromList(doc: BillingDocument) {
    const { number } = persistDocument({ ...doc, status: "Paid" }, JSON.stringify(doc));
    setToast(number + " marked paid");
  }

  function saveMaster(item: Party | Product) {
    updateWorkspace(current => {
      if ("sku" in item) return { ...current, products: [item, ...current.products.filter(row => row.id !== item.id)] };
      return { ...current, parties: [item, ...current.parties.filter(row => row.id !== item.id)] };
    });
    setModal(null);
    setToast(item.name + " saved");
  }

  function saveCompany(company: Company) {
    updateWorkspace(current => ({ ...current, company }));
    setToast("Business profile saved");
  }

  async function copyLink(doc: BillingDocument) {
    const url = routeUrl({ view: returnKinds.includes(doc.kind) ? "returns" : doc.kind, id: doc.id });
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
  const openDrafts = () => setModal({ type: "drafts" });

  return <div className="app-shell">
    <a href="#main" className="skip-link">Skip to workspace</a>
    <Sidebar workspace={workspace} view={view} mobile={mobile} go={go} close={() => setMobile(false)} />
    <div className="workspace">
      <header className="toolbar">
        <div className="toolbar-location">
          <Button variant="ghost" size="icon" className="toolbar-menu" onClick={() => setMobile(!mobile)} aria-expanded={mobile} aria-label="Toggle navigation"><Menu size={22} /></Button>
          <span>Billing Desk</span><ChevronRight size={14} /><strong>{viewNames[view]}</strong>
        </div>
        <div className="toolbar-actions">
          <button type="button" className="search-trigger" onClick={() => setModal({ type: "search" })} aria-label="Search workspace"><Search size={16} /><span>Search workspace</span><kbd><Command size={11} /> K</kbd></button>
          <Button variant="accent" onClick={() => setModal({ type: "create" })}><Plus size={17} /><span>Create new</span></Button>
        </div>
      </header>
      <main id="main" className="workspace-main" tabIndex={-1}>
        {view === "overview" ? <Overview workspace={workspace} go={go} create={start} createReturn={() => setModal({ type: "return" })} open={open} resumeDrafts={openDrafts} />
          : view === "gst" ? <GstReports workspace={workspace} open={open} />
          : view === "settings" ? <Settings company={workspace.company} save={saveCompany} />
          : directory ? <Directory key={view} view={view} workspace={workspace} edit={id => editMaster({ view, id })} />
          : <Documents key={view} view={view} workspace={workspace} open={open} edit={editDocument} create={start}
            markPaid={markPaidFromList} copyLink={doc => void copyLink(doc)} />}
      </main>
    </div>
    <Dialog open={!!(modal || route.id)} onOpenChange={isOpen => { if (!isOpen) close(); }}>
      <DialogContent className={modal?.type === "editor" ? "document-modal" : modal?.type === "search" ? "search-modal" : detail && !modal ? "document-modal print-modal" : "small-modal"}>
        {modal?.type === "editor" ? <DocumentEditor key={modal.request.draftKey ?? modal.request.kind + (modal.request.id || modal.request.sourceId || "")} workspace={workspace} request={modal.request} onSave={saveDocument} onOpen={open} onCancel={close} />
          : modal?.type === "master" ? <MasterEditor key={modal.request.view + (modal.request.id || "")} workspace={workspace} request={modal.request} save={saveMaster} cancel={close} />
          : modal?.type === "search" ? <GlobalSearch workspace={workspace} open={open} master={editMaster} start={start} drafts={openDrafts} />
          : modal?.type === "drafts" ? <DraftPicker workspace={workspace} resume={request => setModal({ type: "editor", request })} />
          : modal?.type === "create" || modal?.type === "return" ? <CreatePicker returnsOnly={modal.type === "return"} transaction={start} master={view => editMaster({ view })} drafts={openDrafts} />
          : detail ? <DocumentDetail key={detail.id} doc={detail} workspace={workspace} open={open} edit={() => editDocument(detail)} create={kind => start(kind, detail.id)} changeStatus={status => saveDocument({ ...detail, status }, JSON.stringify(detail))} copyLink={() => void copyLink(detail)} />
          : <header className="dialog-heading"><div><DialogTitle>Document unavailable</DialogTitle><DialogDescription>This reference can be opened in the browser where the document was saved.</DialogDescription></div><CircleHelp size={20} /></header>}
      </DialogContent>
    </Dialog>
    {toast && <div className="toast" role="status"><span><Check size={16} /></span>{toast}<Button variant="ghost" size="icon" aria-label="Dismiss notification" onClick={() => setToast("")}><X size={16} /></Button></div>}
  </div>;
}

export function BillingApp() {
  return useSession() ? <WorkspaceShell /> : <Login />;
}

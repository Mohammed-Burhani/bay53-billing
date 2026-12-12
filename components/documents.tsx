"use client";

import { useState } from "react";
import { ArrowRight, Check, ChevronRight, Copy, FileText, Link2, List, Pencil, Plus, Printer, Search, Table2 } from "lucide-react";
import { convertedDocuments, dateKey, dateLabel, kinds, lineTotals, money, relatedDocuments, returnKinds, stateNames, suggestedActions, taxRegion, totals, type BillingDocument, type Kind, type Status, type Workspace } from "@/lib/billing";
import { documentMatches } from "@/lib/billing";
import { useDocumentListMode } from "@/lib/workspace";
import { documentActionName, EmptyState, KindIcon, StatusBadge, viewNames, type View } from "./billing-ui";
import { TotalsPanel } from "./document-editor";
import { DocumentWorklist } from "./document-worklist";
import { Button } from "./ui/button";
import { DialogDescription, DialogTitle } from "./ui/dialog";

const documentCopy: Partial<Record<View, string>> = {
  activity: "Every quotation, invoice, purchase, and adjustment in one list.",
  quote: "Prepare estimates and turn accepted work into sales or invoices.",
  invoice: "Bill customers, track due dates, and record payments.",
  sale: "Record completed sales and issue an invoice when needed.",
  purchase: "Record supplier bills and keep track of what you owe.",
  returns: "Record returns of goods and adjustments to existing bills.",
};

export function Documents({ view, workspace, open, edit, create, markPaid, copyLink }: {
  view: View; workspace: Workspace; open: (doc: BillingDocument) => void; edit: (doc: BillingDocument) => void;
  create: (kind?: Kind, sourceId?: string) => void; markPaid: (doc: BillingDocument) => Promise<void>; copyLink: (doc: BillingDocument) => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [returnKind, setReturnKind] = useState<Kind | "">("");
  const [actionError, setActionError] = useState("");
  const { mode, setMode, error: listError } = useDocumentListMode();
  const today = dateKey();
  const kindsInView: Kind[] = view === "activity" ? Object.keys(kinds) as Kind[] : view === "returns" ? returnKind ? [returnKind] : returnKinds : [view as Kind];
  const defaultKind = view === "returns" ? returnKind || undefined : view === "activity" ? undefined : view as Kind;
  const rows = workspace.documents.filter(doc => kindsInView.includes(doc.kind))
    .filter(doc => !status || (status === "Converted" ? convertedDocuments(doc, workspace.documents).length > 0 : status === "Overdue" ? doc.status === "Unpaid" && doc.due && doc.due < today : doc.status === status))
    .filter(doc => documentMatches(doc, query))
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, undefined, { numeric: true }));

  async function markPaidInList(doc: BillingDocument) {
    setActionError("");
    try {
      await markPaid(doc);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not update " + doc.number + ".");
    }
  }

  return <div className="page-enter">
    <header className="page-heading"><div><div className="page-kicker"><i /> TRANSACTIONS</div><h1>{viewNames[view]}<span>.</span></h1><p>{documentCopy[view] ?? "Browse, edit, and reference your billing documents."}</p></div>
      <Button variant="default" onClick={() => create(defaultKind)}><Plus size={17} />{defaultKind ? "New " + kinds[defaultKind].name.toLowerCase() : view === "returns" ? "New return or note" : "Create transaction"}</Button>
    </header>
    {view === "returns" && <div className="filter-tabs" aria-label="Return type">
      <button type="button" aria-pressed={!returnKind} onClick={() => setReturnKind("")}>All returns & notes</button>
      {returnKinds.map(kind => <button key={kind} type="button" aria-pressed={returnKind === kind} onClick={() => setReturnKind(kind)}>{kinds[kind].plural}</button>)}
    </div>}
    <section className="panel">
      <header className="list-toolbar transaction-toolbar">
        <label className="list-search"><Search size={17} /><input aria-label="Filter transactions" placeholder="Find by number, party, or reference" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <select aria-label="Filter by status" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">All statuses</option>{["Draft", "Sent", "Accepted", "Unpaid", "Overdue", "Paid", "Completed", "Recorded", "Converted", "Void"].map(item => <option key={item}>{item}</option>)}
        </select>
        <div className="document-view-controls">
          <span className="result-count">{rows.length} {rows.length === 1 ? "document" : "documents"}</span>
          <div className="document-view-switch" role="group" aria-label="Document view">
            <Button variant="ghost" size="sm" type="button" aria-pressed={mode === "worklist"} onClick={() => setMode("worklist")}><List size={15} /> Worklist</Button>
            <Button variant="ghost" size="sm" type="button" aria-pressed={mode === "table"} onClick={() => setMode("table")}><Table2 size={15} /> Table</Button>
          </div>
        </div>
      </header>
      {actionError && <p className="worklist-error form-error" role="alert">{actionError}</p>}
      {listError && <p className="worklist-error form-error" role="alert">Could not save the selected view. Try again.</p>}
      {rows.length ? mode === "worklist" ? <DocumentWorklist rows={rows} documents={workspace.documents} today={today}
        actions={{ open, edit, createFrom: create, markPaid: markPaidInList, copyLink }} /> : <div className="table-scroll"><table className="data-table">
        <thead><tr><th>Document</th><th>Party</th><th>Date</th><th>Status</th><th className="align-right">Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{rows.map(doc => <tr key={doc.id}>
          <td><button type="button" className="doc-link" onClick={() => open(doc)}><KindIcon kind={doc.kind} /><span><b>{doc.number}</b><small>{kinds[doc.kind].name}{doc.reference ? " · " + doc.reference : ""}</small></span></button></td>
          <td>{doc.party.name}</td><td className="nowrap">{dateLabel(doc.date)}</td><td><StatusBadge status={convertedDocuments(doc, workspace.documents).length ? "Converted" : doc.status} overdue={doc.status === "Unpaid" && !!doc.due && doc.due < today} /></td>
          <td className="amount align-right">{money(totals(doc).total)}</td>
          <td><Button variant="ghost" size="icon" aria-label={"Open " + doc.number} onClick={() => open(doc)}><ChevronRight size={17} /></Button></td>
        </tr>)}</tbody></table></div> : <EmptyState title={query || status ? "No matching documents" : "No documents here yet"} text={query || status ? "Try a different search or status." : "Add a document to start building this register."} action={query || status ? <Button variant="outline" onClick={() => { setQuery(""); setStatus(""); }}>Clear filters</Button> : <Button variant="outline" onClick={() => create(defaultKind)}><Plus size={16} /> Create document</Button>} />}
    </section>
  </div>;
}

export function DocumentDetail({ doc, workspace, open, edit, create, changeStatus, copyLink }: {
  doc: BillingDocument; workspace: Workspace; open: (doc: BillingDocument) => void; edit: () => void;
  create: (kind: Kind) => void; changeStatus: (status: Status) => Promise<void>; copyLink: () => void;
}) {
  const related = relatedDocuments(doc, workspace.documents);
  const source = related.find(item => item.id === doc.sourceId);
  const actions = suggestedActions(doc, workspace.documents);
  const converted = convertedDocuments(doc, workspace.documents).length > 0;
  const [error, setError] = useState("");
  const [paying, setPaying] = useState(false);

  async function markPaid() {
    setPaying(true);
    setError("");
    try {
      await changeStatus("Paid");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the status.");
    } finally {
      setPaying(false);
    }
  }

  return <div className="detail-document">
    <header className="dialog-heading detail-heading">
      <KindIcon kind={doc.kind} /><div><DialogTitle>{doc.number}</DialogTitle><DialogDescription>{kinds[doc.kind].name} · {dateLabel(doc.date)}</DialogDescription></div>
      <StatusBadge status={converted ? "Converted" : doc.status} overdue={doc.status === "Unpaid" && !!doc.due && doc.due < dateKey()} />
    </header>
    <div className="detail-tools">
      <Button variant="outline" size="sm" onClick={edit}><Pencil size={15} /> Edit</Button>
      <Button variant="outline" size="sm" onClick={() => window.print()}><Printer size={15} /> Print / PDF</Button>
      <Button variant="outline" size="sm" onClick={copyLink}><Copy size={15} /> Copy reference link</Button>
      {doc.status === "Unpaid" && <Button size="sm" disabled={paying} onClick={() => void markPaid()}><Check size={16} /> {paying ? "Saving…" : "Mark paid"}</Button>}
    </div>
    <div className="detail-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      {actions.length > 0 && <div className="detail-next"><span>Quick actions</span><div>{actions.map((kind, index) => <Button key={kind} variant={index === 0 ? "accent" : "outline"} size="sm" onClick={() => create(kind)}>{documentActionName(kind, doc.kind)}<ArrowRight size={14} /></Button>)}</div></div>}
      <div className="print-heading"><strong>{doc.company.name}</strong><span>{doc.company.address}</span>{doc.company.gstin && <span>GSTIN {doc.company.gstin}</span>}<h1>{kinds[doc.kind].name} · {doc.number}</h1><span>{dateLabel(doc.date)}</span>{source && <span>Source document {source.number}</span>}</div>
      <div className="detail-meta">
        <div><span>{doc.party.role === "supplier" ? "SUPPLIER" : "CUSTOMER"}</span><b>{doc.party.name}</b><small>{doc.party.gstin ? "GSTIN " + doc.party.gstin : "Unregistered"}</small>{doc.party.address && <small>{doc.party.address}</small>}</div>
        <div><span>PLACE OF SUPPLY</span><b>{stateNames[doc.place]}</b><small>{doc.due ? "Due " + dateLabel(doc.due) : "Dated " + dateLabel(doc.date)}</small></div>
        <div><span>EXTERNAL REFERENCE</span><b>{doc.reference || "—"}</b><small>{doc.taxMode === "inclusive" ? "GST included in rates" : "GST added to rates"}</small></div>
      </div>
      <div className="table-scroll detail-lines"><table className="data-table"><thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Disc.</th><th>GST</th><th className="align-right">Total</th></tr></thead>
        <tbody>{doc.lines.map(line => <tr key={line.id}><td><b>{line.name}</b>{line.hsn && <small className="block">HSN / SAC {line.hsn}</small>}</td><td>{line.quantity} {line.unit}</td><td>{money(line.price)}</td><td>{line.discount}%</td><td>{line.gst}%</td><td className="align-right amount">{money(lineTotals(line, taxRegion(doc), doc.place, doc.taxMode).total)}</td></tr>)}</tbody></table>
      </div>
      <div className="detail-total-row"><div>{doc.notes && <><b>Notes</b><p>{doc.notes}</p></>}</div><TotalsPanel doc={doc} /></div>
      {related.length > 0 && <section className="related-docs"><h3><Link2 size={17} /> Linked documents</h3>
        {related.map(item => <button type="button" key={item.id} onClick={() => open(item)}><FileText size={16} /><b>{item.number}</b><span>{item.id === doc.sourceId ? "Source " : ""}{kinds[item.kind].name}</span><ChevronRight size={16} /></button>)}
      </section>}
    </div>
  </div>;
}

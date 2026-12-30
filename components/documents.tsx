"use client";

import { useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, Copy, Ellipsis, FileText, Link2, Pencil, Plus, Printer, Search } from "lucide-react";
import { allKinds, cashReceipt, classificationLabel, convertedDocuments, dateKey, dateLabel, importedBillNumber, isOverdue, kinds, lineTotals, money, paymentModes, registerStatusOptions, relatedDocuments, returnKinds, stateNames, suggestedActions, taxRegion, totals, type BillingDocument, type Company, type Kind, type Status, type Workspace } from "@/lib/billing";
import { registerPageSize, useDocumentPage, useLookupQuery } from "@/lib/billing-queries";
import type { BillDuplicate } from "@/lib/workspace";
import { documentActionName, DocumentStatus, EmptyState, KindIcon, kindIcons, viewNames, type View } from "./billing-ui";
import { TotalsPanel } from "./document-editor";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Pagination } from "./billing-lookup";
import { BillUploadActions, PostedBillActions } from "./bill-upload";
import { BillPrintDialog } from "./bill-print";

const documentCopy: Partial<Record<View, string>> = {
  activity: "Every quotation, invoice, purchase, and adjustment in one list.",
  quote: "Prepare estimates and turn accepted work into sales or invoices.",
  invoice: "Bill customers, track due dates, and record payments.",
  sale: "Record completed sales and issue an invoice when needed.",
  purchase: "Record supplier bills and keep track of what you owe.",
  returns: "Record returns of goods and adjustments to existing bills.",
};

function DocumentRowMenu({ doc, documents, pending, open, edit, create, markPaid, copyLink, print }: {
  doc: BillingDocument; documents: BillingDocument[]; pending: boolean;
  open: (doc: BillDuplicate) => void; edit: () => void; create: (kind: Kind) => void;
  markPaid: () => void; copyLink: () => void; print: (trigger: HTMLButtonElement, receipt?: boolean) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const selection = useRef<((button: HTMLButtonElement) => void) | null>(null);
  const actions = suggestedActions(doc, documents);
  const linked = relatedDocuments(doc, documents);

  function selectAfterClose(run: (button: HTMLButtonElement) => void) {
    selection.current = run;
  }

  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button ref={trigger} type="button" variant="ghost" size="icon" className="register-menu-trigger" aria-label={"Actions for " + doc.number}>
        <Ellipsis size={18} />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" onCloseAutoFocus={event => {
      const run = selection.current;
      const button = trigger.current;
      selection.current = null;
      if (!run || !button) return;
      event.preventDefault();
      // Payment and print dialogs use the trigger as their focus return target.
      button.focus();
      run(button);
    }}>
      {doc.status === "Unpaid" && <DropdownMenuItem disabled={pending} onSelect={() => selectAfterClose(markPaid)}><Check size={15} /> Mark paid</DropdownMenuItem>}
      <DropdownMenuItem disabled={pending} onSelect={() => selectAfterClose(edit)}><Pencil size={15} /> Edit</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => selectAfterClose(print)}><Printer size={15} /> Print / PDF</DropdownMenuItem>
      {cashReceipt(doc) && <DropdownMenuItem onSelect={() => selectAfterClose(button => print(button, true))}><Printer size={15} /> Cash receipt</DropdownMenuItem>}
      <DropdownMenuItem onSelect={copyLink}><Copy size={15} /> Copy reference link</DropdownMenuItem>
      {actions.length > 0 && <>
        <DropdownMenuSeparator />
        {actions.map(kind => {
          const Icon = kindIcons[kind];
          return <DropdownMenuItem key={kind} disabled={pending} onSelect={() => selectAfterClose(() => create(kind))}><Icon size={15} /> {documentActionName(kind, doc.kind)}</DropdownMenuItem>;
        })}
      </>}
      {linked.length > 0 && <>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="ui-dropdown-label">Linked documents</DropdownMenuLabel>
        {linked.map(item => <DropdownMenuItem key={item.id} onSelect={() => selectAfterClose(() => open(item))}>
          <Link2 size={15} /> {item.number}<small>{kinds[item.kind].name}</small>
        </DropdownMenuItem>)}
      </>}
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function Documents({ view, open, edit, create, changeStatus, copyLink, savingStatuses, company, active }: {
  view: View; edit: (doc: BillingDocument) => void;
  create: (kind?: Kind, sourceId?: string) => void; changeStatus: (doc: BillingDocument, status: Status) => Promise<boolean>; copyLink: (doc: BillingDocument) => void;
  savingStatuses: ReadonlySet<string>; company: Company; active: boolean; open: (doc: BillDuplicate) => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const [returnKind, setReturnKind] = useState<Kind | "">("");
  const [actionError, setActionError] = useState("");
  const [imports, setImports] = useState<BillingDocument[]>([]);
  const [print, setPrint] = useState<{ doc: BillingDocument; receipt?: boolean; trigger?: HTMLButtonElement } | null>(null);
  const statusRequests = useRef(new Set<string>());
  const statusFilter = useRef<HTMLSelectElement>(null);
  const [refreshingStatuses, setRefreshingStatuses] = useState<ReadonlySet<string>>(() => new Set());
  const pendingStatuses = new Set([...refreshingStatuses, ...savingStatuses]);
  const today = dateKey();
  const kindsInView = view === "activity" ? allKinds : view === "returns" ? returnKind ? [returnKind] : returnKinds : [view as Kind];
  const showKind = kindsInView.length > 1;
  const defaultKind = view === "returns" ? returnKind || undefined : view === "activity" ? undefined : view as Kind;
  const term = useLookupQuery(query);
  const records = useDocumentPage({ kinds: kindsInView, query: term, status, page });
  const rows = records.data?.rows ?? [];
  const documents = [...rows, ...(records.data?.related ?? []).filter(item => !rows.some(row => row.id === item.id))];
  const busy = records.isPending || records.isPlaceholderData;

  async function updateStatus(doc: BillingDocument, status: Status) {
    if (statusRequests.current.has(doc.id) || savingStatuses.has(doc.id)) return;
    const focusedControl = document.activeElement;
    statusRequests.current.add(doc.id);
    setRefreshingStatuses(new Set(statusRequests.current));
    setActionError("");
    try {
      if (!await changeStatus(doc, status)) return;
      await records.refetch({ cancelRefetch: false });
      window.requestAnimationFrame(() => {
        const filter = statusFilter.current;
        if (focusedControl && !focusedControl.isConnected && document.activeElement === document.body && !filter?.closest("[hidden]")) filter?.focus();
      });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not update " + doc.number + ".");
    } finally {
      statusRequests.current.delete(doc.id);
      setRefreshingStatuses(new Set(statusRequests.current));
    }
  }

  return <div className="page-enter">
    <header className="page-heading"><div><div className="page-kicker"><i /> TRANSACTIONS</div><h1>{viewNames[view]}<span>.</span></h1><p>{documentCopy[view] ?? "Browse, edit, and reference your billing documents."}</p></div>
      <div className="bill-register-actions">
        {active && defaultKind && <BillUploadActions key={defaultKind} kind={defaultKind} company={company} onView={open} onPosted={setImports} />}
        <Button variant="default" onClick={() => create(defaultKind)}><Plus size={17} />{defaultKind ? "New " + kinds[defaultKind].name.toLowerCase() : view === "returns" ? "New return or note" : "Create transaction"}</Button>
      </div>
    </header>
    {view === "returns" && <div className="filter-tabs" aria-label="Return type">
      <button type="button" aria-pressed={!returnKind} onClick={() => { setReturnKind(""); setPage(0); }}>All returns & notes</button>
      {returnKinds.map(kind => <button key={kind} type="button" aria-pressed={returnKind === kind} onClick={() => { setReturnKind(kind); setPage(0); }}>{kinds[kind].plural}</button>)}
    </div>}
    {imports.filter(doc => !defaultKind || doc.kind === defaultKind).map(doc =>
      <PostedBillActions key={doc.id} doc={doc} view={() => open(doc)} print={() => setPrint({ doc })}
        reveal={rows.some(row => row.id === doc.id) ? undefined : () => { setQuery(doc.number); setStatus(""); setPage(0); }} />)}
    {active && print && <BillPrintDialog {...print} close={() => setPrint(null)} />}
    <section className="panel" aria-busy={busy}>
      <header className="list-toolbar transaction-toolbar">
        <label className="list-search"><Search size={17} /><input type="search" aria-label="Filter transactions" placeholder="Number, party, reference, or item" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} /></label>
        <select ref={statusFilter} aria-label="Filter by status" value={status} onChange={event => { setStatus(event.target.value); setPage(0); }}>
          <option value="">All statuses</option>{registerStatusOptions(kindsInView).map(item => <option key={item}>{item}</option>)}
        </select>
        <span className="result-count">{records.data?.total ?? 0} documents</span>
      </header>
      {actionError && <p className="register-error form-error" role="alert">{actionError}</p>}
      {records.isError ? <p className="empty-line form-error" role="alert">{records.error.message}</p> : records.isPending ? <p className="empty-line">Loading transactions…</p> :
        rows.length ? <div className="table-scroll" role="region" aria-label={viewNames[view] + " table"} tabIndex={0}><table className="data-table register-table">
          <thead><tr><th scope="col">Document</th><th scope="col">Party</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col" className="align-right">Amount</th><th scope="col">Actions</th></tr></thead>
          <tbody>{rows.map(doc => {
            const pending = pendingStatuses.has(doc.id);
            const converted = convertedDocuments(doc, documents).length > 0;
            const overdue = isOverdue(doc, today);
            const subtitle = [showKind ? kinds[doc.kind].name : "", doc.reference, converted ? "Converted" : ""].filter(Boolean).join(" · ");
            return <tr key={doc.id}>
              <td><button type="button" className="doc-link" onClick={() => open(doc)}>
                <span><b><span className="sr-only">Open </span>{doc.number}</b>{subtitle && <small>{subtitle}</small>}</span>
              </button></td>
              <td>{doc.party.name}</td>
              <td className="nowrap"><time dateTime={doc.date}>{dateLabel(doc.date)}</time>
                {doc.due && <small className="register-due" data-overdue={overdue || undefined}>{doc.kind === "quote" ? "Valid until " : overdue ? "Overdue · " : "Due "}<time dateTime={doc.due}>{dateLabel(doc.due)}</time></small>}</td>
              <td><DocumentStatus compact doc={doc} documents={documents} today={today} pending={pending} change={status => void updateStatus(doc, status)} /></td>
              <td className="amount align-right">{money(totals(doc).total)}</td>
              <td>{active && <DocumentRowMenu doc={doc} documents={documents} pending={pending} open={open} edit={() => edit(doc)}
                create={kind => create(kind, doc.id)} markPaid={() => void updateStatus(doc, "Paid")} copyLink={() => copyLink(doc)}
                print={(trigger, receipt) => setPrint({ doc, receipt, trigger })} />}</td>
            </tr>;
          })}</tbody></table></div> : <EmptyState title={query || status || page ? "No matching documents" : "No documents here yet"} text={query || status || page ? "Try a different search or page." : "Add a document to start building this register."} action={query || status || page ? <Button variant="outline" onClick={() => { setQuery(""); setStatus(""); setPage(0); }}>Clear filters</Button> : <Button variant="outline" onClick={() => create(defaultKind)}><Plus size={16} /> Create document</Button>} />}
      <Pagination page={page} total={records.data?.total ?? 0} size={registerPageSize} setPage={setPage} busy={busy} />
    </section>
  </div>;
}

export function DocumentDetail({ doc, workspace, open, edit, create, changeStatus, savingStatus, copyLink }: {
  doc: BillingDocument; workspace: Workspace; open: (doc: BillingDocument) => void; edit: () => void;
  create: (kind: Kind) => void; changeStatus: (status: Status) => Promise<boolean>; savingStatus: boolean; copyLink: () => void;
}) {
  const related = relatedDocuments(doc, workspace.documents);
  const source = related.find(item => item.id === doc.sourceId);
  const billAddress = doc.billingAddress ?? doc.party.address;
  const shipAddress = doc.shippingAddress ?? doc.party.shippingAddress;
  const actions = suggestedActions(doc, workspace.documents);
  const converted = convertedDocuments(doc, workspace.documents).length > 0;
  const overdue = isOverdue(doc);
  const [error, setError] = useState("");
  const [showReceipt, setShowReceipt] = useState(false);
  const receipt = cashReceipt(doc);
  async function updateStatus(status: Status) {
    setError("");
    try {
      await changeStatus(status);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the status.");
    }
  }

  return <div className="detail-document">
    <header className="dialog-heading detail-heading">
      <KindIcon kind={doc.kind} /><div><h2>{doc.number}</h2><p>{kinds[doc.kind].name} · {dateLabel(doc.date)}{converted && " · Converted"}</p></div>
      <DocumentStatus doc={doc} documents={workspace.documents} pending={savingStatus} change={status => void updateStatus(status)} />
    </header>
    <div className="detail-tools">
      <Button variant="outline" size="sm" disabled={savingStatus} onClick={edit}><Pencil size={15} /> Edit</Button>
      <Button variant="outline" size="sm" onClick={() => window.print()}><Printer size={15} /> Print / PDF</Button>
      {receipt && <Button variant="outline" size="sm" onClick={() => setShowReceipt(true)}><Printer size={15} /> Cash receipt</Button>}
      <Button variant="outline" size="sm" onClick={copyLink}><Copy size={15} /> Copy reference link</Button>
      {doc.status === "Unpaid" && <Button size="sm" disabled={savingStatus} onClick={() => void updateStatus("Paid")}><Check size={16} /> {savingStatus ? "Saving…" : "Mark paid"}</Button>}
    </div>
    {showReceipt && receipt && <BillPrintDialog doc={doc} receipt close={() => setShowReceipt(false)} />}
    <div className="detail-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      {doc.status === "Paid" && <p className="detail-payment-date">
        {doc.paidOn ? "Paid on " + dateLabel(doc.paidOn) : "Payment date unavailable. Use Edit to add it to the ledger."}
        {doc.paymentMode && " · " + paymentModes[doc.paymentMode]}
        {doc.paymentReference && " · Reference " + doc.paymentReference}
      </p>}
      {actions.length > 0 && <div className="detail-next"><span>Quick actions</span><div>{actions.map((kind, index) => <Button key={kind} variant={index === 0 ? "accent" : "outline"} size="sm" disabled={savingStatus} onClick={() => create(kind)}>{documentActionName(kind, doc.kind)}<ArrowRight size={14} /></Button>)}</div></div>}
      <div className="print-heading"><strong>{doc.company.name}</strong><span className="printed-address">{doc.company.address}</span>{doc.company.gstin && <span>GSTIN {doc.company.gstin}</span>}<h1>{kinds[doc.kind].name} · {doc.number}</h1><span>{dateLabel(doc.date)}</span>{source && <span>Source document {source.number}</span>}</div>
      <div className="detail-meta">
        <div><span>{doc.party.role === "supplier" ? "SUPPLIER BILLING ADDRESS" : "BILL TO"}</span><b>{doc.party.name}</b>
          <small className="printed-address">{billAddress || "Billing address pending"}</small><small>{doc.party.gstin ? "GSTIN " + doc.party.gstin : "Unregistered"}</small></div>
        {shipAddress && <div><span>SHIP TO</span><small className="printed-address">{shipAddress}</small></div>}
        <div><span>PLACE OF SUPPLY</span><b>{stateNames[doc.place]}</b><small>{doc.due ? (doc.kind === "quote" ? "Valid until " : overdue ? "Overdue · " : "Due ") + dateLabel(doc.due) : "Dated " + dateLabel(doc.date)}</small></div>
        <div><span>{doc.billImport ? "PRINTED BILL REFERENCE" : "EXTERNAL REFERENCE"}</span><b>{doc.reference || "—"}</b>
          {doc.billImport && <small>Imported number {importedBillNumber(doc.reference)}</small>}
          {doc.billImport?.order && <small>PO / order {doc.billImport.order}</small>}
          <small>{doc.taxMode === "inclusive" ? "GST included in rates" : "GST added to rates"}</small></div>
      </div>
      <div className="table-scroll detail-lines"><table className="data-table"><thead><tr><th>Item</th><th>Qty</th><th>Unit rate</th><th>Disc.</th><th>GST</th><th className="align-right">Total</th></tr></thead>
        <tbody>{doc.lines.map(line => <tr key={line.id}><td><b>{line.name}</b>
          {line.description && <small className="block line-description">{line.description}</small>}
          <small className="block">{[line.sku, classificationLabel(line)].filter(Boolean).join(" · ")}</small>
          {line.hsn && <small className="block">HSN / SAC {line.hsn}</small>}</td><td>{line.quantity} {line.unit}{line.unitFactor !== undefined && line.unitFactor !== 1 && <small className="block">1 {line.unit} = {line.unitFactor} {line.baseUnit}</small>}</td>
          <td>{money(line.price)}</td><td>{line.discount}%</td><td>{line.gst}%</td><td className="align-right amount">{money(lineTotals(line, taxRegion(doc), doc.place, doc.taxMode).total)}</td></tr>)}</tbody></table>
      </div>
      <div className="detail-total-row"><div>{doc.notes && <><b>Notes</b><p>{doc.notes}</p></>}</div><TotalsPanel doc={doc} /></div>
      {related.length > 0 && <section className="related-docs"><h3><Link2 size={17} /> Linked documents</h3>
        {related.map(item => <button type="button" key={item.id} onClick={() => open(item)}><FileText size={16} /><b>{item.number}</b><span>{item.id === doc.sourceId ? "Source " : ""}{kinds[item.kind].name}</span><ChevronRight size={16} /></button>)}
      </section>}
    </div>
  </div>;
}

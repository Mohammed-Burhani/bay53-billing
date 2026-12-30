"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, ChevronDown, CircleHelp, Link2, MapPin, Plus, Save, TriangleAlert } from "lucide-react";
import {
  chargeLines, dateKey, documentStatusOptions, initialStatus, isInward, kinds, lineFromProduct, lineTotals, lineUnitOptions, money, partyRole,
  recentPartyItems, remainingQuantity, shiftedDate, stateNames, taxRegion, totals, withBillingUnit,
  type BillingDocument, type Kind, type Party, type Product, type Workspace,
} from "@/lib/billing";
import { useDirectoryRecord, useDocumentContext, useDocumentPage, useLoadDocument, useLookupQuery, useProductsById, useSupplierDuplicate } from "@/lib/billing-queries";
import { StockShortageError, useEditorDrafts, useRemoveDraft, useSaveMaster, useStoreDraft, type BillDuplicate, type DocumentSave, type StockShortage } from "@/lib/workspace";
import { BillingConnectionError } from "@/lib/supabase/request";
import { KindIcon } from "./billing-ui";
import { PartyLookup, SourceLookup } from "./billing-lookup";
import { StateField } from "./billing-fields";
import { MasterEditor, type MasterRequest } from "./directory";
import { EditorLines } from "./editor-lines";
import { InvoicePaymentFields } from "./invoice-payment";
import { Button } from "./ui/button";
import { BillUploadActions } from "./bill-upload";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

export type EditorRequest = { kind: Kind; id?: string; sourceId?: string; draftKey?: string };

const isQuantityReturn = (kind: Kind) => kind === "salesReturn" || kind === "purchaseReturn";

function makeDraft(workspace: Workspace, request: EditorRequest): BillingDocument {
  const existing = workspace.documents.find(doc => doc.id === request.id);
  if (existing) return existing;
  const source = workspace.documents.find(doc => doc.id === request.sourceId);
  const { kind } = request;
  const party = source?.party ?? { id: "", role: partyRole(kind), name: "", gstin: "", state: "", email: "", phone: "", address: "" };
  const company = source?.company ?? workspace.company;
  const date = dateKey();
  const sourceLines = source?.lines.map(line => ({
    ...line, id: crypto.randomUUID(), sourceLineId: line.id,
    quantity: isQuantityReturn(kind) ? remainingQuantity(source, line, workspace.documents) : line.quantity,
  })).filter(line => line.quantity > 0);
  return {
    id: "", number: "", kind, company, party, date,
    due: ["invoice", "quote", "purchase"].includes(kind) ? shiftedDate(date, 14) : "",
    status: initialStatus(kind), place: source?.place ?? company.state, taxMode: source?.taxMode ?? "exclusive",
    lines: sourceLines ?? [], reference: source && (kind === "invoice" || kind === "sale") ? source.reference : "",
    sourceId: source?.id, sourceNumber: source?.number, notes: "",
    billingAddress: source?.billingAddress ?? source?.party.address,
    shippingAddress: source?.shippingAddress ?? source?.party.shippingAddress,
    billImport: source && ["quote", "sale"].includes(source.kind) && ["sale", "invoice"].includes(kind) ? source.billImport : undefined,
  };
}

export function TotalsPanel({ doc }: { doc: BillingDocument }) {
  const result = totals(doc);
  const interstate = taxRegion(doc) !== doc.place;
  const useUtgst = ["04", "26", "31", "35", "38"].includes(doc.place);
  return <div className="totals-panel"><div><span>Taxable amount</span><b>{money(result.taxable)}</b></div>
    {chargeLines(doc).map(line => <div key={line.id}><span>{line.name} (included)</span>
      <b>{money(lineTotals(line, taxRegion(doc), doc.place, doc.taxMode).total)}</b></div>)}
    {interstate ? <div><span>IGST</span><b>{money(result.igst)}</b></div> : <>
      <div><span>CGST</span><b>{money(result.cgst)}</b></div>
      <div><span>{useUtgst ? "UTGST" : "SGST"}</span><b>{money(useUtgst ? result.utgst : result.sgst)}</b></div>
    </>}
    {!!doc.billImport?.roundOff && <div><span>Round-off</span><b>{money(doc.billImport.roundOff)}</b></div>}
    <div className="grand-total"><span>Grand total</span><strong>{money(result.total)}</strong></div>
  </div>;
}

type EditorProps = {
  workspace: Workspace; request: EditorRequest; active: boolean; onSave: (request: DocumentSave) => Promise<void>;
  onCancel: () => void; onOpen: (doc: BillDuplicate) => void;
};
type QuickRequest = MasterRequest & { lineId?: string };

export function DocumentEditor(props: EditorProps) {
  const id = props.request.id ?? props.request.sourceId;
  const context = useDocumentContext(id);
  if (id && !context.data) {
    return <header className="dialog-heading"><div><h2>{context.isPending ? "Loading document" : "Document unavailable"}</h2>
      <p>{context.error?.message ?? (context.isPending ? "Opening the linked record." : "Check the document reference and workspace.")}</p></div></header>;
  }
  const documents = context.data ? [context.data.doc, ...context.data.related] : [];
  return <DocumentEditorForm {...props} workspace={{ ...props.workspace, documents }} />;
}

function DocumentEditorForm({ workspace, request, active, onSave, onCancel, onOpen }: EditorProps) {
  const drafts = useEditorDrafts();
  const { mutateAsync: storeDraft } = useStoreDraft();
  const { mutateAsync: removeDraft } = useRemoveDraft();
  const { mutateAsync: saveMaster, isPending: savingMaster } = useSaveMaster();
  const [initial] = useState(() => {
    const key = request.draftKey ?? (request.id ? "edit:" + request.id : crypto.randomUUID());
    const saved = drafts.find(item => item.key === key);
    return { key, doc: saved?.doc ?? makeDraft(workspace, request), saved: !!saved };
  });
  const [doc, setDoc] = useState(initial.doc);
  const [draftState, setDraftState] = useState<"empty" | "saving" | "saved" | "unavailable">(initial.saved ? "saved" : "empty");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [unconfirmedSave, setUnconfirmedSave] = useState<DocumentSave | null>(null);
  const [stockReview, setStockReview] = useState<{ request: DocumentSave; shortages: StockShortage[] } | null>(null);
  const [picker, setPicker] = useState<"party" | "source" | null>(null);
  const [catalog, setCatalog] = useState(false);
  const [quickRequest, setQuickRequest] = useState<QuickRequest | null>(null);
  const quickReturn = useRef<HTMLElement | null>(null);
  const quickReturnField = useRef<"item" | "party">("item");
  const form = useRef<HTMLFormElement>(null);
  const duplicateWarningId = useId();
  const [readingSource, setReadingSource] = useState(false);
  const scheduled = useRef<{ timer: number; draft: { key: string; doc: BillingDocument } } | null>(null);
  const generation = useRef(0);
  const sourceContext = useDocumentContext(doc.sourceId);
  const loadSource = useLoadDocument();
  const source = sourceContext.data?.doc ?? workspace.documents.find(item => item.id === doc.sourceId);
  const related = sourceContext.data?.related ?? workspace.documents;
  const linkedReturn = !!source && isQuantityReturn(doc.kind);
  const statuses = documentStatusOptions(doc, workspace.documents);
  const taxLabel = taxRegion(doc) === doc.place ? (["04", "26", "31", "35", "38"].includes(doc.place) ? "CGST + UTGST" : "CGST + SGST") : "IGST";
  const hasDue = ["invoice", "quote", "purchase"].includes(doc.kind);
  const reference = useLookupQuery(doc.reference);
  const duplicate = useSupplierDuplicate(doc.party.id, doc.date, reference, doc.id, doc.kind === "purchase" && doc.status !== "Void").data;
  const showHistory = !!doc.party.id && !doc.sourceId && ["quote", "sale", "invoice", "purchase"].includes(doc.kind);
  const history = useDocumentPage({ kinds: doc.kind === "purchase" ? ["purchase"] : ["invoice", "sale"], size: 12,
    partyId: doc.party.id, before: doc.date, history: true, enabled: showHistory });
  const priorDocuments = showHistory && !history.isPlaceholderData ? history.data?.rows ?? [] : [];
  const knownIds = [...new Set(priorDocuments.flatMap(item => item.lines.map(line => line.productId)).filter(Boolean))].slice(0, 60);
  const priorProducts = useProductsById(knownIds).data ?? [];
  const suggestions = showHistory ? recentPartyItems(doc, { ...workspace, documents: priorDocuments, products: priorProducts }) : [];
  const billAddress = doc.billingAddress ?? doc.party.address;
  const shipAddress = doc.shippingAddress ?? doc.party.shippingAddress ?? "";
  const showShippingAddress = !isInward(doc.kind);
  const savedParty = useDirectoryRecord(isInward(doc.kind) ? "suppliers" : "customers", billAddress ? undefined : doc.party.id).data;
  const savedBillAddress = savedParty && "address" in savedParty ? savedParty.address : "";
  const current = workspace.documents.find(item => item.id === doc.id);
  const invoicePaymentRequired = current?.status !== "Paid" || !!(current.paymentMode || doc.paymentMode || doc.paymentReference?.trim());
  const changedElsewhere = !unconfirmedSave && !!doc.id && (!current || current.revision !== doc.revision);
  const businessStateChanged = !doc.id && !doc.sourceId && doc.company.state !== workspace.company.state;
  const canQuickAdd = ["quote", "sale", "invoice", "purchase"].includes(doc.kind);

  useEffect(() => () => {
    const task = scheduled.current;
    if (task) {
      window.clearTimeout(task.timer);
      scheduled.current = null;
      void storeDraft(task.draft).catch(() => {});
    }
  }, [storeDraft]);

  function cancelScheduledDraft() {
    if (scheduled.current) window.clearTimeout(scheduled.current.timer);
    scheduled.current = null;
    generation.current += 1;
  }

  function scheduleDraft(next: BillingDocument) {
    cancelScheduledDraft();
    const version = generation.current;
    const draft = { key: initial.key, doc: next };
    setDraftState("saving");
    const timer = window.setTimeout(() => {
      scheduled.current = null;
      void storeDraft(draft).then(
        () => { if (version === generation.current) setDraftState("saved"); },
        () => { if (version === generation.current) setDraftState("unavailable"); },
      );
    }, 300);
    scheduled.current = { timer, draft };
  }

  function changeDoc(next: BillingDocument) {
    setDoc(next);
    scheduleDraft(next);
  }

  function field<K extends keyof BillingDocument>(key: K, value: BillingDocument[K]) {
    changeDoc({ ...doc, [key]: value });
  }

  function pickParty(party: Party) {
    if (party.id !== doc.party.id || (!doc.id && !doc.sourceId && (party.state !== doc.party.state || party.gstin !== doc.party.gstin))) {
      changeDoc({ ...doc, party, place: isInward(doc.kind) ? doc.company.state : party.state,
      billingAddress: party.address, shippingAddress: party.shippingAddress ?? "" });
    }
    setPicker(null);
  }

  function openQuick(request: QuickRequest) {
    quickReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    quickReturnField.current = request.view === "products" ? "item" : "party";
    setQuickRequest(request);
  }

  function addParty(name?: string) {
    openQuick({ view: isInward(doc.kind) ? "suppliers" : "customers", quick: { name } });
  }

  function createItem(name?: string) {
    openQuick({ view: "products", quick: { name, openingStock: doc.kind === "purchase" ? "0" : undefined } });
  }

  async function saveQuickItem(item: Party | Product, openingStock?: number) {
    await saveMaster({ item, openingStock });
    if ("role" in item) pickParty(item);
    else if (quickRequest?.lineId) {
      const lineId = quickRequest.lineId;
      field("lines", doc.lines.map(line => {
        if (line.id !== lineId) return line;
        const next = { ...line, description: line.description ?? item.description, alternateUnits: item.alternateUnits ?? [] };
        const selected = lineUnitOptions(next).find(unit => unit.unit === line.unit);
        return selected?.factor === (line.unitFactor ?? 1) ? next : withBillingUnit(next, selected?.unit ?? item.unit);
      }));
    } else {
      addProduct(item);
      setCatalog(false);
    }
    setQuickRequest(null);
  }

  async function pickSource(selected: BillingDocument) {
    if (readingSource) return;
    setReadingSource(true);
    setError("");
    try {
      const context = await loadSource(selected.id);
      if (!context) throw new Error("This source document is unavailable.");
      changeDoc(makeDraft({ ...workspace, documents: [context.doc, ...context.related] }, { kind: doc.kind, sourceId: selected.id }));
      setPicker(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the source document.");
    } finally {
      setReadingSource(false);
    }
  }

  function addProduct(product: Product, price?: number) {
    const line = lineFromProduct(product);
    if (price !== undefined) {
      line.price = price;
      line.basePrice = price;
    }
    const replaceBlank = doc.lines.length === 1 && !doc.lines[0].name.trim();
    field("lines", replaceBlank ? [line] : [...doc.lines, line]);
  }

  async function discard() {
    if (submittingRef.current || unconfirmedSave) return;
    cancelScheduledDraft();
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await removeDraft(initial.key);
      onCancel();
    } catch {
      setError("Could not discard this draft. Try again.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (submittingRef.current || readingSource || quickRequest || stockReview || (!unconfirmedSave && (duplicate || changedElsewhere || businessStateChanged))) return;
    if (!doc.party.id) return setError("Select a " + partyRole(doc.kind) + " before saving.");
    if (doc.due && doc.due < doc.date) return setError("The due date must be on or after the document date.");
    if (source && source.date > doc.date) return setError("The document date must be on or after the linked document date.");
    if (!doc.lines.length || doc.lines.some(line => !line.name.trim() || !(line.quantity > 0))) return setError("Add at least one named item with a quantity greater than zero.");
    if (doc.lines.some(line => line.gstUnconfirmed || line.rateUnconfirmed)) return setError("Enter the unit price and GST rate for each custom item.");
    if (isQuantityReturn(doc.kind) && !doc.id && !doc.sourceId && doc.status !== "Draft" && doc.status !== "Void") {
      return setError("Start this return from the original invoice, sale, or purchase.");
    }
    if (doc.kind === "purchase" && !doc.id && doc.status !== "Draft" && doc.status !== "Void" && !doc.reference.trim()) {
      return setError("Enter the supplier bill number in External reference.");
    }
    const payload = { ...doc, reference: doc.reference.trim(), notes: doc.notes.trim(),
      lines: doc.lines.map(line => ({ ...line, name: line.name.trim(), hsn: line.hsn.trim(),
        description: doc.kind === "invoice" ? line.description?.trim() : line.description })) };
    await persist(unconfirmedSave ?? { doc: payload, draftKey: initial.key });
  }

  async function persist(request: DocumentSave) {
    if (submittingRef.current) return;
    cancelScheduledDraft();
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    setStockReview(null);
    try {
      await onSave(request);
    } catch (error) {
      if (error instanceof BillingConnectionError) {
        setError(error.message);
        setUnconfirmedSave(request);
      } else {
        setUnconfirmedSave(null);
        scheduleDraft(doc);
        if (error instanceof StockShortageError) setStockReview({ request, shortages: error.shortages });
        else setError(error instanceof Error ? error.message : "Could not save the document.");
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  function reviewQuantities() {
    setStockReview(null);
    setError("Your changes are still in the editor. Adjust quantities or record incoming stock before posting.");
  }

  return (
    <>
      <header className="dialog-heading editor-heading"><KindIcon kind={doc.kind} /><div>
        <h2>{request.id ? "Edit " : "New "}{kinds[doc.kind].name.toLowerCase()}</h2>
        <p>{doc.number || "Number assigned when you click Save"}{source ? " · Linked to " + source.number : " · GST calculated as you type"}</p>
      </div>{active && !request.id && <BillUploadActions key={doc.kind} kind={doc.kind} company={workspace.company}
        source={source} onView={onOpen} />}</header>
      <form ref={form} className="editor-form" onSubmit={submit}>
        <fieldset className="editor-body" disabled={submitting || readingSource || !!unconfirmedSave}>
          <div className="editor-main">
            {changedElsewhere && <div className="editor-warning" role="alert"><TriangleAlert size={17} /><span>This document changed after you started the draft. Discard this draft before editing the current version.</span></div>}
            {!unconfirmedSave && businessStateChanged && <div className="editor-warning" role="status">
              <span>The business state changed while this draft was open. Refresh the business details to check the new totals.</span>
              <Button type="button" size="sm" variant="outline" onClick={() => changeDoc({ ...doc, company: workspace.company,
                place: doc.place === doc.company.state && (isInward(doc.kind) || !doc.party.id) ? workspace.company.state : doc.place })}>Use current business details</Button>
            </div>}
            {source && <div className="source-banner"><Link2 size={17} /><span>Linked to <b>{source.number}</b> · {source.party.name}</span></div>}
            {!doc.sourceId && !request.id && doc.kind !== "quote" && <div className="editor-lookup-slot"><Button type="button" size="sm" variant="outline" aria-expanded={picker === "source"}
              onClick={() => setPicker(picker === "source" ? null : "source")}><Link2 size={16} /> Start from an existing document</Button>
              {picker === "source" && <SourceLookup target={doc.kind} select={item => void pickSource(item)} close={() => setPicker(null)} />}</div>}
            <section className="editor-section"><h3>Document details</h3>
              <div className="editor-fields">
                <div className="field"><span>{isInward(doc.kind) ? "Supplier" : "Customer"}</span><div className="party-field-actions">
                  <Button type="button" variant="outline" className="party-select" data-quick-return="party"
                    disabled={!!doc.sourceId} aria-expanded={picker === "party"} onClick={() => setPicker(picker === "party" ? null : "party")}><span>{doc.party.name || "Find a " + partyRole(doc.kind)}</span><ChevronDown size={15} /></Button>
                  {canQuickAdd && !doc.sourceId && <Button type="button" variant="ghost" size="sm" onClick={() => addParty()}><Plus size={16} /> Add {partyRole(doc.kind)}</Button>}
                </div></div>
                <label className="field">Place of supply{linkedReturn ? <input readOnly value={stateNames[doc.place]} /> : <StateField value={doc.place} onChange={value => field("place", value)} />}</label>
                <label className="field">Date<input type="date" required value={doc.date} onChange={event => field("date", event.target.value)} /></label>
                {hasDue && <label className="field">Due / valid until<input type="date" min={doc.date} value={doc.due} onChange={event => field("due", event.target.value)} /></label>}
                <label className="field">Status<select value={doc.status} onChange={event => {
                  const status = event.target.value as BillingDocument["status"];
                  if (doc.kind === "invoice" && status === "Paid" && current?.status !== "Paid") {
                    changeDoc({ ...doc, status, paidOn: doc.paidOn ?? dateKey() });
                  } else field("status", status);
                }}>{statuses.map(({ status, disabled }) => <option key={status} disabled={disabled}>{status}</option>)}</select>
                  {statuses.some(option => option.disabled) && <small>Some statuses are unavailable while linked documents are active.</small>}</label>
                {doc.status === "Paid" && doc.kind === "purchase" && <label className="field">Payment date
                  <input type="date" value={doc.paidOn ?? ""} min={doc.date} max={dateKey()} onChange={event => field("paidOn", event.target.value || undefined)} />
                  <small>{current?.status === "Paid" ? "Enter the date the bill was paid for the ledger." : "Leave blank to use today’s date."}</small>
                </label>}
                <label className="field">{doc.billImport ? "Printed bill reference" : "External reference"}<input placeholder="PO number, supplier bill…" value={doc.reference} maxLength={60} readOnly={!!doc.billImport} aria-invalid={!!duplicate} aria-describedby={duplicate ? duplicateWarningId : undefined} onChange={event => field("reference", event.target.value)} /></label>
                {doc.status === "Paid" && doc.kind === "invoice" && <InvoicePaymentFields date={doc.date} payment={doc}
                  required={invoicePaymentRequired} change={payment => changeDoc({ ...doc, ...payment })} />}
              </div>
              {picker === "party" && <div className="editor-lookup-slot">
                <PartyLookup role={partyRole(doc.kind)} select={pickParty} close={() => setPicker(null)} add={canQuickAdd ? addParty : undefined} />
              </div>}
              {duplicate && <div className="editor-warning duplicate-warning" role="status" id={duplicateWarningId}><TriangleAlert size={17} /><span>This supplier reference was already recorded this financial year.</span><Button variant="outline" size="sm" type="button" onClick={() => onOpen(duplicate)}>Open {duplicate.number}</Button></div>}
            </section>

            {doc.party.id && <section className="editor-section editor-addresses">
              <h3><MapPin size={16} /> Billing and shipping</h3>
              <div className="editor-fields">
                <div className="editor-address-field">
                  <label className="field">Billing address<textarea rows={2} maxLength={1000} value={billAddress} onChange={event => field("billingAddress", event.target.value)} placeholder="Billing address shown on this document" /></label>
                  {(showShippingAddress || (!billAddress && savedBillAddress)) && <div className="editor-address-actions">
                    {showShippingAddress && <Button type="button" variant="outline" size="sm" disabled={!shipAddress.trim()} onClick={() => field("billingAddress", shipAddress)}>Same as shipping address</Button>}
                    {!billAddress && savedBillAddress && <Button type="button" variant="outline" size="sm" onClick={() => field("billingAddress", savedBillAddress)}>Use saved billing address</Button>}
                  </div>}
                </div>
                {showShippingAddress && <div className="editor-address-field">
                  <label className="field">Shipping address<textarea rows={2} maxLength={1000} value={shipAddress} onChange={event => field("shippingAddress", event.target.value)} placeholder="Optional shipping address" /></label>
                  <div className="editor-address-actions"><Button type="button" variant="outline" size="sm" disabled={!billAddress.trim()} onClick={() => field("shippingAddress", billAddress)}>Same as billing address</Button></div>
                </div>}
              </div>
            </section>}

            <EditorLines doc={doc} source={source} documents={related} locked={linkedReturn} suggestions={suggestions} addProduct={addProduct}
              setLines={lines => field("lines", lines)} catalog={catalog} setCatalog={setCatalog} createProduct={canQuickAdd ? createItem : undefined}
              editUnits={canQuickAdd && !doc.id && !doc.sourceId ? line => openQuick({ view: "products", id: line.productId, lineId: line.id, quick: {} }) : undefined} />

            <label className="field">Notes<textarea rows={2} placeholder="Payment terms, return reason, or delivery details" value={doc.notes} onChange={event => field("notes", event.target.value)} /></label>
          </div>
          <aside className="editor-aside">
            <div className="invoice-summary"><h3>Live summary</h3>
              <label className="field">Price includes GST<select disabled={linkedReturn} value={doc.taxMode} onChange={event => field("taxMode", event.target.value as BillingDocument["taxMode"])}><option value="exclusive">No · Add GST to rate</option><option value="inclusive">Yes · GST included</option></select></label>
              <span className="tax-label"><CircleHelp size={14} /> {taxLabel} · {stateNames[doc.place]}</span>
              <TotalsPanel doc={doc} />
            </div>
            <div className="editor-reference-note"><Link2 size={17} /><span>{source ? <><b>{source.number}</b><br />This document keeps its source reference.</> : <>Use an external reference to find this document again in search.</>}</span></div>
          </aside>
        </fieldset>
        <footer className="dialog-footer">
          {(draftState !== "empty" || error) && <div className="editor-save-state">
            {error && <p role="alert" className="form-error">{error}</p>}
            <span role="status" className={draftState === "unavailable" ? "form-error" : "draft-status"}>{draftState === "saved" ? <><Check size={15} /> Unfinished changes autosaved</> : draftState === "unavailable" ? "Draft could not be saved. Edit a field to retry." : draftState === "saving" ? "Autosaving changes…" : null}</span>
            {!unconfirmedSave && (draftState !== "empty" || initial.saved) && <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={() => void discard()}>Discard draft</Button>}
          </div>}
          <Button variant="outline" type="button" disabled={submitting || !!quickRequest} onClick={onCancel}>{unconfirmedSave || draftState === "saved" || draftState === "saving" ? "Close editor" : "Cancel"}</Button>
          <Button type="submit" disabled={submitting || !!quickRequest || (!unconfirmedSave && !!(duplicate || changedElsewhere || businessStateChanged))}><Save size={16} /> {submitting ? "Saving…" : unconfirmedSave ? "Retry save" : "Save " + kinds[doc.kind].name.toLowerCase()} <ArrowRight size={16} /></Button>
        </footer>
      </form>
      <Dialog open={active && !!stockReview} onOpenChange={open => { if (!open) reviewQuantities(); }}>
        <DialogContent className="quick-master-modal stock-review" overlayClassName="quick-master-overlay" onCloseAutoFocus={event => {
          const saveButton = form.current?.querySelector<HTMLButtonElement>('button[type="submit"]');
          if (saveButton) {
            event.preventDefault();
            saveButton.focus();
          }
        }}>
          {stockReview && <>
            <header className="dialog-heading">
              <TriangleAlert size={23} />
              <div><DialogTitle>Insufficient stock</DialogTitle>
                <DialogDescription>{stockReview.request.stockShortageApproval
                  ? "Stock changed since your last review. Check the updated balances."
                  : "This document will leave the items below with negative stock."}</DialogDescription>
              </div>
            </header>
            <div className="table-scroll stock-review-table">
              <table className="data-table">
                <thead><tr><th scope="col">Item</th><th scope="col">On hand</th><th scope="col">Needed</th><th scope="col">After posting</th></tr></thead>
                <tbody>{stockReview.shortages.map(item => <tr key={item.productId}>
                  <td>{item.name}</td><td>{item.available} {item.unit}</td><td>{item.required} {item.unit}</td>
                  <td className="stock-negative">{item.balance} {item.unit}</td>
                </tr>)}</tbody>
              </table>
            </div>
            <footer className="dialog-footer">
              <Button type="button" variant="outline" onClick={reviewQuantities}>Review quantities</Button>
              <Button type="button" onClick={() => void persist({ ...stockReview.request, stockShortageApproval: stockReview.shortages })}>
                Post {kinds[stockReview.request.doc.kind].name.toLowerCase()} with negative stock
              </Button>
            </footer>
          </>}
        </DialogContent>
      </Dialog>
      <Dialog open={active && !!quickRequest} onOpenChange={open => { if (!open && !savingMaster) setQuickRequest(null); }}>
        <DialogContent className="quick-master-modal" overlayClassName="quick-master-overlay" onCloseAutoFocus={event => {
          const origin = quickReturn.current;
          const target = origin?.isConnected ? origin : form.current?.querySelector<HTMLElement>("[data-quick-return='" + quickReturnField.current + "']");
          if (target) {
            event.preventDefault();
            target.focus();
          }
        }}>
          {quickRequest && <MasterEditor company={workspace.company} request={quickRequest} save={saveQuickItem} cancel={() => setQuickRequest(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

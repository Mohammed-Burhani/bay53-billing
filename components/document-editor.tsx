"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, ChevronDown, CircleHelp, Link2, MapPin, Plus, Save, TriangleAlert } from "lucide-react";
import {
  dateKey, initialStatus, isInward, kinds, lineFromProduct, money, partyRole,
  recentPartyItems, remainingQuantity, shiftedDate, stateNames, statusOptions, taxRegion, totals,
  type BillingDocument, type Kind, type Party, type Product, type Workspace,
} from "@/lib/billing";
import { useDirectoryRecord, useDocumentContext, useDocumentPage, useLoadDocument, useLookupQuery, useProductsById, useSupplierDuplicate } from "@/lib/billing-queries";
import { useEditorDrafts, useRemoveDraft, useStoreDraft } from "@/lib/workspace";
import { KindIcon } from "./billing-ui";
import { PartyLookup, SourceLookup } from "./billing-lookup";
import { EditorLines } from "./editor-lines";
import { Button } from "./ui/button";
import { DialogDescription, DialogTitle } from "./ui/dialog";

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
  };
}

export function TotalsPanel({ doc }: { doc: BillingDocument }) {
  const result = totals(doc);
  const interstate = taxRegion(doc) !== doc.place;
  const useUtgst = ["04", "26", "31", "35", "38"].includes(doc.place);
  return <div className="totals-panel"><div><span>Taxable amount</span><b>{money(result.taxable)}</b></div>
    {interstate ? <div><span>IGST</span><b>{money(result.igst)}</b></div> : <>
      <div><span>CGST</span><b>{money(result.cgst)}</b></div>
      <div><span>{useUtgst ? "UTGST" : "SGST"}</span><b>{money(useUtgst ? result.utgst : result.sgst)}</b></div>
    </>}
    <div className="grand-total"><span>Grand total</span><strong>{money(result.total)}</strong></div>
  </div>;
}

function StateField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <select required value={value} onChange={event => onChange(event.target.value)}>
    <option value="">Select a state</option>
    {Object.entries(stateNames).sort(([a], [b]) => a.localeCompare(b)).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
  </select>;
}

export { StateField };

type EditorProps = {
  workspace: Workspace; request: EditorRequest; onSave: (doc: BillingDocument, draftKey: string) => Promise<void>;
  onCancel: () => void; onOpen: (doc: BillingDocument) => void;
};

export function DocumentEditor(props: EditorProps) {
  const id = props.request.id ?? props.request.sourceId;
  const context = useDocumentContext(id);
  if (id && (context.isPending || context.isError || !context.data)) {
    return <header className="dialog-heading"><div><DialogTitle>{context.isPending ? "Loading document" : "Document unavailable"}</DialogTitle>
      <DialogDescription>{context.error?.message ?? (context.isPending ? "Opening the linked record." : "Check the document reference and workspace.")}</DialogDescription></div></header>;
  }
  const documents = context.data ? [context.data.doc, ...context.data.related] : [];
  return <DocumentEditorForm {...props} workspace={{ ...props.workspace, documents }} />;
}

function DocumentEditorForm({ workspace, request, onSave, onCancel, onOpen }: EditorProps) {
  const drafts = useEditorDrafts();
  const { mutateAsync: storeDraft } = useStoreDraft();
  const { mutateAsync: removeDraft } = useRemoveDraft();
  const [initial] = useState(() => {
    const key = request.draftKey ?? (request.id ? "edit:" + request.id : crypto.randomUUID());
    const saved = drafts.find(item => item.key === key);
    return { key, doc: saved?.doc ?? makeDraft(workspace, request), saved: !!saved };
  });
  const [doc, setDoc] = useState(initial.doc);
  const [draftState, setDraftState] = useState<"empty" | "saving" | "saved" | "unavailable">(initial.saved ? "saved" : "empty");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [picker, setPicker] = useState<"party" | "source" | null>(null);
  const [shipping, setShipping] = useState(false);
  const [readingSource, setReadingSource] = useState(false);
  const scheduled = useRef<{ timer: number; draft: { key: string; doc: BillingDocument } } | null>(null);
  const generation = useRef(0);
  const sourceContext = useDocumentContext(doc.sourceId);
  const loadSource = useLoadDocument();
  const source = sourceContext.data?.doc ?? workspace.documents.find(item => item.id === doc.sourceId);
  const related = sourceContext.data?.related ?? workspace.documents;
  const linkedReturn = !!source && isQuantityReturn(doc.kind);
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
  const savedParty = useDirectoryRecord(isInward(doc.kind) ? "suppliers" : "customers", billAddress ? undefined : doc.party.id).data;
  const current = workspace.documents.find(item => item.id === doc.id);
  const changedElsewhere = !!doc.id && (!current || current.revision !== doc.revision);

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
    if (party.id !== doc.party.id) changeDoc({ ...doc, party, place: isInward(doc.kind) ? doc.company.state : party.state,
      billingAddress: party.address, shippingAddress: party.shippingAddress ?? "" });
    setPicker(null);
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
    if (submitting) return;
    cancelScheduledDraft();
    setSubmitting(true);
    try {
      await removeDraft(initial.key);
      onCancel();
    } catch {
      setError("Could not discard this draft. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (submitting || duplicate || changedElsewhere || readingSource) return;
    if (!doc.party.id) return setError("Select a " + partyRole(doc.kind) + " before saving.");
    if (doc.due && doc.due < doc.date) return setError("The due date must be on or after the document date.");
    if (source && source.date > doc.date) return setError("The document date must be on or after the linked document date.");
    if (!doc.lines.length || doc.lines.some(line => !line.name.trim() || !(line.quantity > 0))) return setError("Add at least one named item with a quantity greater than zero.");
    cancelScheduledDraft();
    setSubmitting(true);
    try {
      await onSave({ ...doc, reference: doc.reference.trim(), notes: doc.notes.trim(), lines: doc.lines.map(line => ({ ...line, name: line.name.trim(), hsn: line.hsn.trim() })) }, initial.key);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the document.");
      scheduleDraft(doc);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <header className="dialog-heading editor-heading"><KindIcon kind={doc.kind} /><div>
        <DialogTitle>{request.id ? "Edit " : "New "}{kinds[doc.kind].name.toLowerCase()}</DialogTitle>
        <DialogDescription>{doc.number || "Number assigned on save"}{source ? " · Linked to " + source.number : " · GST calculated as you type"}</DialogDescription>
      </div></header>
      <form className="editor-form" onSubmit={submit}>
        <fieldset className="editor-body" disabled={submitting || readingSource}>
          <div className="editor-main">
            {changedElsewhere && <div className="editor-warning" role="alert"><TriangleAlert size={17} /><span>This document changed after you started the draft. Discard this draft before editing the current version.</span></div>}
            {source && <div className="source-banner"><Link2 size={17} /><span>Linked to <b>{source.number}</b> · {source.party.name}</span></div>}
            {!doc.sourceId && !request.id && doc.kind !== "quote" && <div className="editor-lookup-slot"><Button type="button" size="sm" variant="outline" aria-expanded={picker === "source"}
              onClick={() => setPicker(picker === "source" ? null : "source")}><Link2 size={16} /> Start from an existing document</Button>
              {picker === "source" && <SourceLookup target={doc.kind} select={item => void pickSource(item)} close={() => setPicker(null)} />}</div>}
            <section className="editor-section"><h3>Document details</h3>
              <div className="editor-fields">
                <div className="field"><span>{isInward(doc.kind) ? "Supplier" : "Customer"}</span><Button type="button" variant="outline" className="party-select"
                  disabled={!!doc.sourceId} aria-expanded={picker === "party"} onClick={() => setPicker(picker === "party" ? null : "party")}><span>{doc.party.name || "Find a " + partyRole(doc.kind)}</span><ChevronDown size={15} /></Button></div>
                <label className="field">Place of supply{linkedReturn ? <input readOnly value={stateNames[doc.place]} /> : <StateField value={doc.place} onChange={value => field("place", value)} />}</label>
                <label className="field">Date<input type="date" required value={doc.date} onChange={event => field("date", event.target.value)} /></label>
                {hasDue && <label className="field">Due / valid until<input type="date" min={doc.date} value={doc.due} onChange={event => field("due", event.target.value)} /></label>}
                <label className="field">Status<select value={doc.status} onChange={event => field("status", event.target.value as BillingDocument["status"])}>{statusOptions(doc.kind).map(item => <option key={item}>{item}</option>)}</select></label>
                <label className="field">External reference<input placeholder="PO number, supplier bill…" value={doc.reference} maxLength={60} aria-invalid={!!duplicate} aria-describedby={duplicate ? "duplicate-bill" : undefined} onChange={event => field("reference", event.target.value)} /></label>
              </div>
              {picker === "party" && <div className="editor-lookup-slot"><PartyLookup role={partyRole(doc.kind)} select={pickParty} close={() => setPicker(null)} /></div>}
              {duplicate && <div className="editor-warning duplicate-warning" role="status" id="duplicate-bill"><TriangleAlert size={17} /><span>This supplier reference was already recorded this financial year.</span><Button variant="outline" size="sm" type="button" onClick={() => onOpen(duplicate)}>Open {duplicate.number}</Button></div>}
            </section>

            {doc.party.id && <section className="editor-section editor-addresses">
              <h3><MapPin size={16} /> Billing and shipping</h3>
              <div className="editor-fields">
                <label className="field">Billing address<textarea rows={2} maxLength={1000} value={billAddress} onChange={event => field("billingAddress", event.target.value)} placeholder="Billing address shown on this document" /></label>
                {!isInward(doc.kind) && (shipping || shipAddress ?
                  <label className="field">Shipping address<textarea rows={2} maxLength={1000} value={shipAddress} onChange={event => field("shippingAddress", event.target.value)} placeholder="If different from billing" /></label> :
                  <Button variant="ghost" size="sm" className="add-shipping" type="button" onClick={() => setShipping(true)}><Plus size={15} /> Add shipping address</Button>)}
                {!billAddress && savedParty && "address" in savedParty && savedParty.address && <Button type="button" variant="outline" size="sm" onClick={() => field("billingAddress", savedParty.address)}>Use saved billing address</Button>}
              </div>
            </section>}

            <EditorLines doc={doc} source={source} documents={related} locked={linkedReturn} suggestions={suggestions} addProduct={addProduct} setLines={lines => field("lines", lines)} />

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
            <span role="status" className={draftState === "unavailable" ? "form-error" : "draft-status"}>{draftState === "saved" ? <><Check size={15} /> Draft saved</> : draftState === "unavailable" ? "Draft could not be saved. Edit a field to retry." : draftState === "saving" ? "Saving draft…" : null}</span>
            {(draftState !== "empty" || initial.saved) && <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={() => void discard()}>Discard draft</Button>}
          </div>}
          <Button variant="outline" type="button" disabled={submitting} onClick={onCancel}>{draftState === "saved" || draftState === "saving" ? "Close editor" : "Cancel"}</Button>
          <Button type="submit" disabled={submitting || !!(duplicate || changedElsewhere)}><Save size={16} /> {submitting ? "Saving…" : "Save " + kinds[doc.kind].name.toLowerCase()} <ArrowRight size={16} /></Button>
        </footer>
      </form>
    </>
  );
}

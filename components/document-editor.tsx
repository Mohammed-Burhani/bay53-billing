"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, CircleHelp, History, Link2, Plus, Save, TriangleAlert, Trash2 } from "lucide-react";
import {
  dateKey, duplicateSupplierBill, initialStatus, isInward, kinds, lineFromProduct, lineTotals, money, partyRole,
  recentPartyItems, remainingQuantity, shiftedDate, stateNames, statusOptions, suggestedActions, taxRegion, totals,
  type BillingDocument, type Kind, type Line, type Workspace,
} from "@/lib/billing";
import { useEditorDrafts, useRemoveDraft, useStoreDraft } from "@/lib/workspace";
import { KindIcon } from "./billing-ui";
import { Button } from "./ui/button";
import { DialogDescription, DialogTitle } from "./ui/dialog";

export type EditorRequest = { kind: Kind; id?: string; sourceId?: string; draftKey?: string };

const emptyLine = (): Line => ({ id: crypto.randomUUID(), productId: "", name: "", hsn: "", unit: "pcs", quantity: 1, price: 0, discount: 0, gst: 18 });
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
    lines: sourceLines ?? [emptyLine()], reference: source && (kind === "invoice" || kind === "sale") ? source.reference : "",
    sourceId: source?.id, notes: "",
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

export function DocumentEditor({ workspace, request, onSave, onCancel, onOpen }: {
  workspace: Workspace; request: EditorRequest; onSave: (doc: BillingDocument, draftKey: string) => Promise<void>;
  onCancel: () => void; onOpen: (doc: BillingDocument) => void;
}) {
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
  const scheduled = useRef<{ timer: number; draft: { key: string; doc: BillingDocument } } | null>(null);
  const generation = useRef(0);
  const source = workspace.documents.find(item => item.id === doc.sourceId);
  const linkedReturn = !!source && isQuantityReturn(doc.kind);
  const sourceChoices = workspace.documents.filter(item => suggestedActions(item, workspace.documents).includes(doc.kind));
  const parties = workspace.parties.filter(party => party.role === partyRole(doc.kind));
  const taxLabel = taxRegion(doc) === doc.place ? (["04", "26", "31", "35", "38"].includes(doc.place) ? "CGST + UTGST" : "CGST + SGST") : "IGST";
  const hasDue = ["invoice", "quote", "purchase"].includes(doc.kind);
  const duplicate = duplicateSupplierBill(doc, workspace.documents);
  const suggestions = doc.party.id && !source && ["quote", "sale", "invoice", "purchase"].includes(doc.kind) ? recentPartyItems(doc, workspace) : [];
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

  function lineField<K extends keyof Line>(id: string, key: K, value: Line[K]) {
    field("lines", doc.lines.map(line => line.id === id ? { ...line, [key]: value } : line));
  }

  function pickParty(id: string) {
    const party = parties.find(item => item.id === id);
    if (!party) {
      field("party", { id: "", role: partyRole(doc.kind), name: "", gstin: "", state: "", email: "", phone: "", address: "" });
      return;
    }
    changeDoc({ ...doc, party, place: isInward(doc.kind) ? doc.company.state : party.state });
  }

  function addProduct(id: string, price?: number) {
    const product = workspace.products.find(item => item.id === id);
    if (!product) return;
    const line = lineFromProduct(product);
    if (price !== undefined) line.price = price;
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
    if (submitting || duplicate || changedElsewhere) return;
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
        <fieldset className="editor-body" disabled={submitting}>
          <div className="editor-main">
            {changedElsewhere && <div className="editor-warning" role="alert"><TriangleAlert size={17} /><span>This document changed after you started the draft. Discard this draft before editing the current version.</span></div>}
            {source && <div className="source-banner"><Link2 size={17} /><span>Linked to <b>{source.number}</b> · {source.party.name}</span></div>}
            {!source && !request.id && sourceChoices.length > 0 && doc.kind !== "quote" && <label className="field reference-picker">Start from an existing document
              <select value="" onChange={event => { if (event.target.value) changeDoc(makeDraft(workspace, { kind: doc.kind, sourceId: event.target.value })); }}>
                <option value="">Select a reference (optional)</option>
                {sourceChoices.map(item => <option key={item.id} value={item.id}>{item.number} · {item.party.name}</option>)}
              </select></label>}
            <section className="editor-section"><h3>Document details</h3>
              <div className="editor-fields">
                <label className="field">{isInward(doc.kind) ? "Supplier" : "Customer"}<select required disabled={!!source} value={doc.party.id} onChange={event => pickParty(event.target.value)}>
                  <option value="">Select a {partyRole(doc.kind)}</option>{parties.map(party => <option key={party.id} value={party.id}>{party.name}</option>)}
                </select></label>
                <label className="field">Place of supply{linkedReturn ? <input readOnly value={stateNames[doc.place]} /> : <StateField value={doc.place} onChange={value => field("place", value)} />}</label>
                <label className="field">Date<input type="date" required value={doc.date} onChange={event => field("date", event.target.value)} /></label>
                {hasDue && <label className="field">Due / valid until<input type="date" min={doc.date} value={doc.due} onChange={event => field("due", event.target.value)} /></label>}
                <label className="field">Status<select value={doc.status} onChange={event => field("status", event.target.value as BillingDocument["status"])}>{statusOptions(doc.kind).map(item => <option key={item}>{item}</option>)}</select></label>
                <label className="field">External reference<input placeholder="PO number, supplier bill…" value={doc.reference} maxLength={60} aria-invalid={!!duplicate} aria-describedby={duplicate ? "duplicate-bill" : undefined} onChange={event => field("reference", event.target.value)} /></label>
              </div>
              {duplicate && <div className="editor-warning duplicate-warning" role="status" id="duplicate-bill"><TriangleAlert size={17} /><span>This supplier reference was already recorded this financial year.</span><Button variant="outline" size="sm" type="button" onClick={() => onOpen(duplicate)}>Open {duplicate.number}</Button></div>}
            </section>

            <section className="editor-section">
              <div className="line-heading"><h3>Line items</h3>{!linkedReturn && <select aria-label="Add product from master" value="" onChange={event => addProduct(event.target.value)}><option value="">+ Add product</option>{workspace.products.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}</div>
              {suggestions.length > 0 && <div className="item-history">
                <h4><History size={15} /> Recent items for this {partyRole(doc.kind)}</h4>
                <ul>{suggestions.map(({ product, reference, price }) => <li key={product.id}>
                  <button type="button" onClick={() => addProduct(product.id, price)} aria-label={"Add " + product.name + " at " + money(price)}>
                    <span><b>{product.name}</b><small>{money(price)} unit rate · {reference}</small></span><Plus size={16} />
                  </button>
                </li>)}</ul>
                <p>Previous unit rates use the current product GST and your price setting.</p>
              </div>}
              <div className="line-list">
                {doc.lines.map((line, index) => {
                  const sourceLine = source?.lines.find(item => item.id === line.sourceLineId);
                  const max = linkedReturn && sourceLine ? remainingQuantity(source, sourceLine, workspace.documents, doc.id) : 999999999;
                  const label = "Item " + (index + 1);
                  return <div className="editor-line" key={line.id}>
                    <div className="editor-line-top"><span className="line-count">{String(index + 1).padStart(2, "0")}</span><input required aria-label={label + " name"} placeholder="Item or service name" value={line.name} readOnly={linkedReturn} onChange={event => lineField(line.id, "name", event.target.value)} /><Button type="button" variant="ghost" size="icon" aria-label={"Remove " + label.toLowerCase()} onClick={() => field("lines", doc.lines.filter(item => item.id !== line.id))}><Trash2 size={15} /></Button></div>
                    <div className="editor-line-fields">
                      <label>HSN / SAC<input value={line.hsn} readOnly={linkedReturn} placeholder="—" onChange={event => lineField(line.id, "hsn", event.target.value)} /></label>
                      <label>Qty<input type="number" min=".001" step=".001" max={max} required value={line.quantity || ""} onChange={event => lineField(line.id, "quantity", event.target.valueAsNumber || 0)} /></label>
                      <label>Rate (₹)<input type="number" min="0" step=".01" max="999999999" readOnly={linkedReturn} required value={line.price} onChange={event => lineField(line.id, "price", event.target.valueAsNumber || 0)} /></label>
                      <label>Disc. %<input type="number" min="0" max="100" step=".01" readOnly={linkedReturn} value={line.discount} onChange={event => lineField(line.id, "discount", event.target.valueAsNumber || 0)} /></label>
                      <label>GST %<input type="number" min="0" max="100" step=".01" readOnly={linkedReturn} value={line.gst} onChange={event => lineField(line.id, "gst", event.target.valueAsNumber || 0)} /></label>
                      <div className="line-amount"><span>Amount</span><b>{money(lineTotals(line, taxRegion(doc), doc.place, doc.taxMode).total)}</b></div>
                    </div>
                  </div>;
                })}
              </div>
              {!linkedReturn && <Button variant="outline" size="sm" type="button" onClick={() => field("lines", [...doc.lines, emptyLine()])}><Plus size={15} /> Add custom item</Button>}
              {!doc.lines.length && linkedReturn && <p className="form-error">No eligible items remain on this document.</p>}
            </section>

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

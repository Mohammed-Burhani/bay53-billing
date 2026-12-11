"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, CircleHelp, Link2, Plus, Save, Trash2 } from "lucide-react";
import {
  dateKey, initialStatus, isInward, kinds, lineFromProduct, lineTotals, money, nextNumber, partyRole,
  remainingQuantity, shiftedDate, stateNames, statusOptions, suggestedActions, taxRegion, totals,
  type BillingDocument, type Kind, type Line, type Workspace,
} from "@/lib/billing";
import { KindIcon } from "./billing-ui";
import { Button } from "./ui/button";
import { DialogDescription, DialogTitle } from "./ui/dialog";

export type EditorRequest = { kind: Kind; id?: string; sourceId?: string };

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
    id: "", number: nextNumber(kind, workspace.documents), kind, company, party, date,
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

export function DocumentEditor({ workspace, request, onSave, onCancel }: {
  workspace: Workspace; request: EditorRequest; onSave: (doc: BillingDocument) => void; onCancel: () => void;
}) {
  const [doc, setDoc] = useState(() => makeDraft(workspace, request));
  const [error, setError] = useState("");
  const source = workspace.documents.find(item => item.id === doc.sourceId);
  const linkedReturn = !!source && isQuantityReturn(doc.kind);
  const sourceChoices = workspace.documents.filter(item => suggestedActions(item, workspace.documents).includes(doc.kind));
  const parties = workspace.parties.filter(party => party.role === partyRole(doc.kind));
  const taxLabel = taxRegion(doc) === doc.place ? (["04", "26", "31", "35", "38"].includes(doc.place) ? "CGST + UTGST" : "CGST + SGST") : "IGST";
  const hasDue = ["invoice", "quote", "purchase"].includes(doc.kind);

  function field<K extends keyof BillingDocument>(key: K, value: BillingDocument[K]) {
    setDoc(current => ({ ...current, [key]: value }));
  }

  function lineField<K extends keyof Line>(id: string, key: K, value: Line[K]) {
    setDoc(current => ({ ...current, lines: current.lines.map(line => line.id === id ? { ...line, [key]: value } : line) }));
  }

  function pickParty(id: string) {
    const party = parties.find(item => item.id === id);
    if (!party) {
      setDoc(current => ({ ...current, party: { id: "", role: partyRole(current.kind), name: "", gstin: "", state: "", email: "", phone: "", address: "" } }));
      return;
    }
    setDoc(current => ({ ...current, party, place: isInward(current.kind) ? current.company.state : party.state }));
  }

  function addProduct(id: string) {
    const product = workspace.products.find(item => item.id === id);
    if (!product) return;
    setDoc(current => ({
      ...current, lines: current.lines.length === 1 && !current.lines[0].name ? [lineFromProduct(product)] : [...current.lines, lineFromProduct(product)],
    }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!doc.party.id) return setError("Select a " + partyRole(doc.kind) + " before saving.");
    if (doc.due && doc.due < doc.date) return setError("The due date must be on or after the document date.");
    if (source && source.date > doc.date) return setError("The document date must be on or after the linked document date.");
    if (!doc.lines.length || doc.lines.some(line => !line.name.trim() || !(line.quantity > 0))) return setError("Add at least one named item with a quantity greater than zero.");
    try {
      onSave({ ...doc, reference: doc.reference.trim(), notes: doc.notes.trim(), lines: doc.lines.map(line => ({ ...line, name: line.name.trim(), hsn: line.hsn.trim() })) });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the document.");
    }
  }

  return (
    <>
      <header className="dialog-heading editor-heading"><KindIcon kind={doc.kind} /><div>
        <DialogTitle>{request.id ? "Edit " : "New "}{kinds[doc.kind].name.toLowerCase()}</DialogTitle>
        <DialogDescription>{doc.number}{source ? " · Linked to " + source.number : " · GST calculated as you type"}</DialogDescription>
      </div></header>
      <form className="editor-form" onSubmit={submit}>
        <div className="editor-body">
          <div className="editor-main">
            {source && <div className="source-banner"><Link2 size={17} /><span>Linked to <b>{source.number}</b> · {source.party.name}</span></div>}
            {!source && !request.id && sourceChoices.length > 0 && doc.kind !== "quote" && <label className="field reference-picker">Start from an existing document
              <select value="" onChange={event => { if (event.target.value) setDoc(makeDraft(workspace, { kind: doc.kind, sourceId: event.target.value })); }}>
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
                <label className="field">External reference<input placeholder="PO number, supplier bill…" value={doc.reference} maxLength={60} onChange={event => field("reference", event.target.value)} /></label>
              </div>
            </section>

            <section className="editor-section">
              <div className="line-heading"><h3>Line items</h3>{!linkedReturn && <select aria-label="Add product from master" value="" onChange={event => addProduct(event.target.value)}><option value="">+ Add product</option>{workspace.products.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}</div>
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
        </div>
        <footer className="dialog-footer">
          {error && <p role="alert" className="form-error">{error}</p>}
          <Button variant="outline" type="button" onClick={onCancel}>Cancel</Button>
          <Button type="submit"><Save size={16} /> Save {kinds[doc.kind].name.toLowerCase()} <ArrowRight size={16} /></Button>
        </footer>
      </form>
    </>
  );
}

"use client";

import { useRef, useState } from "react";
import { Copy, History, ListPlus, Package, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import {
  classificationLabel, formatQuantity, lineTotals, lineUnitOptions, money, remainingQuantity, stockQuantity, taxRegion, withBillingUnit,
  type BillingDocument, type Line, type Product,
} from "@/lib/billing";
import { ProductLookup } from "./billing-lookup";
import { UnitField } from "./billing-fields";
import { Button } from "./ui/button";

type Suggestion = { product: Product; price: number; reference: string };

function EditorLine({ doc, line, index, max, locked, update, remove, duplicate, editUnits }: {
  doc: BillingDocument; line: Line; index: number; max: number; locked: boolean;
  update: (line: Line) => void; remove: () => void; duplicate: () => void; editUnits?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const name = "Item " + (index + 1);
  const unitOptions = lineUnitOptions(line);
  const metadata = [line.sku, classificationLabel(line)].filter(Boolean).join(" · ");
  const baseUnit = line.baseUnit ?? line.unit;
  const factor = line.unitFactor ?? 1;
  const total = money(lineTotals(line, taxRegion(doc), doc.place, doc.taxMode).total);

  return <div className="item-row">
    <div className="item-row-main">
      <div className="item-description">
        <label className="field">{name}<input aria-label={name + " name"} required placeholder="Item or service name" value={line.name} readOnly={locked} onChange={event => update({ ...line, name: event.target.value })} /></label>
        {doc.kind === "invoice" ? <label className="field item-description-field">Description<textarea aria-label={name + " description"}
          rows={2} maxLength={1000} value={line.description ?? ""} onChange={event => update({ ...line, description: event.target.value })} /></label>
          : line.description && <small className="line-description">{line.description}</small>}
        {metadata && <small>{metadata}</small>}
      </div>
      <label className="field item-quantity">Qty<input aria-label={name + " quantity"} id={"quantity-" + line.id} required type="number" min=".001" max={max} step=".001" value={line.quantity || ""}
        onChange={event => update({ ...line, quantity: event.target.valueAsNumber || 0 })} /></label>
      <div className="item-unit">
        {line.productId && !locked ? <label className="field">Unit<select aria-label={name + " unit"} value={line.unit} onChange={event => update(withBillingUnit(line, event.target.value))}>
          {unitOptions.map(option => <option key={option.unit} value={option.unit}>{option.unit}</option>)}
        </select></label> : !line.productId && !locked ? <label className="field">Unit<UnitField label={name + " unit"} value={line.unit}
          onChange={unit => update({ ...line, unit })} /></label> : <span className="field">Unit<span className="item-static-unit">{line.unit}</span></span>}
        {(line.unit !== baseUnit || factor !== 1) && <small className="line-stock-equivalent">Stock quantity {formatQuantity(stockQuantity(line))} {baseUnit}</small>}
        {editUnits && unitOptions.length === 1 && <button type="button" className="text-link line-unit-action" onClick={editUnits}>Add conversion</button>}
      </div>
      <label className="field item-rate">Rate (₹)<input aria-label={name + " unit rate"} type="number" required min="0" max="999999999" step=".01" value={line.rateUnconfirmed ? "" : line.price} readOnly={locked}
        onChange={event => { const price = event.target.valueAsNumber || 0; update({ ...line, price, basePrice: price / factor, rateUnconfirmed: event.target.value === "" || undefined }); }} /></label>
      <div className="item-amount"><span>Total</span><strong>{total}</strong><small>{line.gstUnconfirmed ? "GST rate required" : line.gst + "% GST"}{line.discount > 0 ? " · " + line.discount + "% off" : ""}</small></div>
      <Button type="button" variant="ghost" size="icon" className="item-options" onClick={() => setOpen(!open)}
        aria-expanded={open} aria-label={(open ? "Hide" : "Show") + " options for " + name.toLowerCase()} title="Line options"><SlidersHorizontal size={17} /></Button>
    </div>
    {(open || (!line.productId && !locked)) && <div className="item-row-extra">
      {open && <><label className="field">HSN / SAC<input value={line.hsn} maxLength={16} readOnly={locked} onChange={event => update({ ...line, hsn: event.target.value })} /></label>
      <label className="field">Discount %<input type="number" min="0" max="100" step=".01" value={line.discount} readOnly={locked} onChange={event => update({ ...line, discount: event.target.valueAsNumber || 0 })} /></label></>}
      <label className="field">GST %<input type="number" required min="0" max="100" step=".01" value={line.gstUnconfirmed ? "" : line.gst} readOnly={locked}
        onChange={event => update({ ...line, gst: event.target.valueAsNumber || 0, gstUnconfirmed: event.target.value === "" || undefined })} /></label>
      {open && <div className="item-row-buttons">
        {editUnits && unitOptions.length > 1 && <Button type="button" variant="outline" size="sm" onClick={editUnits}>Edit conversions</Button>}
        {!locked && <Button type="button" variant="outline" size="sm" onClick={duplicate}><Copy size={14} /> Duplicate line</Button>}
        <Button type="button" variant="ghost" size="sm" onClick={remove}><Trash2 size={15} /> Remove line</Button>
      </div>}
    </div>}
  </div>;
}

export function EditorLines({ doc, source, documents, locked, suggestions, addProduct, setLines, catalog, setCatalog, createProduct, editUnits }: {
  doc: BillingDocument; source?: BillingDocument; documents: BillingDocument[]; locked: boolean;
  suggestions: Suggestion[]; addProduct: (product: Product, price?: number) => void; setLines: (lines: Line[]) => void;
  catalog: boolean; setCatalog: (open: boolean) => void; createProduct?: (name?: string) => void; editUnits?: (line: Line) => void;
}) {
  const [added, setAdded] = useState("");
  const catalogButton = useRef<HTMLButtonElement>(null);

  function addCustom() {
    const id = crypto.randomUUID();
    setLines([...doc.lines, { id, productId: "", name: "", hsn: "", unit: "pcs", quantity: 1, price: 0, discount: 0, gst: 0, gstUnconfirmed: true, rateUnconfirmed: true }]);
    window.requestAnimationFrame(() => document.getElementById("quantity-" + id)?.closest(".item-row")?.querySelector("input")?.focus());
  }

  function add(product: Product, price?: number) {
    addProduct(product, price);
    setAdded(product.name + " added");
  }

  const hasConvertedLines = doc.lines.some(line => line.baseUnit && line.unit !== line.baseUnit);
  return <section className="editor-section">
    <div className="line-heading"><h3>Line items <span className="line-item-total">{doc.lines.length}</span></h3>
      {!locked && <div className="line-heading-actions">
        <Button ref={catalogButton} type="button" variant="accent" size="sm" data-quick-return="item" aria-expanded={catalog} onClick={() => setCatalog(!catalog)}><ListPlus size={17} /> Add item</Button>
        {createProduct && <Button type="button" variant="outline" size="sm" onClick={() => createProduct()}><Plus size={16} /> New item</Button>}
      </div>}
    </div>
    {catalog && !locked && <ProductLookup select={add} add={createProduct} close={() => { setCatalog(false); catalogButton.current?.focus(); }} />}
    <span className="sr-only" role="status">{added}</span>
    {!catalog && suggestions.length > 0 && <details className="repeat-items"><summary><History size={15} /> Recent items for {doc.party.name}</summary>
      <div>{suggestions.map(({ product, price, reference }) => <Button key={product.id} type="button" size="sm" variant="outline" onClick={() => add(product, price)}
        title={money(price) + " / " + product.unit + " from " + reference}><Plus size={14} />{product.name} · {money(price)}</Button>)}</div>
    </details>}
    <div className="line-list">
      {doc.lines.map((line, index) => {
        const original = source?.lines.find(item => item.id === line.sourceLineId);
        const max = locked && source && original ? remainingQuantity(source, original, documents, doc.id) : 999999999;
        return <EditorLine key={line.id} doc={doc} index={index} line={line} max={max} locked={locked}
          update={next => setLines(doc.lines.map(item => item.id === line.id ? next : item))}
          remove={() => setLines(doc.lines.filter(item => item.id !== line.id))}
          editUnits={editUnits && line.productId ? () => editUnits(line) : undefined}
          duplicate={() => setLines([...doc.lines.slice(0, index + 1), { ...line, id: crypto.randomUUID() }, ...doc.lines.slice(index + 1)])} />;
      })}
      {!doc.lines.length && <div className="item-empty"><Package size={18} />{locked ? "No eligible items remain on this document." : "Pick a product to update its stock, or add a custom line for an untracked item."}</div>}
    </div>
    {hasConvertedLines && doc.kind !== "credit" && doc.kind !== "debit" && <p className="item-stock-note">{doc.kind === "quote"
      ? "Quotations show the equivalent stock quantity. Stock updates when you record a sale or invoice."
      : doc.kind === "invoice" && source?.kind === "sale" && source.status === "Completed"
        ? "The linked sale already updated stock. This invoice applies only the difference in quantity."
        : "Tracked items update stock in the unit shown under each converted line when the bill is posted."}</p>}
    {!locked && <Button variant="ghost" size="sm" type="button" onClick={addCustom}><Plus size={15} /> Add custom line</Button>}
  </section>;
}

"use client";

import { useRef, useState } from "react";
import { Copy, History, ListPlus, Package, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import {
  classificationLabel, lineTotals, lineUnitOptions, money, remainingQuantity, taxRegion, withBillingUnit,
  type BillingDocument, type Line, type Product,
} from "@/lib/billing";
import { ProductLookup } from "./billing-lookup";
import { Button } from "./ui/button";

type Suggestion = { product: Product; price: number; reference: string };

function EditorLine({ doc, line, index, max, locked, update, remove, duplicate }: {
  doc: BillingDocument; line: Line; index: number; max: number; locked: boolean;
  update: (line: Line) => void; remove: () => void; duplicate: () => void;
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
        {metadata && <small>{metadata}</small>}
      </div>
      <label className="field item-quantity">Qty<input aria-label={name + " quantity"} id={"quantity-" + line.id} required type="number" min=".001" max={max} step=".001" value={line.quantity || ""}
        onChange={event => update({ ...line, quantity: event.target.valueAsNumber || 0 })} /></label>
      <div className="item-unit">
        {unitOptions.length > 1 && !locked ? <label className="field">Unit<select aria-label={name + " unit"} value={line.unit} onChange={event => update(withBillingUnit(line, event.target.value))}>
          {unitOptions.map(option => <option key={option.unit} value={option.unit}>{option.unit}</option>)}
        </select></label> : !line.productId && !locked ? <label className="field">Unit<input aria-label={name + " unit"} required maxLength={25} value={line.unit}
          onChange={event => update({ ...line, unit: event.target.value })} /></label> : <span className="field">Unit<span className="item-static-unit">{line.unit}</span></span>}
        {factor !== 1 && <small>1 {line.unit} = {factor} {baseUnit}</small>}
      </div>
      <label className="field item-rate">Rate (₹)<input aria-label={name + " unit rate"} type="number" required min="0" max="999999999" step=".01" value={line.price} readOnly={locked}
        onChange={event => { const price = event.target.valueAsNumber || 0; update({ ...line, price, basePrice: price / factor }); }} /></label>
      <div className="item-amount"><span>Total</span><strong>{total}</strong><small>{line.gst}% GST{line.discount > 0 ? " · " + line.discount + "% off" : ""}</small></div>
      <Button type="button" variant="ghost" size="icon" className="item-options" onClick={() => setOpen(!open)}
        aria-expanded={open} aria-label={(open ? "Hide" : "Show") + " options for " + name.toLowerCase()} title="Line options"><SlidersHorizontal size={17} /></Button>
    </div>
    {open && <div className="item-row-extra">
      <label className="field">HSN / SAC<input value={line.hsn} maxLength={16} readOnly={locked} onChange={event => update({ ...line, hsn: event.target.value })} /></label>
      <label className="field">Discount %<input type="number" min="0" max="100" step=".01" value={line.discount} readOnly={locked} onChange={event => update({ ...line, discount: event.target.valueAsNumber || 0 })} /></label>
      <label className="field">GST %<input type="number" min="0" max="100" step=".01" value={line.gst} readOnly={locked} onChange={event => update({ ...line, gst: event.target.valueAsNumber || 0 })} /></label>
      <div className="item-row-buttons">
        {!locked && <Button type="button" variant="outline" size="sm" onClick={duplicate}><Copy size={14} /> Duplicate line</Button>}
        <Button type="button" variant="ghost" size="sm" onClick={remove}><Trash2 size={15} /> Remove line</Button>
      </div>
    </div>}
  </div>;
}

export function EditorLines({ doc, source, documents, locked, suggestions, addProduct, setLines }: {
  doc: BillingDocument; source?: BillingDocument; documents: BillingDocument[]; locked: boolean;
  suggestions: Suggestion[]; addProduct: (product: Product, price?: number) => void; setLines: (lines: Line[]) => void;
}) {
  const [catalog, setCatalog] = useState(false);
  const [added, setAdded] = useState("");
  const catalogButton = useRef<HTMLButtonElement>(null);

  function addCustom() {
    const id = crypto.randomUUID();
    setLines([...doc.lines, { id, productId: "", name: "", hsn: "", unit: "pcs", quantity: 1, price: 0, discount: 0, gst: 18 }]);
    window.requestAnimationFrame(() => document.getElementById("quantity-" + id)?.closest(".item-row")?.querySelector("input")?.focus());
  }

  function add(product: Product, price?: number) {
    addProduct(product, price);
    setAdded(product.name + " added");
  }

  return <section className="editor-section">
    <div className="line-heading"><h3>Line items <span className="line-item-total">{doc.lines.length}</span></h3>
      {!locked && <Button ref={catalogButton} type="button" variant="accent" size="sm" aria-expanded={catalog} onClick={() => setCatalog(!catalog)}><ListPlus size={17} /> Add item</Button>}
    </div>
    {catalog && !locked && <ProductLookup select={add} close={() => { setCatalog(false); catalogButton.current?.focus(); }} />}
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
          duplicate={() => setLines([...doc.lines.slice(0, index + 1), { ...line, id: crypto.randomUUID() }, ...doc.lines.slice(index + 1)])} />;
      })}
      {!doc.lines.length && <div className="item-empty"><Package size={18} />{locked ? "No eligible items remain on this document." : "Add a catalog item or a custom line."}</div>}
    </div>
    {!locked && <Button variant="ghost" size="sm" type="button" onClick={addCustom}><Plus size={15} /> Add custom line</Button>}
  </section>;
}

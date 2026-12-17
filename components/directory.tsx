"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Building2, Package, Pencil, Plus, Save, Search, Trash2, Truck, UsersRound } from "lucide-react";
import { billingUnitKey, classificationFields, classificationLabel, formatQuantity, money, stateNames, type Classifications, type Company, type Party, type Product } from "@/lib/billing";
import { registerPageSize, useDirectoryPage, useDirectoryRecord, useLookupQuery, type DirectoryType } from "@/lib/billing-queries";
import { BillingConnectionError } from "@/lib/supabase/request";
import { useCountStock, useStock, useStockHistory } from "@/lib/workspace";
import { EmptyState, viewNames } from "./billing-ui";
import { Pagination } from "./billing-lookup";
import { StateField, UnitField } from "./billing-fields";
import { Button } from "./ui/button";
import { DialogDescription, DialogTitle } from "./ui/dialog";

export type DirectoryView = DirectoryType;
const labels = { customers: "customer", suppliers: "supplier", products: "product" } as const;
const icons = { customers: UsersRound, suppliers: Truck, products: Package };
export type MasterRequest = { view: DirectoryView; id?: string; quick?: { name?: string; openingStock?: string } };

function StockBalance({ quantity, unit }: { quantity: number; unit: string }) {
  const balance = formatQuantity(quantity) + " " + unit;
  return quantity < 0 ? <span className="stock-negative">{balance} · Short by {formatQuantity(-quantity)} {unit}</span> : balance;
}

export function Directory({ view, edit }: { view: DirectoryView; edit: (id?: string, name?: string) => void }) {
  const [text, setText] = useState("");
  const [page, setPage] = useState(0);
  const query = useLookupQuery(text);
  const result = useDirectoryPage<Party | Product>(view, query, page);
  const rows = result.data?.rows ?? [];
  const isProduct = view === "products";
  const stock = useStock(isProduct ? rows.map(item => item.id) : []);
  const balances = new Map(stock.data?.map(item => [item.product_id, item]));
  const Icon = icons[view];
  const busy = result.isPending || result.isPlaceholderData;

  return <div className="page-enter">
    <header className="page-heading"><div><div className="page-kicker"><i /> DIRECTORY</div><h1>{viewNames[view]}<span>.</span></h1><p>{isProduct ? "Manage SKUs, classifications, prices, and billing units." : "Save billing addresses, contact details, and GST information."}</p></div><Button onClick={() => edit()}><Plus size={17} /> Add {labels[view]}</Button></header>
    <section className="panel" aria-busy={busy}><header className="list-toolbar"><label className="list-search"><Search size={17} />
      <input type="search" aria-label={"Find " + view} placeholder={isProduct ? "Name, SKU, brand, size, or color" : "Name, GSTIN, address, email, or phone"} value={text} onChange={event => { setText(event.target.value); setPage(0); }} />
    </label><span className="result-count">{result.data?.total ?? 0} {view}</span></header>
      {result.isError ? <p className="empty-line form-error" role="alert">{result.error.message}</p> : result.isPending ? <p className="empty-line">Loading {view}…</p> :
        rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Name</th><th>{isProduct ? "SKU / HSN" : "GSTIN"}</th><th>{isProduct ? "Billing units" : "State"}</th><th>{isProduct ? "Base rate / GST" : "Contact"}</th>{isProduct && <th>Stock on hand</th>}<th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{rows.map(item => <tr key={item.id}>
          <td><button type="button" className="doc-link" onClick={() => edit(item.id, item.name)}><span className="kind-icon tone-lime"><Icon size={17} /></span><span><b>{item.name}</b>{"sku" in item && classificationLabel(item) && <small>{classificationLabel(item)}</small>}</span></button></td>
          {"sku" in item ? <><td>{item.sku || "—"}{item.hsn && <small className="block">HSN {item.hsn}</small>}</td><td>{[item.unit, ...(item.alternateUnits ?? []).map(entry => entry.unit)].join(", ")}</td><td className="nowrap">{money(item.price)} · {item.gst}%</td></> : <><td className="nowrap">{item.gstin || "Unregistered"}</td><td>{stateNames[item.state]}</td><td>{item.email || item.phone || "—"}</td></>}
          {isProduct && <td>{stock.isPending ? "Loading…" : stock.isError ? "Unavailable" : balances.has(item.id) ? <StockBalance {...balances.get(item.id)!} /> : "Untracked"}</td>}
          <td><Button variant="ghost" size="icon" aria-label={"Edit " + item.name} onClick={() => edit(item.id, item.name)}><Pencil size={16} /></Button></td>
        </tr>)}</tbody></table></div> : <EmptyState title={"No " + view + (text ? " match this search" : " yet")} text={text ? "Try a name, GSTIN, SKU, or classification." : "Add a record to reuse it in your billing documents."} action={<Button variant="outline" onClick={() => { if (text) { setText(""); setPage(0); } else edit(); }}>{text ? "Clear search" : "Add " + labels[view]}</Button>} />}
      <Pagination page={page} total={result.data?.total ?? 0} size={registerPageSize} setPage={setPage} busy={busy} />
    </section>
  </div>;
}

type MasterProps = { company: Company; request: MasterRequest; save: (item: Party | Product, openingStock?: number) => Promise<void>; cancel: () => void; inWorkspace?: boolean };

export function MasterEditor(props: MasterProps) {
  const record = useDirectoryRecord(props.request.view, props.request.id);
  const Title = props.inWorkspace ? "h2" : DialogTitle;
  const Description = props.inWorkspace ? "p" : DialogDescription;
  if (props.request.id && (record.isPending || record.isError || !record.data)) {
    return <header className="dialog-heading"><div><Title>{record.isPending ? "Loading record" : "Record unavailable"}</Title>
      <Description>{record.error?.message ?? (record.isPending ? "Opening details from the directory." : "This record could not be found in the current workspace.")}</Description></div></header>;
  }
  return <MasterFields {...props} item={record.data ?? undefined} />;
}

function MasterFields({ company, request, item, save, cancel, inWorkspace }: MasterProps & { item?: Party | Product }) {
  const { view, id, quick } = request;
  const product = item && "sku" in item ? item : undefined;
  const party = item && "role" in item ? item : undefined;
  const conversionsOnly = !!quick && !!id && !!product;
  const showDescription = !conversionsOnly || !product.description?.trim();
  const [state, setState] = useState(party?.state ?? company.state);
  const [base, setBase] = useState(product?.unit ?? "pcs");
  const [trackStock, setTrackStock] = useState(!id && view === "products");
  const [units, setUnits] = useState(() => (product?.alternateUnits ?? []).map((unit, index) => ({ ...unit, factor: String(unit.factor), key: String(index) })));
  const [error, setError] = useState("");
  const [descriptionError, setDescriptionError] = useState(false);
  const descriptionErrorId = useId();
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const recordId = useRef(request.id);
  const Icon = icons[view];
  const label = quick && view === "products" ? "item" : labels[view];
  const Title = inWorkspace ? "h2" : DialogTitle;
  const Description = inWorkspace ? "p" : DialogDescription;

  function chooseBase(unit: string) {
    setBase(unit);
    if (!id && ["hour", "day", "job", "service"].includes(unit)) setTrackStock(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const fields = new FormData(event.currentTarget);
    const read = (key: string) => String(fields.get(key) ?? "").trim();
    const name = conversionsOnly ? product.name : read("name");
    if (!name) return setError("Enter a name.");
    const description = showDescription ? read("description") : product.description;
    if (view === "products" && !description) {
      setDescriptionError(true);
      event.currentTarget.querySelector<HTMLTextAreaElement>('textarea[name="description"]')?.focus();
      return;
    }
    recordId.current ??= crypto.randomUUID();
    const savedId = recordId.current;
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      if (view === "products") {
        const unit = base.trim();
        const alternateUnits = units.map(item => ({ unit: item.unit.trim(), factor: Number(item.factor) }));
        if (!unit || alternateUnits.some(entry => !entry.unit || !Number.isFinite(entry.factor) || entry.factor <= 0)) {
          return setError("Choose each billing unit and enter how much of the stock unit it contains.");
        }
        const unitNames = [unit, ...alternateUnits.map(entry => entry.unit)].map(billingUnitKey);
        if (new Set(unitNames).size !== unitNames.length) return setError("Use each unit only once.");
        const classifications: Classifications = { ...product?.classifications };
        for (const key of Object.keys(classificationFields) as (keyof Classifications)[]) {
          if (!fields.has(key)) continue;
          const value = read(key);
          if (value) classifications[key] = value;
          else delete classifications[key];
        }
        const openingStock = trackStock ? Number(read("opening")) : undefined;
        await save({ id: savedId, name, description, sku: conversionsOnly ? product.sku : read("sku"), hsn: conversionsOnly ? product.hsn : read("hsn"),
          unit, price: conversionsOnly ? product.price : Number(read("price")), gst: conversionsOnly ? product.gst : Number(read("gst")),
          alternateUnits, classifications }, openingStock);
      } else {
        const gstin = read("gstin").toUpperCase();
        if (gstin && !gstin.startsWith(state)) return setError("Choose the state that matches the GSTIN prefix.");
        await save({
          id: savedId, name, gstin, state, role: view === "customers" ? "customer" : "supplier",
          address: read("address"), shippingAddress: fields.has("shippingAddress") ? read("shippingAddress") : party?.shippingAddress ?? "",
          phone: fields.has("phone") ? read("phone") : party?.phone ?? "", email: fields.has("email") ? read("email") : party?.email ?? "",
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this record.");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <>
    <header className="dialog-heading"><span className="kind-icon tone-lime"><Icon size={19} /></span><div>
      <Title>{conversionsOnly ? "Unit Conversion" : (id ? "Edit " : "Add ") + label}</Title>
      <Description>{conversionsOnly ? product.name : quick ? "Save this to your directory and use it on the current bill." : view === "products"
        ? "Set the price, stock unit, and other billing units." : "Save details for future documents."}</Description></div></header>
    {product && !quick && <ProductStock product={product} />}
    <form onSubmit={submit}><fieldset className="master-fields" disabled={pending}>
      {!conversionsOnly && <label className="field span-2">Name<input required autoFocus name="name" maxLength={120} defaultValue={item?.name ?? quick?.name?.slice(0, 120)} /></label>}
      {view === "products" ? <>
        {showDescription && <label className="field span-2">Description<textarea required name="description" rows={2} maxLength={1000} defaultValue={product?.description}
          aria-invalid={descriptionError || undefined} aria-describedby={descriptionError ? descriptionErrorId : undefined}
          onChange={() => setDescriptionError(false)} />
          {descriptionError && <small className="form-error" id={descriptionErrorId} role="alert">Enter an item description.</small>}</label>}
        {!conversionsOnly && <><label className="field">Stock unit<UnitField label="Stock unit" value={base} onChange={chooseBase} /></label>
        <label className="field">Price per {base} (₹)<input required name="price" type="number" step=".01" min="0" max="999999999" defaultValue={product?.price} /></label>
        <label className="field">GST rate (%)<input required name="gst" type="number" step=".01" min="0" max="100" defaultValue={product?.gst} /></label>
        <label className="field">SKU<input name="sku" maxLength={30} defaultValue={product?.sku} /></label>
        <label className="field">HSN / SAC<input name="hsn" maxLength={12} defaultValue={product?.hsn} /></label></>}
        {!id && <section className="unit-master span-2">
          <label className="stock-toggle"><input type="checkbox" checked={trackStock} onChange={event => setTrackStock(event.target.checked)} /> Track stock</label>
          {trackStock && <label className="field">Opening stock ({base})<input name="opening" type="number" min="0" max="999999999" step=".000000001" required
            defaultValue={quick ? quick.openingStock : "0"} /><small>{quick?.openingStock === "0" ? "Count on hand before this purchase. The purchase will add to this amount." : "Enter the quantity you have on hand. If you have none, enter 0."}</small></label>}
        </section>}
        {!quick && <section className="product-classifications span-2"><h3>Classifications</h3><div>
          {(Object.entries(classificationFields) as [keyof Classifications, string][]).map(([key, label]) => <label className="field" key={key}>{label}<input name={key} maxLength={80} defaultValue={product?.classifications?.[key]} /></label>)}
        </div></section>}
        <section className="unit-master span-2"><div className="line-heading">{!conversionsOnly && <h3>Unit Conversion</h3>}<Button variant="outline" size="sm" type="button" onClick={() => setUnits([...units, { key: crypto.randomUUID(), unit: "", factor: "" }])}><Plus size={15} /> Add billing unit</Button></div>
          <p>Stock stays in {base}. Add another unit if you buy or sell this item differently. For example, if 1 onion weighs 0.12 kg, enter 0.12 for 1 piece.</p>
          {units.map((entry, index) => <div className="unit-master-row" key={entry.key}>
            <label className="field">Billing unit<UnitField label={"Billing unit " + (index + 1)} value={entry.unit} exclude={[base, ...units.filter((_, i) => i !== index).map(unit => unit.unit)].map(billingUnitKey)}
              onChange={value => setUnits(units.map((unit, i) => i === index ? { ...unit, unit: value } : unit))} /></label>
            <label className="field">{base} per {entry.unit === "pcs" ? "piece" : entry.unit || "billing unit"}<input required type="number" min=".000001" max="999999999" step=".000001" value={entry.factor} onChange={event => setUnits(units.map((unit, i) => i === index ? { ...unit, factor: event.target.value } : unit))} /></label>
            <Button type="button" variant="ghost" size="icon" aria-label={"Remove billing unit " + (index + 1)} onClick={() => setUnits(units.filter((_, i) => i !== index))}><Trash2 size={16} /></Button>
            {entry.unit && Number(entry.factor) > 0 && <p className="unit-equivalence">1 {entry.unit === "pcs" ? "pc" : entry.unit} = {formatQuantity(Number(entry.factor))} {base}</p>}
          </div>)}
        </section>
      </> : <>
        <label className="field">State<StateField value={state} onChange={setState} /></label>
        <label className="field">GSTIN<input name="gstin" pattern="[0-9A-Za-z]{15}" title="Enter the 15-character GSTIN" maxLength={15} defaultValue={party?.gstin} placeholder="Optional" /></label>
        {!quick && <><label className="field">Email<input type="email" name="email" defaultValue={party?.email} /></label>
        <label className="field">Phone<input type="tel" name="phone" defaultValue={party?.phone} /></label></>}
        <label className="field span-2">Billing address<textarea name="address" defaultValue={party?.address} maxLength={1000} rows={3} /></label>
        {!quick && view === "customers" && <label className="field span-2">Shipping address<textarea name="shippingAddress" defaultValue={party?.shippingAddress} maxLength={1000} rows={2} placeholder="Optional, if different from billing" /></label>}
      </>}
    </fieldset><footer className="dialog-footer">{error && <p role="alert" className="form-error">{error}</p>}<Button variant="outline" type="button" onClick={cancel} disabled={pending}>Cancel</Button>
      <Button type="submit" disabled={pending}><Save size={16} /> {pending ? "Saving…" : conversionsOnly ? "Save conversions" : quick ? "Save and use " + label : "Save " + label}</Button></footer></form>
  </>;
}
function ProductStock({ product }: { product: Product }) {
  const stock = useStock([product.id]);
  const countStock = useCountStock();
  const balance = stock.data?.[0];
  const [count, setCount] = useState<{ id: string; revision: number; quantity: string; reason: string } | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [message, setMessage] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const submitting = useRef(false);
  const history = useStockHistory(product.id, showHistory && !!balance);

  async function submitCount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!count || submitting.current) return;
    submitting.current = true;
    setMessage("");
    try {
      await countStock.mutateAsync({ productId: product.id, countId: count.id, revision: count.revision,
        quantity: Number(count.quantity), reason: count.reason.trim() });
      setCount(null);
      setUncertain(false);
      setMessage("Stock count saved.");
    } catch (cause) {
      setUncertain(cause instanceof BillingConnectionError);
      setMessage(cause instanceof Error ? cause.message : "Could not save the stock count.");
    } finally {
      submitting.current = false;
    }
  }

  return <section className="editor-section">
    <h3>Stock on hand</h3>
    {stock.isPending ? <p>Loading stock…</p> : stock.isError ? <Button type="button" variant="outline" size="sm" onClick={() => void stock.refetch()}>Retry loading stock</Button>
      : <p>{balance ? <><StockBalance {...balance} />{balance.quantity >= 0 && " available"}</> : "Stock tracking is off. Record a physical count to turn it on."}</p>}
    {count ? <form onSubmit={submitCount}>
      <div className="editor-fields">
        <label className="field">Count in {balance?.unit ?? product.unit}<input type="number" min="0" max="999999999" step=".000000001" required
          readOnly={uncertain || countStock.isPending} value={count.quantity} onChange={event => setCount({ ...count, quantity: event.target.value })} /></label>
        <label className="field">Reason<input required maxLength={120} value={count.reason}
          readOnly={uncertain || countStock.isPending} onChange={event => setCount({ ...count, reason: event.target.value })} /></label>
      </div>
      <Button type="submit" size="sm" disabled={countStock.isPending || !count.reason.trim()}>{countStock.isPending ? "Saving…" : uncertain ? "Retry count" : "Save count"}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={countStock.isPending} onClick={() => { setCount(null); setUncertain(false); setMessage(""); void stock.refetch(); }}>Reload balance</Button>
    </form> : stock.isSuccess && <Button type="button" size="sm" variant="outline" onClick={() => {
      setMessage("");
      setCount({ id: crypto.randomUUID(), revision: balance?.revision ?? 0, quantity: "", reason: balance ? "" : "Opening count" });
    }}>{balance ? "Record physical count" : "Start tracking stock"}</Button>}
    {message && <p role="status">{message}</p>}
    {balance && <details className="repeat-items" onToggle={event => setShowHistory(event.currentTarget.open)}>
      <summary>Recent stock changes</summary>
      {showHistory && (history.isPending ? <p>Loading stock history…</p> : history.isError
        ? <Button type="button" variant="outline" size="sm" onClick={() => void history.refetch()}>Retry stock history</Button>
        : <ul>{history.data.map(event => <li key={event.revision}>
          {event.reason ?? event.document?.number ?? "Billing document"} · {event.change > 0 ? "+" : ""}{event.change} {balance.unit} · Balance {event.balance}
        </li>)}</ul>)}
    </details>}
  </section>;
}

export function Settings({ company, save }: { company: Company; save: (company: Company) => Promise<void> }) {
  const [state, setState] = useState(company.state);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name")).trim();
    const gstin = String(fields.get("gstin")).trim().toUpperCase();
    if (!name) return setError("Enter the business name.");
    if (gstin && !gstin.startsWith(state)) return setError("Choose the state that matches the GSTIN prefix.");
    setError("");
    setPending(true);
    try {
      await save({ name, gstin, state, address: String(fields.get("address")).trim() });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the workspace settings.");
    } finally {
      setPending(false);
    }
  }

  return <div className="page-enter">
    <header className="page-heading"><div><div className="page-kicker"><i /> WORKSPACE</div><h1>Settings<span>.</span></h1><p>Set the business details used on new billing documents.</p></div></header>
    <section className="panel settings-panel"><header className="panel-header"><div className="heading-icon"><span className="kind-icon tone-lime"><Building2 size={19} /></span><div><h2>Business profile</h2><p>Billing and GST information</p></div></div></header>
      <form onSubmit={submit}><div className="master-fields">
        <label className="field span-2">Business name<input name="name" required maxLength={120} defaultValue={company.name}/></label>
        <label className="field">State<StateField value={state} onChange={setState} /></label>
        <label className="field">GSTIN<input name="gstin" pattern="[0-9A-Za-z]{15}" title="Enter the 15-character GSTIN" maxLength={15} defaultValue={company.gstin} /></label>
        <label className="field span-2">Address<textarea name="address" rows={3} defaultValue={company.address} /></label>
      </div><footer className="dialog-footer">{error && <p role="alert" className="form-error">{error}</p>}<Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save business profile"} <ArrowRight size={16} /></Button></footer></form>
    </section>
  </div>;
}

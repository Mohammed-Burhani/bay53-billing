"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Building2, Package, Pencil, Plus, Save, Search, Trash2, Truck, UsersRound } from "lucide-react";
import { classificationFields, classificationLabel, money, stateNames, type Classifications, type Company, type Party, type Product } from "@/lib/billing";
import { registerPageSize, useDirectoryPage, useDirectoryRecord, useLookupQuery, type DirectoryType } from "@/lib/billing-queries";
import { EmptyState, viewNames } from "./billing-ui";
import { Pagination } from "./billing-lookup";
import { StateField } from "./document-editor";
import { Button } from "./ui/button";
import { DialogDescription, DialogTitle } from "./ui/dialog";

export type DirectoryView = DirectoryType;
const labels = { customers: "customer", suppliers: "supplier", products: "product" } as const;
const icons = { customers: UsersRound, suppliers: Truck, products: Package };
export type MasterRequest = { view: DirectoryView; id?: string };

export function Directory({ view, edit }: { view: DirectoryView; edit: (id?: string) => void }) {
  const [text, setText] = useState("");
  const [page, setPage] = useState(0);
  const query = useLookupQuery(text);
  const result = useDirectoryPage<Party | Product>(view, query, page);
  const rows = result.data?.rows ?? [];
  const isProduct = view === "products";
  const Icon = icons[view];
  const busy = result.isPending || result.isPlaceholderData;

  return <div className="page-enter">
    <header className="page-heading"><div><div className="page-kicker"><i /> DIRECTORY</div><h1>{viewNames[view]}<span>.</span></h1><p>{isProduct ? "Manage SKUs, classifications, prices, and billing units." : "Save billing addresses, contact details, and GST information."}</p></div><Button onClick={() => edit()}><Plus size={17} /> Add {labels[view]}</Button></header>
    <section className="panel" aria-busy={busy}><header className="list-toolbar"><label className="list-search"><Search size={17} />
      <input type="search" aria-label={"Find " + view} placeholder={isProduct ? "Name, SKU, brand, size, or color" : "Name, GSTIN, address, email, or phone"} value={text} onChange={event => { setText(event.target.value); setPage(0); }} />
    </label><span className="result-count">{result.data?.total ?? 0} {view}</span></header>
      {result.isError ? <p className="empty-line form-error" role="alert">{result.error.message}</p> : result.isPending ? <p className="empty-line">Loading {view}…</p> :
        rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Name</th><th>{isProduct ? "SKU / HSN" : "GSTIN"}</th><th>{isProduct ? "Billing units" : "State"}</th><th>{isProduct ? "Base rate / GST" : "Contact"}</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{rows.map(item => <tr key={item.id}>
          <td><button type="button" className="doc-link" onClick={() => edit(item.id)}><span className="kind-icon tone-lime"><Icon size={17} /></span><span><b>{item.name}</b>{"sku" in item && classificationLabel(item) && <small>{classificationLabel(item)}</small>}</span></button></td>
          {"sku" in item ? <><td>{item.sku || "—"}{item.hsn && <small className="block">HSN {item.hsn}</small>}</td><td>{item.unit}{item.alternateUnits?.length ? " + " + item.alternateUnits.length : ""}</td><td className="nowrap">{money(item.price)} · {item.gst}%</td></> : <><td className="nowrap">{item.gstin || "Unregistered"}</td><td>{stateNames[item.state]}</td><td>{item.email || item.phone || "—"}</td></>}
          <td><Button variant="ghost" size="icon" aria-label={"Edit " + item.name} onClick={() => edit(item.id)}><Pencil size={16} /></Button></td>
        </tr>)}</tbody></table></div> : <EmptyState title={"No " + view + (text ? " match this search" : " yet")} text={text ? "Try a name, GSTIN, SKU, or classification." : "Add a record to reuse it in your billing documents."} action={<Button variant="outline" onClick={() => { if (text) { setText(""); setPage(0); } else edit(); }}>{text ? "Clear search" : "Add " + labels[view]}</Button>} />}
      <Pagination page={page} total={result.data?.total ?? 0} size={registerPageSize} setPage={setPage} busy={busy} />
    </section>
  </div>;
}

type MasterProps = { company: Company; request: MasterRequest; save: (item: Party | Product) => Promise<void>; cancel: () => void };

export function MasterEditor(props: MasterProps) {
  const record = useDirectoryRecord(props.request.view, props.request.id);
  if (props.request.id && (record.isPending || record.isError || !record.data)) {
    return <header className="dialog-heading"><div><DialogTitle>{record.isPending ? "Loading record" : "Record unavailable"}</DialogTitle>
      <DialogDescription>{record.error?.message ?? (record.isPending ? "Opening details from the directory." : "This record could not be found in the current workspace.")}</DialogDescription></div></header>;
  }
  return <MasterFields {...props} item={record.data ?? undefined} />;
}

function MasterFields({ company, request, item, save, cancel }: MasterProps & { item?: Party | Product }) {
  const { view, id } = request;
  const product = item && "sku" in item ? item : undefined;
  const party = item && "role" in item ? item : undefined;
  const [state, setState] = useState(party?.state ?? company.state);
  const [base, setBase] = useState(product?.unit ?? "pcs");
  const [units, setUnits] = useState(() => (product?.alternateUnits ?? []).map((unit, index) => ({ ...unit, factor: String(unit.factor), key: String(index) })));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const Icon = icons[view];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const read = (key: string) => String(fields.get(key) ?? "").trim();
    const name = read("name");
    if (!name) return setError("Enter a name.");
    const recordId = request.id ?? crypto.randomUUID();
    setPending(true);
    setError("");
    try {
      if (view === "products") {
        const unit = base.trim();
        const alternateUnits = units.map(item => ({ unit: item.unit.trim(), factor: Number(item.factor) }));
        if (!unit || alternateUnits.some(entry => !entry.unit || !Number.isFinite(entry.factor) || entry.factor <= 0)) {
          return setError("Give each unit a name and a conversion greater than zero.");
        }
        const unitNames = [unit, ...alternateUnits.map(entry => entry.unit)].map(value => value.toLowerCase());
        if (new Set(unitNames).size !== unitNames.length) return setError("Use a different name for each billing unit.");
        const classifications: Classifications = {};
        for (const key of Object.keys(classificationFields) as (keyof Classifications)[]) {
          const value = read(key);
          if (value) classifications[key] = value;
        }
        await save({ id: recordId, name, sku: read("sku"), hsn: read("hsn"), unit, price: Number(read("price")), gst: Number(read("gst")), alternateUnits, classifications });
      } else {
        const gstin = read("gstin").toUpperCase();
        if (gstin && !gstin.startsWith(state)) return setError("Choose the state that matches the GSTIN prefix.");
        await save({
          id: recordId, name, gstin, state, role: view === "customers" ? "customer" : "supplier",
          address: read("address"), shippingAddress: read("shippingAddress"), phone: read("phone"), email: read("email"),
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this record.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <header className="dialog-heading"><span className="kind-icon tone-lime"><Icon size={19} /></span><div><DialogTitle>{id ? "Edit " : "Add "}{labels[view]}</DialogTitle>
      <DialogDescription>{view === "products" ? "Set the base rate, classifications, and alternate units." : "Save details for future documents."}</DialogDescription></div></header>
    <form onSubmit={submit}><fieldset className="master-fields" disabled={pending}>
      <label className="field span-2">Name<input required autoFocus name="name" maxLength={120} defaultValue={item?.name} /></label>
      {view === "products" ? <>
        <label className="field">SKU<input name="sku" maxLength={30} defaultValue={product?.sku} /></label>
        <label className="field">HSN / SAC<input name="hsn" maxLength={12} defaultValue={product?.hsn} /></label>
        <label className="field">Base rate (₹)<input required name="price" type="number" step=".01" min="0" max="999999999" defaultValue={product?.price ?? 0} /></label>
        <label className="field">GST rate (%)<input required name="gst" type="number" step=".01" min="0" max="100" defaultValue={product?.gst ?? 18} /></label>
        <label className="field">Base unit<input required name="unit" value={base} onChange={event => setBase(event.target.value)} maxLength={25} placeholder="pcs, kg, meter…" /></label>
        <section className="product-classifications span-2"><h3>Classifications</h3><div>
          {(Object.entries(classificationFields) as [keyof Classifications, string][]).map(([key, label]) => <label className="field" key={key}>{label}<input name={key} maxLength={80} defaultValue={product?.classifications?.[key]} /></label>)}
        </div></section>
        <section className="unit-master span-2"><div className="line-heading"><h3>Alternate billing units</h3><Button variant="outline" size="sm" type="button" onClick={() => setUnits([...units, { key: crypto.randomUUID(), unit: "", factor: "" }])}><Plus size={15} /> Add unit</Button></div>
          <p>Set how many {base.trim() || "base units"} make up one alternate unit. Its rate is calculated from the base rate.</p>
          {units.map((entry, index) => <div className="unit-master-row" key={entry.key}>
            <label className="field">Unit<input required maxLength={25} placeholder="Box, case, pack…" value={entry.unit} onChange={event => setUnits(units.map((unit, i) => i === index ? { ...unit, unit: event.target.value } : unit))} /></label>
            <label className="field">{base.trim() || "Base units"} per unit<input required type="number" min=".000001" max="999999999" step=".000001" value={entry.factor} onChange={event => setUnits(units.map((unit, i) => i === index ? { ...unit, factor: event.target.value } : unit))} /></label>
            <Button type="button" variant="ghost" size="icon" aria-label={"Remove alternate unit " + (index + 1)} onClick={() => setUnits(units.filter((_, i) => i !== index))}><Trash2 size={16} /></Button>
          </div>)}
        </section>
      </> : <>
        <label className="field">State<StateField value={state} onChange={setState} /></label>
        <label className="field">GSTIN<input name="gstin" pattern="[0-9A-Za-z]{15}" title="Enter the 15-character GSTIN" maxLength={15} defaultValue={party?.gstin} placeholder="Optional" /></label>
        <label className="field">Email<input type="email" name="email" defaultValue={party?.email} /></label>
        <label className="field">Phone<input type="tel" name="phone" defaultValue={party?.phone} /></label>
        <label className="field span-2">Billing address<textarea name="address" defaultValue={party?.address} maxLength={1000} rows={3} /></label>
        {view === "customers" && <label className="field span-2">Shipping address<textarea name="shippingAddress" defaultValue={party?.shippingAddress} maxLength={1000} rows={2} placeholder="Optional, if different from billing" /></label>}
      </>}
    </fieldset><footer className="dialog-footer">{error && <p role="alert" className="form-error">{error}</p>}<Button variant="outline" type="button" onClick={cancel} disabled={pending}>Cancel</Button><Button type="submit" disabled={pending}><Save size={16} /> {pending ? "Saving…" : "Save " + labels[view]}</Button></footer></form>
  </>;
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

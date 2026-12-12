"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Building2, Package, Pencil, Plus, Save, Search, Truck, UsersRound } from "lucide-react";
import { matches, money, stateNames, type Company, type Party, type Product, type Workspace } from "@/lib/billing";
import { EmptyState, viewNames } from "./billing-ui";
import { StateField } from "./document-editor";
import { Button } from "./ui/button";
import { DialogDescription, DialogTitle } from "./ui/dialog";

export type DirectoryView = "customers" | "suppliers" | "products";
const labels = { customers: "customer", suppliers: "supplier", products: "product" } as const;
const icons = { customers: UsersRound, suppliers: Truck, products: Package };
export type MasterRequest = { view: DirectoryView; id?: string };

export function Directory({ workspace, view, edit }: { workspace: Workspace; view: DirectoryView; edit: (id?: string) => void }) {
  const [query, setQuery] = useState("");
  const isProduct = view === "products";
  const rows = isProduct
    ? workspace.products.filter(item => matches(query, item.name, item.sku, item.hsn))
    : workspace.parties.filter(item => item.role === labels[view] && matches(query, item.name, item.email, item.gstin, item.phone));
  const Icon = icons[view];

  return <div className="page-enter">
    <header className="page-heading"><div><div className="page-kicker"><i /> DIRECTORY</div><h1>{viewNames[view]}<span>.</span></h1><p>{isProduct ? "Reuse item names, rates, GST and HSN/SAC codes in any document." : "Save contact and GST details to fill new documents in seconds."}</p></div><Button onClick={() => edit()}><Plus size={17} /> Add {labels[view]}</Button></header>
    <section className="panel"><header className="list-toolbar"><label className="list-search"><Search size={17} /><input aria-label={"Find " + view} placeholder={"Find " + view} value={query} onChange={event => setQuery(event.target.value)} /></label><span className="result-count">{rows.length} {rows.length === 1 ? labels[view] : view}</span></header>
      {rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Name</th><th>{isProduct ? "SKU" : "GSTIN"}</th><th>{isProduct ? "HSN / SAC" : "State"}</th><th>{isProduct ? "Rate / GST" : "Contact"}</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{rows.map(item => <tr key={item.id}>
          <td><button type="button" className="doc-link" onClick={() => edit(item.id)}><span className="kind-icon tone-lime"><Icon size={17} /></span><b>{item.name}</b></button></td>
          {"sku" in item ? <><td>{item.sku || "—"}</td><td>{item.hsn || "—"}</td><td className="nowrap">{money(item.price)} · {item.gst}%</td></> : <><td className="nowrap">{item.gstin || "Unregistered"}</td><td>{stateNames[item.state]}</td><td>{item.email || item.phone || "—"}</td></>}
          <td><Button variant="ghost" size="icon" aria-label={"Edit " + item.name} onClick={() => edit(item.id)}><Pencil size={16} /></Button></td>
        </tr>)}</tbody></table></div> : <EmptyState title={"No " + view + (query ? " match this search" : " yet")} text={query ? "Try a name, GSTIN, or item code." : "Add a record to reuse it when creating a document."} action={<Button variant="outline" onClick={() => query ? setQuery("") : edit()}>{query ? "Clear search" : "Add " + labels[view]}</Button>} />}
    </section>
  </div>;
}

export function MasterEditor({ workspace, request, save, cancel }: { workspace: Workspace; request: MasterRequest; save: (item: Party | Product) => Promise<void>; cancel: () => void; }) {
  const { view, id } = request;
  const product = workspace.products.find(item => item.id === id);
  const party = workspace.parties.find(item => item.id === id);
  const [state, setState] = useState(party?.state ?? workspace.company.state);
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
    const id = request.id ?? crypto.randomUUID();
    setPending(true);
    setError("");
    try {
      if (view === "products") {
        const sku = read("sku");
        if (sku && workspace.products.some(item => item.id !== id && item.sku.toLowerCase() === sku.toLowerCase())) return setError("This SKU already exists.");
        await save({ id, name, sku, hsn: read("hsn"), unit: read("unit") || "pcs", price: Number(read("price")), gst: Number(read("gst")) });
      } else {
        const gstin = read("gstin").toUpperCase();
        if (gstin && !gstin.startsWith(state)) return setError("Choose the state that matches the GSTIN prefix.");
        await save({ id, name, gstin, state, role: view === "customers" ? "customer" : "supplier", address: read("address"), phone: read("phone"), email: read("email") });
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save this record.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <header className="dialog-heading"><span className="kind-icon tone-lime"><Icon size={19} /></span><div><DialogTitle>{id ? "Edit " : "Add "}{labels[view]}</DialogTitle><DialogDescription>Save details for use in future documents.</DialogDescription></div></header>
    <form onSubmit={submit}><div className="master-fields">
      <label className="field span-2">Name<input required autoFocus name="name" maxLength={120} defaultValue={product?.name ?? party?.name} /></label>
      {view === "products" ? <>
        <label className="field">SKU<input name="sku" maxLength={30} defaultValue={product?.sku} /></label>
        <label className="field">HSN / SAC<input name="hsn" maxLength={12} defaultValue={product?.hsn} /></label>
        <label className="field">Rate (₹)<input required name="price" type="number" step=".01" min="0" max="999999999" defaultValue={product?.price ?? 0} /></label>
        <label className="field">GST rate (%)<input required name="gst" type="number" step=".01" min="0" max="100" defaultValue={product?.gst ?? 18} /></label>
        <label className="field">Unit<input name="unit" defaultValue={product?.unit ?? "pcs"} maxLength={15} /></label>
      </> : <>
        <label className="field">State<StateField value={state} onChange={setState} /></label>
        <label className="field">GSTIN<input name="gstin" pattern="[0-9A-Za-z]{15}" title="Enter the 15-character GSTIN" maxLength={15} defaultValue={party?.gstin} placeholder="Optional" /></label>
        <label className="field">Email<input type="email" name="email" defaultValue={party?.email} /></label>
        <label className="field">Phone<input type="tel" name="phone" defaultValue={party?.phone} /></label>
        <label className="field span-2">Billing address<textarea name="address" defaultValue={party?.address} rows={2} /></label>
      </>}
    </div><footer className="dialog-footer">{error && <p role="alert" className="form-error">{error}</p>}<Button variant="outline" type="button" onClick={cancel}>Cancel</Button><Button type="submit" disabled={pending}><Save size={16} /> {pending ? "Saving…" : "Save " + labels[view]}</Button></footer></form>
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

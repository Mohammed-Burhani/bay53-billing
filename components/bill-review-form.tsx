"use client";

import { useState, type ReactNode } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import {
  billCounterparty, companyConflict, addressConflict, itemDifferences, partyFromBill, productFromBill,
  type BillLineReview, type BillReview,
} from "@/lib/bill-review";
import {
  billingUnits, importedBillNumber, isInward, kinds, partyRole, returnKinds, type BillingDocument, type Company, type Kind,
} from "@/lib/billing";
import { emptyBillCharge, emptyBillLine, type BillItem, type BillParty, type ExtractedBill } from "@/lib/bill-extraction";
import { Button } from "./ui/button";
import { PartyLookup, ProductLookup, SourceLookup } from "./billing-lookup";
import { InvoicePaymentFields } from "./invoice-payment";
import { StateField } from "./billing-fields";

function Field({ label, value, change, type = "text", max = 120 }: {
  label: string; value: string; change: (value: string) => void; type?: string; max?: number;
}) {
  return <label className="field">{label}<input type={type} maxLength={max} value={value}
    inputMode={type === "text" && /(?:amount|rate|GST %|SGST|CGST|IGST|UTGST|quantity|taxable|round-off|factor|discount|total)/i.test(label) ? "decimal" : undefined}
    onChange={event => change(event.target.value)} /></label>;
}

function Address({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <label className="field bill-span">{label}<textarea rows={2} maxLength={1000} value={value}
    onChange={event => change(event.target.value)} /></label>;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="bill-review-group"><h3>{title}</h3>{children}</section>;
}

function PartyFields({ value, change }: { value: BillParty; change: (value: BillParty) => void }) {
  const field = (key: keyof BillParty, label: string) => <Field label={label} value={value[key]}
    change={next => change({ ...value, [key]: next })} />;
  return <div className="bill-fields">
    {field("name", "Printed party name")}{field("gstin", "Printed GSTIN")}
    <label className="field">Party state<StateField value={value.state} onChange={state => change({ ...value, state })} /></label>
    {field("pin", "PIN")}{field("email", "Email")}{field("phone", "Phone")}
    <Address label="Billing address to use" value={value.address} change={address => change({ ...value, address })} />
    <Address label="Shipping address" value={value.shippingAddress} change={shippingAddress => change({ ...value, shippingAddress })} />
  </div>;
}

const itemFields: [keyof BillItem, string][] = [
  ["name", "Item name"], ["sku", "SKU"], ["quantity", "Quantity"], ["rate", "Unit rate (₹)"],
  ["gst", "GST %"], ["discount", "Discount %"], ["hsn", "HSN / SAC"], ["variant", "Variant"],
];
const itemAmounts: [keyof BillItem, string][] = [
  ["taxable", "Printed taxable amount"], ["tax", "Printed total tax"], ["cgst", "Printed CGST"], ["sgst", "Printed SGST"],
  ["utgst", "Printed UTGST"], ["igst", "Printed IGST"],
];

function ItemReview({ item, selection, source, changeItem, choose, remove, index, locked }: {
  item: BillItem; selection: BillLineReview; source?: BillingDocument; changeItem: (value: BillItem) => void;
  choose: (value: BillLineReview) => void; remove: () => void; index: number; locked: boolean;
}) {
  const [looking, setLooking] = useState(false);
  const product = selection.product?.create ? productFromBill(item, selection) : selection.product?.record;
  const differences = product && !selection.product?.create ? itemDifferences(product, item) : [];
  const editField = (key: keyof BillItem, label: string) => <Field key={key} label={label} value={item[key]} max={120}
    change={change => changeItem({ ...item, [key]: change })} />;
  return <section className="bill-line">
    <div className="bill-line-heading"><h4>Item {index + 1}{item.name ? " · " + item.name : ""}</h4>
      <Button type="button" variant="ghost" size="icon" aria-label={"Remove item " + (index + 1)} onClick={remove}><Trash2 size={16} /></Button></div>
    {source && <label className="field">Source line
      <select value={selection.sourceLineId ?? ""} onChange={event => choose({ ...selection, sourceLineId: event.target.value })}>
        <option value="">Select the corresponding line</option>
        {source.lines.map(line => <option key={line.id} value={line.id}>{line.name} · {line.quantity} {line.unit}</option>)}
      </select>
    </label>}
    {!locked && <div className="bill-match">
      <p>{product ? <><strong>{product.name || "New product"}</strong>{product.sku && " · " + product.sku}
        {" · " + (selection.product?.create ? "Create on confirmation" : "Selected from catalog")}</> :
        selection.custom ? "Untracked line" : "Choose a catalog match"}</p>
      <div className="bill-actions">
        <Button type="button" variant="outline" size="sm" onClick={() => setLooking(!looking)}><Search size={14} /> Find product</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => choose({ ...selection,
          product: { record: productFromBill(item, selection), create: true }, custom: false, reviewed: false })}>Approve new product</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => choose({ ...selection, product: undefined, custom: true, reviewed: false })}>Use untracked line</Button>
        {(product || selection.custom) && <Button type="button" variant="ghost" size="sm" onClick={() =>
          choose({ ...selection, product: undefined, custom: false, reviewed: false })}>Clear</Button>}
      </div>
      {looking && <ProductLookup select={record => { choose({ ...selection, product: { record }, custom: false, reviewed: false }); setLooking(false); }}
        close={() => setLooking(false)} />}
      {!!differences.length && <label className="bill-check"><input type="checkbox" checked={!!selection.reviewed}
        onChange={event => choose({ ...selection, reviewed: event.target.checked })} />
        Keep the printed details for this bill. Catalog differs in {differences.join(", ")}.</label>}
    </div>}
    <div className="bill-fields">
      {itemFields.map(([key, label]) => editField(key, label))}
      <label className="field">Billing unit<select aria-label={"Billing unit for item " + (index + 1)} value={item.unit}
        onChange={event => changeItem({ ...item, unit: event.target.value })}>
        <option value="">Select a unit</option>
        {item.unit && !billingUnits.some(([unit]) => unit === item.unit) && <option value={item.unit}>{item.unit} (printed)</option>}
        {billingUnits.map(([unit, label]) => <option key={unit} value={unit}>{label} ({unit})</option>)}
      </select></label>
      {selection.product?.create && <><label className="field">New product stock unit
        <select value={selection.stockUnit ?? ""} onChange={event => choose({ ...selection, stockUnit: event.target.value })}>
          <option value="">Same as billing unit</option>{billingUnits.map(([unit, label]) => <option key={unit} value={unit}>{label}</option>)}
        </select></label>
        {selection.stockUnit && selection.stockUnit !== item.unit && <Field label="Stock units per billing unit (factor)" value={selection.factor ?? ""}
          change={factor => choose({ ...selection, factor })} />}
      </>}
      <label className="field bill-span">Description<textarea rows={2} value={item.description} maxLength={1000}
        placeholder={item.name || "Enter a description"} onChange={event => changeItem({ ...item, description: event.target.value })} /></label>
    </div>
    <details><summary>Printed line amounts</summary><div className="bill-fields">
      {itemAmounts.map(([key, label]) => editField(key, label))}
    </div></details>
  </section>;
}

export function BillReviewForm({ review, company, kind, change }: {
  review: BillReview; company: Company; kind: Kind; change: (next: BillReview) => void;
}) {
  const [lookup, setLookup] = useState<"party" | "source" | null>(null);
  const { input, source } = review;
  const inward = isInward(kind);
  const party = billCounterparty(kind, input);
  const chosen = source?.party ?? review.party?.record;
  const conflict = chosen && (addressConflict(chosen, party) ||
    party.gstin && chosen.gstin !== party.gstin.replace(/\s/g, "").toUpperCase());
  const sourceRequired = returnKinds.includes(kind);
  const quantityReturn = kind === "salesReturn" || kind === "purchaseReturn";
  const field = (key: keyof Omit<ExtractedBill, "classification" | "lines" | "charges" | "seller" | "buyer" | "warnings">,
    label: string, type?: string, max?: number) =>
    <Field key={key} label={label} type={type} max={max} value={input[key]} change={value => change({ ...review, input: { ...input, [key]: value } })} />;
  const changeParty = (next: BillParty) => change({ ...review, acceptAddress: false,
    input: { ...input, [inward ? "seller" : "buyer"]: next } });
  const canLink = sourceRequired || kind === "sale" || kind === "invoice";
  return <>
    {input.warnings.length > 0 && <details className="bill-notes"><summary>Gemini review notes ({input.warnings.length})</summary>
      <ul>{input.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
    <Group title="Bill details">
      <div className="bill-fields">
        {field("number", "Printed bill number", "text", 60)}{field("date", "Issue date", "date")}
        {field("due", "Due date", "date")}{field("order", "PO / order reference")}{field("dueTerms", "Printed payment terms")}
        {field("currency", "Currency")}
        <label className="field">Place of supply<StateField value={quantityReturn && source ? source.place : input.place}
          onChange={place => change({ ...review, input: { ...input, place } })} /></label>
        <label className="field">GST in unit rates
          <select value={quantityReturn && source ? source.taxMode : input.taxMode} disabled={quantityReturn && !!source}
            onChange={event => change({ ...review, input: { ...input, taxMode: event.target.value } })}>
            <option value="">Choose from the bill</option><option value="exclusive">Add GST to rate</option><option value="inclusive">GST included</option>
          </select>
        </label>
      </div>
      {input.number && <p className="bill-subtle">Imported {kinds[kind].name.toLowerCase()} number <strong>{importedBillNumber(input.number)}</strong>. Bay53 assigns its own number when created.</p>}
      {canLink && <div className="bill-actions">
        <Button type="button" size="sm" variant="outline" onClick={() => setLookup(lookup === "source" ? null : "source")}>
          {source ? "Source " + source.number : sourceRequired ? "Select original document" : "Link an existing document"}
        </Button>
        {source && !sourceRequired && <Button type="button" variant="ghost" size="sm" onClick={() => change({ ...review, source: undefined,
          lines: review.lines.map(line => ({ ...line, sourceLineId: undefined })) })}>Clear source</Button>}
      </div>}
      {lookup === "source" && <SourceLookup target={kind} close={() => setLookup(null)} select={source => {
        change({ ...review, source, acceptAddress: false, lines: review.lines.map(line => ({ ...line, sourceLineId: undefined })) });
        setLookup(null);
      }} />}
    </Group>
    <Group title={inward ? "Supplier" : "Customer"}>
      {companyConflict(company, kind, input) && <label className="bill-check bill-notes"><input type="checkbox" checked={!!review.acceptCompany}
        onChange={event => change({ ...review, acceptCompany: event.target.checked })} />
        The bill lists {inward ? input.buyer.name || input.buyer.gstin : input.seller.name || input.seller.gstin}.
        Continue under {company.name}.</label>}
      <div className="bill-match">
        <p>{chosen ? <><strong>{review.party?.create && !source ? party.name || "New party" : chosen.name}</strong>
          {" · " + (source ? "From " + source.number : review.party?.create ? "Create on confirmation" : "Selected from directory")}
          {chosen.address && !review.party?.create && <small className="block">{chosen.address}</small>}</> : "Choose a directory match"}</p>
        {!source && <div className="bill-actions">
          <Button type="button" size="sm" variant="outline" onClick={() => setLookup(lookup === "party" ? null : "party")}><Search size={14} /> Find {partyRole(kind)}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => change({ ...review, acceptAddress: false,
            party: { create: true, record: partyFromBill(party, kind) } })}>Approve new {partyRole(kind)}</Button>
          {chosen && <Button type="button" size="sm" variant="ghost" onClick={() => change({ ...review, party: undefined,
            acceptAddress: false })}>Clear</Button>}
        </div>}
        {lookup === "party" && !source && <PartyLookup role={partyRole(kind)}
          select={record => { change({ ...review, party: { record }, acceptAddress: false }); setLookup(null); }} close={() => setLookup(null)} />}
        {conflict && (source || !review.party?.create) && <>
          <p className="bill-subtle">Directory address {chosen.address || "—"}. Printed address {party.address || "—"}.</p>
          {party.gstin && chosen.gstin !== party.gstin && <p className="bill-subtle">Directory GSTIN {chosen.gstin || "—"}. Printed GSTIN {party.gstin}.</p>}
          {chosen.address && <Button type="button" size="sm" variant="outline" onClick={() => changeParty({ ...party, address: chosen.address })}>Use directory billing address</Button>}
          <label className="bill-check"><input type="checkbox" checked={!!review.acceptAddress}
            onChange={event => change({ ...review, acceptAddress: event.target.checked })} /> Use this party with the billing address shown below.</label>
        </>}
      </div>
      <PartyFields value={party} change={changeParty} />
      <details><summary>{inward ? "Printed buyer" : "Printed seller"}</summary>
        <PartyFields value={inward ? input.buyer : input.seller} change={next => change({ ...review, acceptCompany: false,
          input: { ...input, [inward ? "buyer" : "seller"]: next } })} /></details>
    </Group>
    <Group title="Line items">
      {input.lines.map((item, index) => <ItemReview key={review.lines[index].id} item={item} selection={review.lines[index]}
        source={source} locked={quantityReturn && !!source} index={index}
        changeItem={next => change({ ...review, input: { ...input, lines: input.lines.map((row, i) => index === i ? next : row) },
          lines: review.lines.map((row, i) => index === i ? { ...row, reviewed: false } : row) })}
        choose={next => change({ ...review, lines: review.lines.map((row, i) => index === i ? next : row) })}
        remove={() => change({ ...review, input: { ...input, lines: input.lines.filter((_, i) => index !== i) },
          lines: review.lines.filter((_, i) => index !== i) })} />)}
      <Button type="button" size="sm" variant="outline" onClick={() => change({ ...review,
        input: { ...input, lines: [...input.lines, { ...emptyBillLine }] }, lines: [...review.lines, { id: crypto.randomUUID() }] })}><Plus size={15} /> Add line</Button>
    </Group>
    <Group title="Printed amounts">
      <div className="bill-fields">
        {field("total", "Printed grand total (₹)")}{field("roundOff", "Signed round-off (₹)")}
        {field("taxable", "Printed taxable amount")}{field("cgst", "Printed CGST")}
        {field("sgst", "Printed SGST")}{field("utgst", "Printed UTGST")}{field("igst", "Printed IGST")}
      </div>
      {input.charges.map((charge, index) => <div key={index} className="bill-fields bill-line">
        {(["name", "amount", "gst", "hsn"] as const).map((key, i) => <Field key={key} label={["Charge name", "Amount (₹)", "GST %", "HSN / SAC"][i]} value={charge[key]}
          change={value => change({ ...review, input: { ...input, charges: input.charges.map((row, n) => n === index ? { ...row, [key]: value } : row) } })} />)}
        <Button variant="ghost" size="sm" type="button" onClick={() => change({ ...review, input: {
          ...input, charges: input.charges.filter((_, n) => n !== index),
        } })}>Remove charge</Button>
      </div>)}
      <Button variant="outline" size="sm" type="button" onClick={() => change({ ...review,
        input: { ...input, charges: [...input.charges, { ...emptyBillCharge }] } })}><Plus size={15} /> Add charge</Button>
    </Group>
    {kind === "invoice" && <Group title="Payment">
      <p className="bill-subtle">{input.paymentEvidence || "The invoice will be unpaid unless you confirm a full payment."}</p>
      <label className="bill-check"><input type="checkbox" checked={!!review.paid} onChange={event => change({ ...review,
        paid: event.target.checked, payment: event.target.checked ? review.payment ?? {
          paidOn: input.paymentDate, paymentReference: input.paymentReference,
          paymentMode: (["cash", "bank", "cheque", "upi"] as const).find(mode => mode === input.paymentMode.toLowerCase()),
        } : undefined })} /> Confirm full payment</label>
      {review.paid && <div className="bill-fields"><InvoicePaymentFields date={input.date} payment={review.payment ?? {}} required={false}
        change={payment => change({ ...review, payment: { ...review.payment, ...payment } })} /></div>}
    </Group>}
    <Group title="Notes"><Address label="Document notes" value={input.notes}
      change={notes => change({ ...review, input: { ...input, notes } })} /></Group>
  </>;
}

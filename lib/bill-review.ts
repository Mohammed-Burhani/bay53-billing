import {
  billingUnitKey, billingUnits, dateKey, initialStatus, isInward, lineFromProduct, lineTotals, lineUnitOptions,
  paise, partyRole, paymentModes, returnKinds, stateNames, taxRegion, totals, withBillingUnit,
  type BillingDocument, type Company, type InvoicePayment, type Kind, type Line, type Party, type Product,
} from "./billing";
import { emptyBill, type BillItem, type BillParty, type ExtractedBill } from "./bill-extraction";

export type BillChoice<T> = { record: T; create?: boolean };
export type BillLineReview = {
  id: string; product?: BillChoice<Product>; custom?: boolean; reviewed?: boolean; sourceLineId?: string;
  stockUnit?: string; factor?: string;
};
export type BillReview = {
  input: ExtractedBill; party?: BillChoice<Party>; lines: BillLineReview[]; source?: BillingDocument;
  acceptCompany?: boolean; acceptAddress?: boolean; paid?: boolean; payment?: InvoicePayment;
};
export type BillImportRequest = {
  doc: BillingDocument;
  newParty?: Party;
  newProducts: Product[];
  expectedProducts: Product[];
  sourceRevision?: number;
  printed: Partial<Record<"total" | "taxable" | "cgst" | "sgst" | "utgst" | "igst", number>>;
};
export const billTotalFields = ["total", "taxable", "cgst", "sgst", "utgst", "igst"] as const;

export function billReview(input = emptyBill(), source?: BillingDocument): BillReview {
  return { input, source, lines: input.lines.map(() => ({ id: crypto.randomUUID() })) };
}

export const normalizedBillText = (value?: string) => (value ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const gstin = (value: string) => value.replace(/\s/g, "").toUpperCase();
const pinFrom = (value: string) => value.match(/\b[1-9][0-9]{5}\b/)?.[0] ?? "";
const units: ReadonlySet<string> = new Set(billingUnits.map(([value]) => value));
export const billCounterparty = (kind: Kind, input: ExtractedBill) => isInward(kind) ? input.seller : input.buyer;
const businessOnBill = (kind: Kind, input: ExtractedBill) => isInward(kind) ? input.buyer : input.seller;

export function billState(value: string, gst = "") {
  const code = value.trim();
  return stateNames[code] ? code : Object.entries(stateNames).find(([, name]) => normalizedBillText(name) === normalizedBillText(value))?.[0]
    ?? (stateNames[gst.slice(0, 2)] ? gst.slice(0, 2) : "");
}

export function billNumber(value: string) {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim())) return undefined;
  const number = Number(value);
  return Math.abs(number) <= 999_999_999 ? number : undefined;
}

export function partyFromBill(input: BillParty, kind: Kind, id = crypto.randomUUID()): Party {
  return { id, role: partyRole(kind), name: input.name.trim(), gstin: gstin(input.gstin),
    state: billState(input.state, input.gstin), address: input.address.trim(), shippingAddress: input.shippingAddress.trim(),
    email: input.email.trim(), phone: input.phone.trim() };
}

export function companyConflict(company: Company, kind: Kind, input: ExtractedBill) {
  const business = businessOnBill(kind, input);
  return !!(business.gstin && company.gstin
    ? gstin(business.gstin) !== gstin(company.gstin)
    : business.name && normalizedBillText(business.name) !== normalizedBillText(company.name));
}

export function addressConflict(party: Party, input: BillParty) {
  return !!(input.address && party.address && normalizedBillText(input.address) !== normalizedBillText(party.address) ||
    input.pin && pinFrom(party.address) && input.pin !== pinFrom(party.address));
}

export function compatibleParty(party: Party, input: BillParty, kind: Kind) {
  const proposed = partyFromBill(input, kind, party.id);
  if (party.role !== proposed.role || proposed.state && party.state !== proposed.state || addressConflict(party, input)) return false;
  if (proposed.gstin) return gstin(party.gstin) === proposed.gstin;
  return !!(proposed.name && proposed.address && party.address &&
    normalizedBillText(party.name) === normalizedBillText(proposed.name));
}

export function itemBillingUnit(product: Product, item: BillItem) {
  const wanted = billingUnitKey(item.unit);
  return lineUnitOptions(lineFromProduct(product, product.id)).find(unit => billingUnitKey(unit.unit) === wanted);
}

export function itemDifferences(product: Product, item: BillItem) {
  const option = itemBillingUnit(product, item);
  const rate = billNumber(item.rate);
  const gst = billNumber(item.gst);
  return [
    !option && "billing unit",
    option && rate !== undefined && paise(product.price * option.factor) !== paise(rate) && "unit rate",
    gst !== undefined && product.gst !== gst && "GST rate",
    item.hsn && normalizedBillText(item.hsn) !== normalizedBillText(product.hsn) && "HSN / SAC",
    item.sku && normalizedBillText(item.sku) !== normalizedBillText(product.sku) && "SKU",
    item.variant && normalizedBillText(item.variant) !== normalizedBillText(product.classifications?.size) && "variant",
  ].filter((value): value is string => !!value);
}

export function compatibleProduct(product: Product, item: BillItem) {
  if (itemDifferences(product, item).length) return false;
  if (item.sku) return !!product.sku && normalizedBillText(product.sku) === normalizedBillText(item.sku);
  return !!(item.name && item.hsn && item.unit && billNumber(item.rate) !== undefined && billNumber(item.gst) !== undefined &&
    normalizedBillText(product.name) === normalizedBillText(item.name));
}

export function productFromBill(item: BillItem, choice: BillLineReview): Product {
  const unit = billingUnitKey(item.unit);
  const base = billingUnitKey(choice.stockUnit || unit);
  const factor = base === unit ? 1 : billNumber(choice.factor ?? "") ?? 0;
  return {
    id: choice.id, name: item.name.trim(), description: item.description.trim() || item.name.trim(),
    sku: item.sku.trim(), hsn: item.hsn.trim(), unit: base,
    price: factor > 0 ? paise((billNumber(item.rate) ?? 0) / factor) / 100 : 0, gst: billNumber(item.gst) ?? 0,
    alternateUnits: base !== unit ? [{ unit, factor }] : [], classifications: item.variant ? { size: item.variant } : {},
  };
}

export function validBillDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function prepareBillImport(review: BillReview, company: Company, kind: Kind, documentId: string) {
  const { input, source } = review;
  const issues: string[] = [];
  const newProducts: Product[] = [];
  const expectedProducts = new Map<string, Product>();
  const printed: BillImportRequest["printed"] = {};
  const counterparty = billCounterparty(kind, input);
  const quantityReturn = kind === "salesReturn" || kind === "purchaseReturn";
  const picked = review.party?.record;
  const party = source?.party ?? picked ?? partyFromBill(counterparty, kind, "");
  const newParty = !source && review.party?.create ? partyFromBill(counterparty, kind, party.id) : undefined;
  const actualParty = newParty ?? party;
  const reference = input.number.trim();
  const place = quantityReturn && source ? source.place : billState(input.place);
  const taxMode = quantityReturn && source ? source.taxMode : input.taxMode === "inclusive" ? "inclusive" : "exclusive";
  if (input.classification !== "bill") issues.push("Choose a file containing one bill.");
  if (!reference || reference.length > 60) issues.push("What is the printed bill number? Use up to 60 characters.");
  if (!validBillDate(input.date)) issues.push("What is the printed issue date?");
  if (input.due && (!validBillDate(input.due) || input.due < input.date)) issues.push("Check the due date.");
  if (!/^(inr|₹)$/i.test(input.currency.trim())) issues.push("Confirm the bill is in INR.");
  if (!place) issues.push("Which state is the place of supply?");
  if (!quantityReturn && !["exclusive", "inclusive"].includes(input.taxMode)) issues.push("Do the printed rates include GST?");
  if (returnKinds.includes(kind) && !source) issues.push("Select the original document.");
  if (source && input.date < source.date) issues.push("The issue date must be on or after the source date.");
  if (!actualParty.id || !actualParty.name || actualParty.name.length > 120 || !stateNames[actualParty.state])
    issues.push("Select a party or approve a new party with a name and state.");
  if (newParty && !actualParty.gstin && !actualParty.address)
    issues.push("Enter a billing address or GSTIN for the new party.");
  if (actualParty.gstin && (!/^[\dA-Z]{15}$/.test(actualParty.gstin) || !actualParty.gstin.startsWith(actualParty.state)))
    issues.push("Check the selected party's GSTIN and state.");
  if (companyConflict(company, kind, input) && !review.acceptCompany) issues.push("Acknowledge the difference from the active business.");
  if (!newParty && actualParty.id && addressConflict(actualParty, counterparty) && !review.acceptAddress)
    issues.push("Confirm which billing address to use.");
  if (!newParty && counterparty.gstin && actualParty.id && gstin(counterparty.gstin) !== actualParty.gstin && !review.acceptAddress)
    issues.push("Confirm the selected party's different GSTIN.");
  if (!input.lines.length) issues.push("Add at least one bill line.");
  if (input.lines.length > 500 || input.charges.length > 30) issues.push("This bill exceeds the supported item or charge count.");
  if (input.order.length > 120 || input.notes.length > 4000 || counterparty.address.length > 1000 || counterparty.shippingAddress.length > 1000)
    issues.push("Shorten the PO, notes or address to fit the document.");

  const lines = input.lines.map((item, index): Line => {
    const selection = review.lines[index];
    const id = selection?.id ?? "missing-" + index;
    const label = "Item " + (index + 1);
    const quantity = billNumber(item.quantity);
    const price = billNumber(item.rate);
    const gst = billNumber(item.gst);
    const discount = item.discount === "" ? 0 : billNumber(item.discount);
    const unit = billingUnitKey(item.unit);
    if (!item.name.trim() || item.name.length > 120 || item.description.length > 1000 || item.hsn.length > 16 || item.sku.length > 30 || item.variant.length > 80)
      issues.push(label + " needs a valid name, description, SKU and HSN.");
    if (!quantity || quantity < 0.001 || Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 1e-6)
      issues.push(label + " needs a positive quantity with up to three decimals.");
    if (price === undefined || price < 0 || Math.abs(price * 100 - paise(price)) > 1e-5) issues.push(label + " needs an explicit unit rate in paise.");
    if (gst === undefined || gst < 0 || gst > 100) issues.push(label + " needs an explicit GST rate.");
    if (discount === undefined || discount < 0 || discount > 100) issues.push(label + " needs a discount percentage from 0 to 100.");
    if (!units.has(unit)) issues.push(label + " needs a supported billing unit.");
    const original = source?.lines.find(line => line.id === selection?.sourceLineId);
    if (source && !original) issues.push("Map " + label.toLowerCase() + " to a line on the source document.");
    if (quantityReturn && original) {
      if (price !== original.price || gst !== original.gst || discount !== original.discount || unit !== billingUnitKey(original.unit))
        issues.push(label + " must use the source line's unit, price, discount and GST.");
      return { ...original, id, sourceLineId: original.id, quantity: quantity ?? 0 };
    }
    const proposed = selection?.product?.create && selection ? productFromBill(item, selection) : undefined;
    let selected = proposed ?? selection?.product?.record;
    if (proposed) {
      if (!units.has(proposed.unit) || proposed.alternateUnits?.some(entry => entry.factor <= 0))
        issues.push(label + " needs a stock unit and an explicit positive conversion factor.");
      const repeated = newProducts.find(product => proposed.sku ?
        normalizedBillText(product.sku) === normalizedBillText(proposed.sku) :
        normalizedBillText(product.name) === normalizedBillText(proposed.name) && product.hsn === proposed.hsn &&
          normalizedBillText(product.classifications?.size) === normalizedBillText(proposed.classifications?.size));
      if (repeated) {
        if (!compatibleProduct(repeated, item)) issues.push(label + " conflicts with another approved new product.");
        else selected = repeated;
      } else newProducts.push(proposed);
    }
    if (selected && !proposed) {
      expectedProducts.set(selected.id, selected);
      const differences = itemDifferences(selected, item);
      if (differences.length && !selection?.reviewed)
        issues.push(label + " has a different " + differences.join(", ") + ". Review the catalog match.");
    }
    if (!selected && !selection?.custom) issues.push("Choose a catalog product, a new product or an untracked line for " + label.toLowerCase() + ".");
    const option = selected && itemBillingUnit(selected, item);
    if (selected && !option) issues.push(label + " needs a unit configured on the selected product.");
    const base = selected && option ? withBillingUnit(lineFromProduct(selected, id), option.unit) : null;
    return { ...base, id, productId: selected?.id ?? "", name: item.name.trim(),
      description: item.description.trim() || item.name.trim(), hsn: item.hsn.trim() || selected?.hsn || "",
      unit: option?.unit ?? unit, quantity: quantity ?? 0, price: price ?? 0, gst: gst ?? 0, discount: discount ?? 0,
      ...(base ? { basePrice: (price ?? 0) / (base.unitFactor ?? 1) } : {}),
      ...(source && original ? { sourceLineId: original.id } : {}),
    };
  });
  if (quantityReturn && new Set(lines.map(line => line.sourceLineId)).size < lines.length)
    issues.push("Map each return row to a different source line.");

  const charges = input.charges.map((charge, index) => {
    const amount = billNumber(charge.amount);
    const gst = billNumber(charge.gst);
    if (!charge.name.trim() || charge.name.length > 120 || charge.hsn.length > 16 || amount === undefined || amount < 0 ||
      gst === undefined || gst < 0 || gst > 100 || Math.abs(amount * 100 - paise(amount)) > 1e-5)
      issues.push("Charge " + (index + 1) + " needs a name, amount and GST rate.");
    return { name: charge.name.trim(), amount: amount ?? 0, gst: gst ?? 0, hsn: charge.hsn.trim() };
  });
  const roundOff = input.roundOff === "" ? 0 : billNumber(input.roundOff);
  if (roundOff === undefined || Math.abs(roundOff * 100 - paise(roundOff)) > 1e-5)
    issues.push("Enter the signed printed round-off in paise.");
  const payment = review.paid ? review.payment : undefined;
  if (review.paid && (kind !== "invoice" || !payment?.paymentMode || !Object.hasOwn(paymentModes, payment.paymentMode) ||
    !payment.paidOn || !validBillDate(payment.paidOn) || payment.paidOn < input.date || payment.paidOn > dateKey() ||
    (payment.paymentReference?.length ?? 0) > 120))
    issues.push("Confirm the full payment mode and a valid payment date.");
  const doc: BillingDocument = {
    id: documentId, kind, number: "", company: source?.company ?? company, party: actualParty,
    date: input.date, due: input.due, place, taxMode, reference, lines,
    status: review.paid ? "Paid" : kind === "quote" ? "Sent" : initialStatus(kind),
    sourceId: source?.id, notes: [input.notes, input.dueTerms].filter(Boolean).join("\n"),
    billingAddress: counterparty.address || actualParty.address,
    shippingAddress: counterparty.shippingAddress || actualParty.shippingAddress || "",
    billImport: { order: input.order.trim(), roundOff: roundOff ?? 0, charges }, ...payment,
  };
  const amounts = totals(doc);
  for (const key of billTotalFields) {
    if (!input[key] && key !== "total") continue;
    const value = billNumber(input[key]);
    if (value === undefined || value < 0 || Math.abs(value * 100 - paise(value)) > 1e-5) issues.push("Enter the printed " + key + " in paise.");
    else {
      printed[key] = value;
      if (paise(value) !== paise(amounts[key])) issues.push("The printed " + key + " differs from the calculated amount.");
    }
  }
  const components = ["taxable", "cgst", "sgst", "utgst", "igst", "tax"] as const;
  input.lines.forEach((item, index) => {
    const amount = lineTotals(lines[index], taxRegion(doc), place, taxMode);
    for (const key of components) {
      if (item[key] && (billNumber(item[key]) === undefined || paise(billNumber(item[key])!) !== paise(amount[key])))
        issues.push("Item " + (index + 1) + " has a printed " + key + " discrepancy.");
    }
  });
  return { request: { doc, newParty, newProducts, expectedProducts: [...expectedProducts.values()],
    sourceRevision: source?.revision, printed } satisfies BillImportRequest, amounts, issues };
}

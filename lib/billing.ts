export const kinds = {
  quote: { name: "Quotation", plural: "Quotations", prefix: "QT", tone: "blue" },
  sale: { name: "Sale", plural: "Sales", prefix: "SAL", tone: "lime" },
  invoice: { name: "Invoice", plural: "Invoices", prefix: "INV", tone: "lime" },
  purchase: { name: "Purchase", plural: "Purchases", prefix: "PUR", tone: "sand" },
  salesReturn: { name: "Sales return", plural: "Sales returns", prefix: "SR", tone: "rose" },
  purchaseReturn: { name: "Purchase return", plural: "Purchase returns", prefix: "PR", tone: "rose" },
  credit: { name: "Credit note", plural: "Credit notes", prefix: "CN", tone: "rose" },
  debit: { name: "Debit note", plural: "Debit notes", prefix: "DN", tone: "sand" },
} as const;

export type Kind = keyof typeof kinds;
export type Status = "Draft" | "Sent" | "Accepted" | "Unpaid" | "Paid" | "Completed" | "Recorded" | "Void";
export type PartyRole = "customer" | "supplier";
export type Party = { id: string; role: PartyRole; name: string; gstin: string; state: string; email: string; phone: string; address: string; shippingAddress?: string };
export const classificationFields = { category: "Category", brand: "Brand", size: "Size", color: "Color", material: "Material" } as const;
export type Classifications = Partial<Record<keyof typeof classificationFields, string>>;
export type UnitConversion = { unit: string; factor: number };
export const billingUnits = [
  ["pcs", "Pieces"], ["kg", "Kilograms"], ["g", "Grams"], ["mg", "Milligrams"], ["t", "Tonnes"],
  ["l", "Litres"], ["ml", "Millilitres"], ["m", "Metres"], ["cm", "Centimetres"], ["mm", "Millimetres"],
  ["ft", "Feet"], ["in", "Inches"], ["sq m", "Square metres"], ["sq ft", "Square feet"], ["cu m", "Cubic metres"],
  ["box", "Boxes"], ["pack", "Packs"], ["bag", "Bags"], ["bottle", "Bottles"], ["can", "Cans"],
  ["carton", "Cartons"], ["case", "Cases"], ["bundle", "Bundles"], ["bunch", "Bunches"], ["tray", "Trays"],
  ["dozen", "Dozens"], ["set", "Sets"], ["pair", "Pairs"], ["roll", "Rolls"], ["sheet", "Sheets"],
  ["pallet", "Pallets"], ["hour", "Hours"], ["day", "Days"], ["job", "Jobs"], ["service", "Services"],
] as const;

const unitAliases: Readonly<Record<string, string>> = {
  pc: "pcs", piece: "pcs", pieces: "pcs", nos: "pcs",
  kgs: "kg", kilogram: "kg", kilograms: "kg", grams: "g",
  litre: "l", litres: "l", liter: "l", liters: "l", ltr: "l", ltrs: "l",
  boxes: "box", packs: "pack", bottles: "bottle", bags: "bag",
};
export function billingUnitKey(unit: string) {
  const key = unit.trim().toLowerCase();
  return Object.hasOwn(unitAliases, key) ? unitAliases[key] : key;
}
export type Product = {
  id: string; name: string; sku: string; hsn: string; price: number; gst: number; unit: string;
  description?: string; classifications?: Classifications; alternateUnits?: UnitConversion[];
};
export type Line = {
  id: string; productId: string; name: string; hsn: string; unit: string; quantity: number; price: number; discount: number; gst: number;
  description?: string; gstUnconfirmed?: boolean; rateUnconfirmed?: boolean;
  sourceLineId?: string; sku?: string; classifications?: Classifications;
  baseUnit?: string; basePrice?: number; unitFactor?: number; alternateUnits?: UnitConversion[];
};
export type Company = { name: string; gstin: string; state: string; address: string };
export const paymentModes = { cash: "Cash", bank: "Bank", cheque: "Cheque", upi: "UPI" } as const;
export type InvoicePayment = { paidOn?: string; paymentMode?: keyof typeof paymentModes; paymentReference?: string };
export type BillCharge = { name: string; amount: number; gst: number; hsn: string };
export type BillImport = { order: string; charges: BillCharge[]; roundOff: number };
export type BillingDocument = InvoicePayment & {
  id: string; number: string; kind: Kind; party: Party; company: Company; date: string; due: string;
  revision?: number;
  status: Status; place: string; taxMode: "exclusive" | "inclusive"; lines: Line[];
  reference: string; sourceId?: string; sourceNumber?: string; notes: string;
  billingAddress?: string; shippingAddress?: string;
  billImport?: BillImport;
};
export type Workspace = { company: Company; parties: Party[]; products: Product[]; documents: BillingDocument[] };

export const stateNames: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
  "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

const unionTerritories = new Set(["04", "26", "31", "35", "38"]);
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 2 });
const shortCurrency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const quantityFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 9 });
export const money = (value: number) => currency.format(value);
export const wholeMoney = (value: number) => shortCurrency.format(value);
export const formatQuantity = (value: number) => quantityFormat.format(value);
export const stockQuantity = (line: Pick<Line, "quantity" | "unitFactor">) => line.quantity * (line.unitFactor ?? 1);

export function dateKey(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function shiftedDate(key: string, days: number) {
  const date = new Date(key + "T12:00:00");
  date.setDate(date.getDate() + days);
  return dateKey(date);
}

export function dateLabel(key: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) {
  return key ? new Intl.DateTimeFormat("en-IN", options).format(new Date(key + "T12:00:00")) : "—";
}

export function addMonths(key: string, offset: number) {
  const date = new Date(key.slice(0, 7) + "-01T12:00:00");
  date.setMonth(date.getMonth() + offset);
  return dateKey(date).slice(0, 7);
}

export const allKinds = Object.keys(kinds) as Kind[];
export const returnKinds: Kind[] = ["salesReturn", "purchaseReturn", "credit", "debit"];
export const isInward = (kind: Kind) => kind === "purchase" || kind === "purchaseReturn";
export const partyRole = (kind: Kind): PartyRole => isInward(kind) ? "supplier" : "customer";
export const posted = (doc: BillingDocument) => doc.status !== "Draft" && doc.status !== "Void";
export const statusOptions = (kind: Kind): Status[] => {
  if (kind === "quote") return ["Draft", "Sent", "Accepted", "Void"];
  if (kind === "invoice" || kind === "purchase") return ["Draft", "Unpaid", "Paid", "Void"];
  if (kind === "sale") return ["Draft", "Completed", "Void"];
  return ["Draft", "Recorded", "Void"];
};
export const initialStatus = (kind: Kind) => kind === "quote" ? "Draft" : statusOptions(kind)[1];

export function documentStatusOptions(doc: Pick<BillingDocument, "id" | "kind">, documents: readonly Pick<BillingDocument, "sourceId" | "status">[]) {
  const hasActiveLinks = documents.some(item => item.sourceId === doc.id && item.status !== "Void");
  return statusOptions(doc.kind).map(status => ({
    status,
    disabled: hasActiveLinks && (status === "Void" || (status === "Draft" && doc.kind !== "quote")),
  }));
}

export function registerStatusOptions(documentKinds: readonly Kind[]) {
  const order = ["Draft", "Sent", "Accepted", "Unpaid", "Overdue", "Paid", "Completed", "Recorded", "Converted", "Void"] as const;
  const available = new Set<typeof order[number]>(documentKinds.flatMap(statusOptions));
  if (available.has("Unpaid")) available.add("Overdue");
  if (documentKinds.some(kind => kind === "quote" || kind === "sale")) available.add("Converted");
  return order.filter(status => available.has(status));
}

export function isOverdue(doc: Pick<BillingDocument, "status" | "due">, today = dateKey()) {
  return doc.status === "Unpaid" && !!doc.due && doc.due < today;
}

export function lineFromProduct(product: Product, id: string = crypto.randomUUID()): Line {
  return {
    id, productId: product.id, name: product.name, description: product.description, hsn: product.hsn, sku: product.sku, unit: product.unit,
    quantity: 1, price: product.price, discount: 0, gst: product.gst, baseUnit: product.unit,
    basePrice: product.price, unitFactor: 1, alternateUnits: product.alternateUnits ?? [], classifications: product.classifications ?? {},
  };
}

export function lineUnitOptions(line: Line): UnitConversion[] {
  return [{ unit: line.baseUnit ?? line.unit, factor: 1 }, ...(line.alternateUnits ?? [])];
}

export function withBillingUnit(line: Line, unit: string): Line {
  const conversion = lineUnitOptions(line).find(option => option.unit === unit);
  if (!conversion) return line;
  const basePrice = line.basePrice ?? line.price / (line.unitFactor ?? 1);
  return { ...line, unit, unitFactor: conversion.factor, basePrice, price: Math.round((basePrice * conversion.factor + Number.EPSILON) * 100) / 100 };
}

export function classificationLabel(item: { classifications?: Classifications }) {
  return Object.keys(classificationFields).map(key => item.classifications?.[key as keyof Classifications]).filter(Boolean).join(" · ");
}

export function taxRegion(doc: Pick<BillingDocument, "kind" | "company" | "party" | "place">) {
  return isInward(doc.kind) ? doc.party.state : doc.company.state;
}

export function lineTotals(line: Line, supplyState: string, place: string, taxMode: BillingDocument["taxMode"]) {
  const discounted = Math.round(line.quantity * line.price * (1 - line.discount / 100) * 100 + 1e-7);
  const taxable = taxMode === "inclusive" ? Math.round(discounted / (1 + line.gst / 100) + 1e-7) : discounted;
  const tax = taxMode === "inclusive" ? discounted - taxable : Math.round(taxable * line.gst / 100 + 1e-7);
  const local = supplyState === place;
  const central = local ? Math.ceil(tax / 2) : 0;
  return {
    taxable: taxable / 100, tax: tax / 100, cgst: central / 100,
    sgst: local && !unionTerritories.has(place) ? (tax - central) / 100 : 0,
    utgst: local && unionTerritories.has(place) ? (tax - central) / 100 : 0,
    igst: local ? 0 : tax / 100, total: (taxable + tax) / 100,
  };
}

export function chargeLines(doc: Pick<BillingDocument, "billImport">): Line[] {
  return (doc.billImport?.charges ?? []).map((charge, index) => ({
    id: "charge-" + index, productId: "", name: charge.name, hsn: charge.hsn, unit: "service",
    quantity: 1, price: charge.amount, gst: charge.gst, discount: 0,
  }));
}

export function paise(amount: number) { return Math.round(amount * 100 + 1e-7); }

export function totals(doc: Pick<BillingDocument, "lines" | "kind" | "company" | "party" | "place" | "taxMode" | "billImport">) {
  return [...doc.lines, ...chargeLines(doc)].reduce((sum, line) => {
    const amount = lineTotals(line, taxRegion(doc), doc.place, doc.taxMode);
    return {
      taxable: sum.taxable + amount.taxable, tax: sum.tax + amount.tax,
      cgst: sum.cgst + amount.cgst, sgst: sum.sgst + amount.sgst, utgst: sum.utgst + amount.utgst,
      igst: sum.igst + amount.igst, total: sum.total + amount.total,
    };
  }, { taxable: 0, tax: 0, cgst: 0, sgst: 0, utgst: 0, igst: 0, total: doc.billImport?.roundOff ?? 0 });
}

export function importedBillNumber(reference: string) {
  return reference.match(/\/(\d+)$/)?.[1] ?? reference;
}

export function cashReceipt(doc: BillingDocument) {
  if (doc.kind !== "invoice" || doc.status !== "Paid" || doc.paymentMode !== "cash" || !doc.paidOn) return;
  return { number: "CR-" + doc.number, date: doc.paidOn, amount: totals(doc).total };
}

export function relatedDocuments(doc: BillingDocument, documents: BillingDocument[]) {
  return documents.filter(item => item.id === doc.sourceId || item.sourceId === doc.id);
}

export function convertedDocuments(doc: BillingDocument, documents: BillingDocument[]) {
  return documents.filter(item => item.sourceId === doc.id && item.status !== "Void" && (item.kind === "invoice" || item.kind === "sale"));
}

export function suggestedActions(doc: BillingDocument, documents: BillingDocument[]): Kind[] {
  if (doc.status === "Void") return [];
  if (doc.kind === "quote") return convertedDocuments(doc, documents).length ? [] : ["invoice", "sale"];
  if (!posted(doc)) return [];
  if (doc.kind === "sale") {
    if (convertedDocuments(doc, documents).length) return [];
    const returns = documents.some(item => item.sourceId === doc.id && item.kind === "salesReturn" && item.status !== "Void");
    return returns ? ["salesReturn"] : ["invoice", "salesReturn"];
  }
  if (doc.kind === "invoice") return ["salesReturn", "credit", "debit"];
  if (doc.kind === "purchase") return ["purchaseReturn"];
  return [];
}

export function remainingQuantity(source: BillingDocument, line: Line, documents: BillingDocument[], editingId?: string) {
  const returned = documents.filter(item =>
    item.sourceId === source.id && item.id !== editingId && item.status !== "Void" &&
    (item.kind === "salesReturn" || item.kind === "purchaseReturn"),
  ).flatMap(item => item.lines)
    .filter(item => item.sourceLineId === line.id)
    .reduce((sum, item) => sum + item.quantity, 0);
  return Math.max(0, Math.round((line.quantity - returned) * 1000) / 1000);
}

export function billableDocuments(documents: BillingDocument[]) {
  const invoicedSales = new Set(documents.filter(doc => doc.kind === "invoice" && doc.sourceId && posted(doc)).map(doc => doc.sourceId));
  return documents.filter(doc => posted(doc) && doc.kind !== "quote" && !(doc.kind === "sale" && invoicedSales.has(doc.id)));
}

export function crossPeriodSales(documents: BillingDocument[], month: string) {
  const sales = new Map(documents.filter(doc => doc.kind === "sale" && posted(doc)).map(doc => [doc.id, doc]));
  return documents.flatMap(invoice => {
    const sale = invoice.kind === "invoice" && posted(invoice) && invoice.sourceId ? sales.get(invoice.sourceId) : undefined;
    if (!sale) return [];
    const saleMonth = sale.date.slice(0, 7);
    const invoiceMonth = invoice.date.slice(0, 7);
    return saleMonth !== invoiceMonth && (saleMonth === month || invoiceMonth === month) ? [{ sale, invoice }] : [];
  });
}

export function recentPartyItems(doc: BillingDocument, workspace: Workspace) {
  const relevantKinds: Kind[] = doc.kind === "purchase" ? ["purchase"] : ["invoice", "sale"];
  const seen = new Set(doc.lines.map(line => line.productId));
  const products = new Map(workspace.products.map(product => [product.id, product]));
  const history = billableDocuments(workspace.documents)
    .filter(item => item.party.id === doc.party.id && item.id !== doc.id && item.date <= doc.date && relevantKinds.includes(item.kind))
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, "en-IN", { numeric: true }));
  const items: { product: Product; reference: string; price: number }[] = [];

  for (const record of history) {
    for (const line of record.lines) {
      const product = products.get(line.productId);
      if (!product || seen.has(product.id)) continue;
      const baseUnit = line.baseUnit ?? line.unit;
      if (baseUnit !== product.unit) continue;
      seen.add(product.id);
      const unitPrice = line.price / (line.unitFactor ?? 1);
      const beforeTax = record.taxMode === "inclusive" ? unitPrice / (1 + line.gst / 100) : unitPrice;
      const rate = doc.taxMode === "inclusive" ? beforeTax * (1 + product.gst / 100) : beforeTax;
      items.push({ product, reference: record.number, price: Math.round((rate + Number.EPSILON) * 100) / 100 });
      if (items.length === 3) return items;
    }
  }
  return items;
}

export function duplicateSupplierBill(doc: BillingDocument, documents: BillingDocument[]) {
  const clean = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const fiscalYear = (date: string) => Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0);
  const reference = clean(doc.reference);
  if (doc.kind !== "purchase" || !doc.party.id || !doc.date || !reference || doc.status === "Void") return undefined;
  return documents.find(item => item.kind === "purchase" && item.id !== doc.id && item.status !== "Void"
    && item.party.id === doc.party.id && fiscalYear(item.date) === fiscalYear(doc.date) && clean(item.reference) === reference);
}

export const direction = (kind: Kind) => ["salesReturn", "purchaseReturn", "credit"].includes(kind) ? -1 : 1;
export const matches = (query: string, ...values: string[]) => query.trim().toLowerCase().split(/\s+/).every(token => values.join(" ").toLowerCase().includes(token));

export function documentMatches(doc: BillingDocument, query: string) {
  return matches(query, doc.number, doc.reference, doc.party.name, doc.party.gstin, kinds[doc.kind].name, ...doc.lines.map(line => line.name));
}

export function downloadCsv(name: string, rows: (string | number)[][]) {
  const csv = rows.map(row => row.map(value => {
    let field = typeof value === "number" ? String(Math.round(value * 100) / 100) : value;
    if (typeof value === "string" && /^[\s]*[=+\-@]/.test(field)) field = "'" + field;
    return '"' + field.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

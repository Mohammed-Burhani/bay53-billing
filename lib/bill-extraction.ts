export const billMimeTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type BillMime = typeof billMimeTypes[number];
export const maxBillBytes = 10 * 1024 * 1024;
export const billFormatHelp = "Choose one JPEG, PNG, WebP or PDF up to 10 MB.";

export function billMime(data: Uint8Array): BillMime | undefined {
  const ascii = (start: number, end: number) => String.fromCharCode(...data.subarray(start, end));
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255) return "image/jpeg";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
}

export async function validateBillFile(file: Blob) {
  if (!file.size || file.size > maxBillBytes) throw new Error(billFormatHelp);
  const type = billMime(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (!type || (file.type && file.type !== type)) throw new Error("The file contents do not match a supported bill format.");
  return type;
}

export const emptyBillParty = {
  name: "", gstin: "", address: "", shippingAddress: "", state: "", pin: "", email: "", phone: "",
};
export const emptyBillLine = {
  name: "", description: "", sku: "", hsn: "", variant: "", unit: "", quantity: "", rate: "",
  discount: "", taxable: "", gst: "", cgst: "", sgst: "", utgst: "", igst: "", tax: "",
};
export const emptyBillCharge = { name: "", amount: "", gst: "", hsn: "" };
const emptyHeader = {
  number: "", date: "", due: "", dueTerms: "", order: "", place: "", taxMode: "", currency: "",
  paymentEvidence: "", paymentMode: "", paymentDate: "", paymentReference: "", notes: "",
  taxable: "", cgst: "", sgst: "", utgst: "", igst: "", roundOff: "", total: "",
};
export type BillParty = typeof emptyBillParty;
export type BillItem = typeof emptyBillLine;
export type BillChargeInput = typeof emptyBillCharge;
export type ExtractedBill = typeof emptyHeader & {
  classification: "bill" | "multiple" | "other";
  seller: BillParty;
  buyer: BillParty;
  lines: BillItem[];
  charges: BillChargeInput[];
  warnings: string[];
};

export function emptyBill(): ExtractedBill {
  return { ...emptyHeader, classification: "bill", seller: { ...emptyBillParty }, buyer: { ...emptyBillParty },
    lines: [], charges: [], warnings: [] };
}

const fields = (shape: object) => Object.fromEntries(Object.keys(shape).map(key => [key, { type: "string" }]));
const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties) });
const array = (items: object) => ({ type: "array", items });
export const billExtractionSchema = object({
  ...fields(emptyHeader), classification: { type: "string", enum: ["bill", "multiple", "other"] },
  seller: object(fields(emptyBillParty)), buyer: object(fields(emptyBillParty)),
  pages: array(object({ page: { type: "integer", minimum: 1 }, lines: array(object(fields(emptyBillLine))) })),
  charges: array(object(fields(emptyBillCharge))),
  warnings: array({ type: "string" }),
});

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid bill structure.");
  return value as Record<string, unknown>;
}

function textFields<T extends Record<string, string>>(template: T, raw: unknown): T {
  const source = record(raw);
  return Object.fromEntries(Object.keys(template).map(key => {
    const value = source[key];
    if (typeof value !== "string" || value.length > 2000) throw new Error("Invalid extracted field.");
    return [key, value.trim()];
  })) as T;
}

export function parseBillExtraction(raw: unknown): ExtractedBill {
  const bill = record(raw);
  if (bill.classification !== "bill" && bill.classification !== "multiple" && bill.classification !== "other")
    throw new Error("Unrecognized document classification.");
  if (!Array.isArray(bill.lines) || bill.lines.length > 500 || !Array.isArray(bill.charges) || bill.charges.length > 30 ||
    !Array.isArray(bill.warnings) || bill.warnings.length > 30 ||
    !bill.warnings.every(item => typeof item === "string" && item.length <= 500))
    throw new Error("The bill has an invalid item or warning list.");
  return { ...textFields(emptyHeader, bill), classification: bill.classification,
    seller: textFields(emptyBillParty, bill.seller), buyer: textFields(emptyBillParty, bill.buyer),
    lines: bill.lines.map(line => textFields(emptyBillLine, line)),
    charges: bill.charges.map(charge => textFields(emptyBillCharge, charge)), warnings: bill.warnings };
}

export function parsePagedBill(raw: unknown, pageCount: number): ExtractedBill {
  const value = record(raw);
  if (value.classification === "multiple" || value.classification === "other")
    return parseBillExtraction({ ...value, lines: [] });
  if (!Array.isArray(value.pages) || value.pages.length !== pageCount)
    throw new Error("Missing PDF page results.");
  const pages = value.pages.map(record).sort((a, b) => Number(a.page) - Number(b.page));
  if (pages.some((page, index) => page.page !== index + 1 || !Array.isArray(page.lines)))
    throw new Error("Invalid PDF page results.");
  return parseBillExtraction({ ...value, lines: pages.flatMap(page => page.lines as unknown[]) });
}

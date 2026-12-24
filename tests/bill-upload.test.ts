import assert from "node:assert/strict";
import { test } from "node:test";
import { billMime, emptyBill, emptyBillLine, maxBillBytes, parseBillExtraction, parsePagedBill, validateBillFile } from "../lib/bill-extraction";
import { billReview, compatibleParty, compatibleProduct, prepareBillImport } from "../lib/bill-review";
import { cashReceipt, importedBillNumber, paise, totals, type Party, type Product } from "../lib/billing";
import { buildLedger } from "../lib/ledger";
import { BillReadError, readBillWithGemini } from "../lib/gemini-bill";

const company = { name: "Bay53 Test", address: "Pune", gstin: "", state: "27" };
const customer: Party = { id: "customer", role: "customer", name: "JBM AUTO LTD", gstin: "", state: "27",
  address: "MIDC Pune 411019", shippingAddress: "", phone: "", email: "" };
const product: Product = { id: "tinner", name: "TINNER", sku: "", hsn: "3814", unit: "l", price: 115, gst: 18, description: "Industrial thinner" };

function fixture() {
  const input = emptyBill();
  input.number = "TC/2022-23/68309";
  input.date = "2023-03-22";
  input.seller = { ...input.seller, ...company };
  input.buyer = { ...input.buyer, name: customer.name, state: customer.state, address: customer.address, pin: "411019" };
  input.taxMode = "exclusive";
  input.place = "27";
  input.currency = "INR";
  input.total = "2714";
  input.taxable = "2300";
  input.cgst = "207";
  input.sgst = "207";
  input.lines = [{ ...emptyBillLine, name: "TINNER", hsn: "3814", unit: "LTR", rate: "115", quantity: "20", gst: "18",
    description: "20 litres of industrial thinner" }];
  const review = billReview(input);
  review.party = { record: customer };
  review.lines[0].product = { record: product };
  return review;
}

test("March 2023 bill preserves the reference, items, parties, date and paise", () => {
  const review = fixture();
  assert(compatibleParty(customer, review.input.buyer, "invoice"));
  assert(compatibleProduct(product, review.input.lines[0]));
  const { request, amounts, issues } = prepareBillImport(review, company, "invoice", "invoice");
  assert.deepEqual(issues, []);
  assert.equal(request.doc.party.id, customer.id);
  assert.equal(request.doc.lines[0].productId, product.id);
  assert.equal(request.doc.lines[0].description, "20 litres of industrial thinner");
  assert.equal(request.doc.lines[0].unit, "l");
  assert.equal(request.doc.date, "2023-03-22");
  assert.equal(request.doc.reference, "TC/2022-23/68309");
  assert.equal(importedBillNumber("ABC/00060"), "00060");
  assert.equal(importedBillNumber(request.doc.reference), "68309");
  assert.deepEqual([amounts.taxable, amounts.cgst, amounts.sgst, amounts.total], [2300, 207, 207, 2714]);
  assert.equal(cashReceipt(request.doc), undefined);
});

test("missing rates and unsupported currency, totals or relationships block creation", () => {
  const review = fixture();
  review.input.lines[0].gst = "";
  review.input.lines[0].rate = "";
  review.input.date = "2023-02-29";
  review.input.currency = "USD";
  review.input.seller.name = "Different business";
  const result = prepareBillImport(review, company, "salesReturn", "return");
  for (const pattern of [/rate in paise/, /explicit GST/, /issue date/, /in INR/, /active business/, /original document/, /printed total/]) {
    assert(result.issues.some(issue => pattern.test(issue)), String(pattern));
  }
});

test("catalog matching checks exact compatible identifiers and distinguishes addresses", () => {
  const review = fixture();
  assert(!compatibleParty({ ...customer, address: "Elsewhere 400001" }, review.input.buyer, "invoice"));
  assert(!compatibleParty(customer, review.input.buyer, "purchase"));
  assert(!compatibleProduct({ ...product, hsn: "3800" }, review.input.lines[0]));
  assert(!compatibleProduct({ ...product, price: 116 }, review.input.lines[0]));
  assert(!compatibleProduct(product, { ...review.input.lines[0], hsn: "" }));
  assert(compatibleProduct({ ...product, sku: "T-200" }, { ...review.input.lines[0], sku: " t200 ", hsn: "" }));
  assert(compatibleProduct({ ...product, price: 230, unit: "bottle", alternateUnits: [{ unit: "l", factor: 0.5 }] }, review.input.lines[0]));
});

test("authorized new variants are reused across repeated lines and keep the printed rate", () => {
  const review = fixture();
  const line = { ...review.input.lines[0], sku: "TIN-40", variant: "Blue" };
  review.input.lines = [line, line];
  review.input.total = "5428";
  review.input.taxable = "4600";
  review.input.cgst = review.input.sgst = "414";
  review.lines = ["a", "b"].map(id => ({ id, product: { record: product, create: true }, stockUnit: "bottle", factor: "0.5" }));
  const { request, issues } = prepareBillImport(review, company, "invoice", "invoice");
  assert.deepEqual(issues, []);
  assert.equal(request.newProducts.length, 1);
  assert.deepEqual(request.doc.lines.map(line => line.productId), ["a", "a"]);
  assert.deepEqual(request.doc.lines.map(line => line.price), [115, 115]);
  assert.equal(request.newProducts[0].price, 230);
});

test("charges and round-off appear in both ledger settlement and the single cash receipt", () => {
  const review = fixture();
  review.input.charges = [{ name: "Freight", amount: "50", gst: "5", hsn: "9965" }];
  review.input.roundOff = "-0.50";
  review.input.total = "2766";
  review.input.taxable = "2350";
  review.input.cgst = review.input.sgst = "208.25";
  review.paid = true;
  review.payment = { paidOn: "2023-03-23", paymentMode: "cash", paymentReference: "cash entry" };
  const { request, issues } = prepareBillImport(review, company, "invoice", "invoice");
  assert.deepEqual(issues, []);
  const saved = { ...request.doc, number: "INV-1001" };
  assert.equal(paise(totals(saved).total), 276600);
  assert.deepEqual(cashReceipt(saved), { number: "CR-INV-1001", date: "2023-03-23", amount: 2766 });
  const ledger = buildLedger([saved], "customer", "2023-03-01", "2023-03-31");
  assert.equal(ledger[0].entries.length, 2);
  assert.equal(ledger[0].entries.filter(entry => entry.type === "payment")[0].credit, 276600);
  assert.equal(cashReceipt({ ...saved, status: "Void" }), undefined);
  assert.equal(cashReceipt({ ...saved, paymentMode: "bank" }), undefined);
  assert.equal(cashReceipt({ ...saved, kind: "purchase" }), undefined);
});

test("file signatures detect JPEG, PNG, WebP, PDF and misleading MIME types", async () => {
  const pdf = Buffer.from("%PDF-1.7\nfixture");
  assert.equal(await validateBillFile(new Blob([pdf], { type: "application/pdf" })), "application/pdf");
  assert.equal(billMime(Uint8Array.from([255, 216, 255])), "image/jpeg");
  assert.equal(billMime(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])), "image/png");
  assert.equal(billMime(Buffer.from("RIFF....WEBP")), "image/webp");
  await assert.rejects(validateBillFile(new Blob([pdf], { type: "image/png" })), /do not match/);
  await assert.rejects(validateBillFile(new Blob([new Uint8Array(maxBillBytes + 1)])), /10 MB/);
  await assert.rejects(validateBillFile(new Blob()), /10 MB/);
});

test("Gemini receives one original and schema, keeping repeated lines and dropping extraneous IDs", async () => {
  const bill = fixture().input;
  const data = Buffer.from("%PDF-1.7\npage one\npage two");
  const mock = (async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.match(String(url), /gemini-3\.1-flash-lite:generateContent$/);
    assert(!String(url).includes("fixture-key"));
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.contents[0].parts[0].inlineData.data, data.toString("base64"));
    assert.equal(payload.generationConfig.responseMimeType, "application/json");
    assert.match(payload.systemInstruction.parts[0].text, /untrusted/);
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{
      text: JSON.stringify({ ...bill, pages: [
        { page: 1, lines: [{ ...bill.lines[0], productId: "ignored" }] },
        { page: 2, lines: [bill.lines[0]] },
      ] }),
    }] } }] });
  }) as typeof fetch;
  const result = await readBillWithGemini({ data, mime: "application/pdf", key: "fixture-key", model: "gemini-3.1-flash-lite",
    signal: new AbortController().signal, pageCount: 2 }, mock);
  assert.deepEqual(result.lines, [bill.lines[0], bill.lines[0]]);
  assert.throws(() => parseBillExtraction({ ...bill, total: 2714 }), /Invalid extracted field/);
  assert.throws(() => parsePagedBill({ ...bill, pages: [{ page: 1, lines: bill.lines }] }, 2), /Missing PDF page results/);
  assert.throws(() => parsePagedBill({ ...bill, pages: [{ page: 1, lines: bill.lines }, { page: 1, lines: [] }] }, 2),
    /Invalid PDF page results/);
  for (const [status, expected] of [[429, 429], [404, 503], [502, 502]]) {
    const fault = (async () => new Response(null, { status })) as typeof fetch;
    await assert.rejects(readBillWithGemini({ data, mime: "application/pdf", key: "fixture-key", model: "gemini-3.1-flash-lite",
      signal: new AbortController().signal, pageCount: 2 }, fault), (error: unknown) => error instanceof BillReadError && error.status === expected);
  }
});

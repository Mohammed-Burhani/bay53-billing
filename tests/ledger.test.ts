import assert from "node:assert/strict";
import { test } from "node:test";
import { type BillingDocument, type Kind } from "../lib/billing";
import { buildLedger } from "../lib/ledger";

function bill(number: string, kind: Kind, date: string, price: number, overrides: Partial<BillingDocument> = {}): BillingDocument {
  const supplier = kind === "purchase" || kind === "purchaseReturn";
  return {
    id: number, number, kind, date, due: "", status: "Unpaid", place: "27", taxMode: "exclusive", notes: "", reference: "",
    company: { name: "Test", address: "", gstin: "", state: "27" },
    party: { id: supplier ? "supplier" : "customer", role: supplier ? "supplier" : "customer",
      name: supplier ? "Supplier" : "Customer", gstin: "", state: "27", email: "", phone: "", address: "" },
    lines: [{ id: "line", productId: "", name: "Test item", unit: "pcs", quantity: 1, price, discount: 0, gst: 0, hsn: "" }],
    ...overrides,
  };
}

test("cross-period conversion keeps the opening balance and reverses the sale only when invoiced", () => {
  const documents = [
    bill("SAL-1", "sale", "2026-01-30", 100, { status: "Completed" }),
    bill("INV-1", "invoice", "2026-02-02", 120, { sourceId: "SAL-1", status: "Paid", paidOn: "2026-02-05" }),
    bill("SR-1", "salesReturn", "2026-02-03", 10, { status: "Recorded" }),
    bill("CN-1", "credit", "2026-02-04", 8, { status: "Recorded" }),
    bill("DN-1", "debit", "2026-02-04", 3, { status: "Recorded" }),
    bill("QT-1", "quote", "2026-02-02", 700, { status: "Accepted" }),
    bill("INV-2", "invoice", "2026-02-02", 600, { status: "Void" }),
    bill("INV-3", "invoice", "2026-02-01", 200, { status: "Draft" }),
  ];
  assert.equal(buildLedger(documents, "customer", "2026-01-01", "2026-01-31")[0].closing, 10_000);
  const [account] = buildLedger(documents, "customer", "2026-02-01", "2026-02-28");
  assert.equal(account.opening, 10_000);
  assert.equal(account.debit, 12_300);
  assert.equal(account.credit, 23_800);
  assert.deepEqual(account.entries.map(entry => entry.balance), [0, 12_000, 11_000, 10_200, 10_500, -1_500]);
});

test("same-day sale conversion is counted once and an undated payment stays out of historical balances", () => {
  const documents = [
    bill("SAL-1", "sale", "2026-02-01", 70, { status: "Completed" }),
    bill("INV-1", "invoice", "2026-02-01", 75, { sourceId: "SAL-1", status: "Paid" }),
    bill("INV-2", "invoice", "2026-02-01", 25, { status: "Paid", paidOn: "2026-03-01" }),
  ];
  const [account] = buildLedger(documents, "customer", "2026-02-01", "2026-02-28");
  assert.deepEqual(account.entries.map(entry => entry.doc.number), ["INV-1", "INV-2"]);
  assert.equal(account.closing, 10_000);
  assert.equal(account.undated[0].amount, 7_500);
});

test("supplier bills credit payables and payments and returns debit them", () => {
  const documents = [
    bill("PUR-1", "purchase", "2026-01-31", 85.37, { status: "Paid", paidOn: "2026-02-08" }),
    bill("PUR-2", "purchase", "2026-02-04", 47.23),
    bill("PR-1", "purchaseReturn", "2026-02-05", 7.23, { status: "Recorded" }),
  ];
  const [account] = buildLedger(documents, "supplier", "2026-02-01", "2026-02-28");
  assert.equal(account.opening, -8_537);
  assert.equal(account.debit, 9_260);
  assert.equal(account.credit, 4_723);
  assert.equal(account.closing, -4_000);
});

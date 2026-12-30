import assert from "node:assert/strict";
import { test } from "node:test";
import { documentStatusOptions, isOverdue, registerStatusOptions, returnKinds } from "../lib/billing";

test("register filters include the saved and derived statuses relevant to the document kinds", () => {
  assert.deepEqual(registerStatusOptions(["invoice"]), ["Draft", "Unpaid", "Overdue", "Paid", "Void"]);
  assert.deepEqual(registerStatusOptions(["sale"]), ["Draft", "Completed", "Converted", "Void"]);
  assert.deepEqual(registerStatusOptions(["quote"]), ["Draft", "Sent", "Accepted", "Converted", "Void"]);
  assert.deepEqual(registerStatusOptions(returnKinds), ["Draft", "Recorded", "Void"]);
  assert.deepEqual(registerStatusOptions(["invoice", "sale"]), ["Draft", "Unpaid", "Overdue", "Paid", "Completed", "Converted", "Void"]);
});

test("active linked documents restrict only the status choices rejected by the save rules", () => {
  const active = [{ sourceId: "source", status: "Unpaid" }] as const;
  const voided = [{ sourceId: "source", status: "Void" }] as const;
  const sale = { id: "source", kind: "sale" } as const;
  assert.deepEqual(documentStatusOptions(sale, active), [
    { status: "Draft", disabled: true }, { status: "Completed", disabled: false }, { status: "Void", disabled: true },
  ]);
  assert.ok(documentStatusOptions(sale, voided).every(option => !option.disabled));
  assert.ok(documentStatusOptions({ id: "child", kind: "invoice" }, active).every(option => !option.disabled));
  assert.deepEqual(documentStatusOptions({ ...sale, kind: "quote" }, active).filter(option => option.disabled).map(option => option.status), ["Void"]);
  assert.deepEqual(documentStatusOptions({ ...sale, kind: "invoice" }, active).filter(option => !option.disabled).map(option => option.status), ["Unpaid", "Paid"]);
});

test("overdue applies to unpaid documents only after their due date", () => {
  const due = "2026-12-29";
  assert.equal(isOverdue({ status: "Unpaid", due }, "2026-12-30"), true);
  assert.equal(isOverdue({ status: "Unpaid", due }, due), false);
  assert.equal(isOverdue({ status: "Unpaid", due: "" }, "2026-12-30"), false);
  assert.equal(isOverdue({ status: "Paid", due }, "2026-12-30"), false);
});

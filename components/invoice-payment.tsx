"use client";

import { useRef, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { dateKey, paymentModes, type BillingDocument, type InvoicePayment } from "@/lib/billing";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

export function InvoicePaymentFields({ date, payment, change, required, autoFocus }: {
  date: string; payment: InvoicePayment; change: (payment: InvoicePayment) => void; required: boolean; autoFocus?: boolean;
}) {
  return <>
    <label className="field">Payment mode<select required={required} autoFocus={autoFocus} value={payment.paymentMode ?? ""}
      onChange={event => change({ paymentMode: (event.target.value || undefined) as InvoicePayment["paymentMode"] })}>
      <option value="">Select payment mode</option>
      {Object.entries(paymentModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label className="field">Payment date<input required={required} type="date" min={date} max={dateKey()} value={payment.paidOn ?? ""}
      onChange={event => change({ paidOn: event.target.value || undefined })} /></label>
    <label className="field span-2">Reference number (optional)<input name="paymentReference" maxLength={120} value={payment.paymentReference ?? ""}
      onChange={event => change({ paymentReference: event.target.value })} /></label>
  </>;
}

export function InvoicePaymentDialog({ invoice, save, close, restoreFocus }: {
  invoice: BillingDocument; save: (payment: InvoicePayment) => Promise<void>; close: () => void; restoreFocus: () => void;
}) {
  const [payment, setPayment] = useState<InvoicePayment>(() => ({ paidOn: dateKey() }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !payment.paymentMode || !payment.paidOn) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      await save(payment);
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the payment.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !submitting.current) close(); }}>
    <DialogContent onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <header className="dialog-heading"><div><DialogTitle>Record payment</DialogTitle>
        <DialogDescription>Mark invoice {invoice.number} as paid in full.</DialogDescription></div></header>
      <form onSubmit={submit}>
        <fieldset className="master-fields" disabled={saving}>
          <InvoicePaymentFields date={invoice.date} payment={payment} required autoFocus change={fields => setPayment(current => ({ ...current, ...fields }))} />
        </fieldset>
        <footer className="dialog-footer">
          {error && <p role="alert" className="form-error">{error}</p>}
          <Button type="button" variant="outline" disabled={saving} onClick={close}>Cancel</Button>
          <Button type="submit" disabled={saving}><Check size={16} /> {saving ? "Saving…" : "Mark paid"}</Button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}

"use client";

import { Printer } from "lucide-react";
import { cashReceipt, chargeLines, dateLabel, importedBillNumber, kinds, lineTotals, money, taxRegion, totals, type BillingDocument } from "@/lib/billing";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

export function BillPrintDialog({ doc, receipt, trigger, close }: {
  doc: BillingDocument; receipt?: boolean; trigger?: HTMLButtonElement; close: () => void;
}) {
  const cash = receipt ? cashReceipt(doc) : undefined;
  const amount = totals(doc);
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="bill-print-dialog" onCloseAutoFocus={trigger ? event => {
      event.preventDefault();
      trigger.focus();
    } : undefined}>
      <header className="dialog-heading bill-print-controls"><div>
        <DialogTitle>{cash ? "Cash receipt" : "Print " + kinds[doc.kind].name.toLowerCase()}</DialogTitle>
        <DialogDescription>Preview the saved record before printing or saving a PDF.</DialogDescription>
      </div></header>
      <article className="bill-print-paper">
        <header><strong>{doc.company.name}</strong><p>{doc.company.address}</p>{doc.company.gstin && <p>GSTIN {doc.company.gstin}</p>}
          <h2>{cash ? "Cash receipt " + cash.number : kinds[doc.kind].name + " " + doc.number}</h2>
          <p>{dateLabel(cash?.date ?? doc.date)}</p></header>
        <section><b>{doc.party.name}</b><p>{doc.billingAddress ?? doc.party.address}</p>
          {doc.party.gstin && <p>GSTIN {doc.party.gstin}</p>}
          {doc.shippingAddress && !cash && <p>Ship to {doc.shippingAddress}</p>}
        </section>
        {cash ? <section>
          <p>Invoice {doc.number}{doc.reference ? " · " + doc.reference : ""}</p>
          {doc.paymentReference && <p>Payment reference {doc.paymentReference}</p>}
          <p>Received in cash <strong>{money(cash.amount)}</strong></p>
        </section> : <>
          {doc.reference && <p>Printed reference {doc.reference}{doc.billImport && importedBillNumber(doc.reference) !== doc.reference &&
            " · Imported number " + importedBillNumber(doc.reference)}</p>}
          {doc.billImport?.order && <p>PO / order reference {doc.billImport.order}</p>}
          {doc.sourceNumber && <p>Source document {doc.sourceNumber}</p>}
          <table className="data-table">
            <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Discount</th><th>GST</th><th>Total</th></tr></thead>
            <tbody>{[...doc.lines, ...chargeLines(doc)].map(line => <tr key={line.id}>
              <td><b>{line.name}</b>{line.description && <small className="block">{line.description}</small>}
                {(line.sku || line.hsn) && <small className="block">{[line.sku, line.hsn].filter(Boolean).join(" · ")}</small>}</td>
              <td>{line.quantity} {line.unit}</td><td>{money(line.price)}</td><td>{line.discount}%</td><td>{line.gst}%</td>
              <td>{money(lineTotals(line, taxRegion(doc), doc.place, doc.taxMode).total)}</td>
            </tr>)}</tbody>
          </table>
          <dl className="bill-print-totals">
            <dt>Taxable amount</dt><dd>{money(amount.taxable)}</dd>
            {taxRegion(doc) === doc.place ? <>
              <dt>CGST</dt><dd>{money(amount.cgst)}</dd>
              <dt>{amount.utgst ? "UTGST" : "SGST"}</dt><dd>{money(amount.utgst || amount.sgst)}</dd>
            </> : <><dt>IGST</dt><dd>{money(amount.igst)}</dd></>}
            {!!doc.billImport?.roundOff && <><dt>Round-off</dt><dd>{money(doc.billImport.roundOff)}</dd></>}
            <dt>Total</dt><dd><strong>{money(amount.total)}</strong></dd>
          </dl>
          {doc.notes && <p>{doc.notes}</p>}
        </>}
      </article>
      <footer className="dialog-footer bill-print-controls">
        <Button type="button" onClick={() => window.print()}><Printer size={17} /> Print / PDF</Button>
      </footer>
    </DialogContent>
  </Dialog>;
}

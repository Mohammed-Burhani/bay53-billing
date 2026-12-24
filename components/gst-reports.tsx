"use client";

import { useState } from "react";
import { ArrowDownToLine, ArrowDownRight, ArrowUpRight, CalendarDays, Landmark } from "lucide-react";
import { addMonths, billableDocuments, chargeLines, crossPeriodSales, dateKey, dateLabel, direction, downloadCsv, isInward, kinds, lineTotals, money, taxRegion, totals, type BillingDocument } from "@/lib/billing";
import { registerPageSize, useBillingAnalytics } from "@/lib/billing-queries";
import { EmptyState } from "./billing-ui";
import { Button } from "./ui/button";
import { Pagination } from "./billing-lookup";

const reportTypes = [
  { id: "register", label: "GST register" }, { id: "gstr1", label: "GSTR-1 summary" },
  { id: "gstr3b", label: "GSTR-3B summary" }, { id: "hsn", label: "HSN / SAC summary" },
] as const;
type ReportType = typeof reportTypes[number]["id"];
const empty = () => ({ taxable: 0, cgst: 0, sgst: 0, utgst: 0, igst: 0, tax: 0 });
type Tax = ReturnType<typeof empty>;

function add(sum: Tax, value: Tax, sign = 1) {
  for (const key of Object.keys(sum) as (keyof Tax)[]) sum[key] += value[key] * sign;
  return sum;
}

function group(docs: BillingDocument[]) {
  return docs.reduce((sum, doc) => add(sum, totals(doc), direction(doc.kind)), empty());
}
const taxColumns = ["Taxable value", "CGST", "SGST", "UTGST", "IGST", "Total tax"];
const taxValues = ({ taxable, cgst, sgst, utgst, igst, tax }: Tax) => [taxable, cgst, sgst, utgst, igst, tax];

export function GstReports({ open }: { open: (doc: BillingDocument) => void }) {
  const [month, setMonth] = useState(() => dateKey().slice(0, 7));
  const [report, setReport] = useState<ReportType>("register");
  const [page, setPage] = useState(0);
  const activity = useBillingAnalytics(true, month);
  const period = dateLabel(month + "-01", { month: "long", year: "numeric" });
  const docs = billableDocuments(activity.data ?? []).filter(doc => doc.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date));
  const crossPeriod = crossPeriodSales(activity.data ?? [], month);
  const outward = docs.filter(doc => !isInward(doc.kind));
  const inward = docs.filter(doc => isInward(doc.kind));
  const output = group(outward);
  const input = group(inward);
  const net = add(add(empty(), output), input, -1);
  const stats = [
    { label: "Output GST", detail: "Tax on outward supplies", value: output.tax, icon: ArrowUpRight, tone: "lime" },
    { label: "Input GST", detail: "Tax recorded on purchases", value: input.tax, icon: ArrowDownRight, tone: "blue" },
    { label: "Estimated net GST", detail: "Output less recorded input", value: net.tax, icon: Landmark, tone: "sand" },
  ];
  let headings: string[];
  let rows: (string | number)[][];
  if (report === "gstr1") {
    headings = ["Outward category", ...taxColumns];
    const adjustments = outward.filter(doc => ["credit", "debit", "salesReturn"].includes(doc.kind));
    const supplies = outward.filter(doc => !adjustments.includes(doc));
    rows = [
      ["Registered customers (B2B)", ...taxValues(group(supplies.filter(doc => !!doc.party.gstin)))],
      ["Unregistered customers (B2C)", ...taxValues(group(supplies.filter(doc => !doc.party.gstin)))],
      ["Returns and notes", ...taxValues(group(adjustments))],
      ["Net outward supplies", ...taxValues(output)],
    ];
  } else if (report === "gstr3b") {
    headings = ["Tax summary", ...taxColumns];
    rows = [["Net outward supplies", ...taxValues(output)], ["Net inward supplies", ...taxValues(input)], ["Estimated net GST", ...taxValues(net)]];
  } else if (report === "hsn") {
    headings = ["HSN / SAC", "Supply", "GST %", ...taxColumns];
    const groups = new Map<string, Tax>();
    for (const doc of docs) {
      for (const line of [...doc.lines, ...chargeLines(doc)]) {
        const key = JSON.stringify([line.hsn || "Unspecified", isInward(doc.kind) ? "Inward" : "Outward", line.gst + "%"]);
        groups.set(key, add(groups.get(key) ?? empty(), lineTotals(line, taxRegion(doc), doc.place, doc.taxMode), direction(doc.kind)));
      }
    }
    rows = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, total]) => [...JSON.parse(key) as string[], ...taxValues(total)]);
  } else {
    headings = ["Reference", "Type", "Date", "Party", ...taxColumns];
    rows = docs.map(doc => [doc.number, kinds[doc.kind].name, doc.date, doc.party.name, ...taxValues(add(empty(), totals(doc), direction(doc.kind)))]);
  }

  function chooseMonth(next: string) {
    setMonth(next);
    setPage(0);
  }
  const offset = page * registerPageSize;
  return <div className="page-enter">
    <header className="page-heading"><div><div className="page-kicker"><i /> INSIGHTS</div><h1>GST reports<span>.</span></h1><p>Review monthly tax activity and export your working figures.</p></div><Button className="export-csv" disabled={!activity.isSuccess} onClick={() => downloadCsv("bay53-" + report + "-" + month + ".csv", [headings, ...rows])}><ArrowDownToLine size={17} /> Export CSV</Button></header>
    <div className="gst-controls"><label className="month-picker"><CalendarDays size={16} /><span>Period</span><input type="month" aria-label="Reporting period" value={month} onChange={event => { if (event.target.value) chooseMonth(event.target.value); }} /></label>
      <Button variant="outline" size="sm" onClick={() => chooseMonth(addMonths(month, -1))}>Previous month</Button>
    </div>
    {activity.isSuccess && <div className="stats-grid">{stats.map(({ label, detail, value, icon: Icon, tone }) => <div key={label} className="stat-card"><span className={"stat-icon tone-" + tone}><Icon size={18} /></span><span className="stat-text"><small>{label}</small><strong>{money(value)}</strong><span>{detail}</span></span></div>)}</div>}
    {activity.isSuccess && crossPeriod.length > 0 && <section className="panel">
      <header className="panel-header"><div><h2>Sales invoiced in a different month</h2><p>This summary uses the invoice month. Review these linked documents before relying on the figures.</p></div></header>
      <ul>{crossPeriod.map(({ sale, invoice }) => <li key={invoice.id}>
        <button className="text-link" type="button" onClick={() => open(sale)}>{sale.number}</button>{" "}({dateLabel(sale.date)}) →{" "}
        <button className="text-link" type="button" onClick={() => open(invoice)}>{invoice.number}</button>{" "}({dateLabel(invoice.date)})
      </li>)}</ul>
    </section>}
    <div className="filter-tabs gst-tabs" aria-label="Report type">{reportTypes.map(type => <button key={type.id} type="button" aria-pressed={report === type.id} onClick={() => { setReport(type.id); setPage(0); }}>{type.label}</button>)}</div>
    <section className="panel">
      <header className="panel-header"><div><h2>{reportTypes.find(type => type.id === report)?.label}</h2><p>{period}{activity.isSuccess ? " · " + docs.length + " posted documents" : ""}</p></div>
        {activity.isError && <Button size="sm" variant="outline" onClick={() => void activity.refetch()}>Try again</Button>}
      </header>
      {activity.isError ? <p role="alert" className="empty-line form-error">{activity.error.message}</p> : activity.isPending ? <p className="empty-line">Loading GST activity…</p> :
        rows.length ? <div className="table-scroll"><table className="data-table tax-table"><thead><tr>{headings.map(heading => <th key={heading}>{heading}</th>)}</tr></thead><tbody>
        {rows.slice(offset, offset + registerPageSize).map((row, rowIndex) => <tr key={rowIndex}>{row.map((value, index) => <td key={index} className={typeof value === "number" ? "amount align-right" : ""}>{report === "register" && index === 0 ? <button className="text-link" type="button" onClick={() => open(docs[offset + rowIndex])}>{value}</button> : typeof value === "number" ? money(value) : value}</td>)}</tr>)}
      </tbody></table></div> : <EmptyState title="No tax activity this month" text="Posted bills and adjustments will appear in this period." />}
      <Pagination page={page} total={rows.length} size={registerPageSize} setPage={setPage} busy={activity.isPending} />
    </section>
    <p className="report-note">Prototype figures for review. Filing and input tax credit eligibility require a separate reconciliation.</p>
  </div>;
}

"use client";

import { useState } from "react";
import { ArrowDownLeft, ArrowDownRight, ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronRight, Clock3, FileText, NotebookPen, ReceiptText, RotateCcw, WalletCards } from "lucide-react";
import { billableDocuments, convertedDocuments, dateKey, dateLabel, direction, isOverdue, kinds, money, posted, shiftedDate, totals, wholeMoney, type BillingDocument, type Kind, type Workspace } from "@/lib/billing";
import { KindIcon, StatusBadge, type View } from "./billing-ui";
import { DraftShortcut } from "./saved-drafts";
import { Button } from "./ui/button";

type OverviewProps = {
  workspace: Workspace;
  go: (view: View) => void;
  create: (kind: Kind) => void;
  createReturn: () => void;
  open: (doc: BillingDocument) => void;
  resumeDrafts: () => void;
  activity: { loading: boolean; error?: string; retry: () => void };
};

const shortcuts = [
  { kind: "invoice", title: "Invoice", description: "Bill a customer", icon: ReceiptText, tone: "lime" },
  { kind: "quote", title: "Quotation", description: "Prepare an estimate", icon: NotebookPen, tone: "blue" },
  { kind: "purchase", title: "Purchase", description: "Record a supplier bill", icon: ArrowDownLeft, tone: "sand" },
  { kind: "salesReturn", title: "Return or note", description: "Record an adjustment", icon: RotateCcw, tone: "rose" },
] as const;

function SalesPulse({ documents, today }: { documents: BillingDocument[]; today: string }) {
  const [period, setPeriod] = useState<"month" | "week">("month");
  const [selected, setSelected] = useState<string | null>(null);
  const start = period === "month" ? today.slice(0, 7) + "-01" : shiftedDate(today, -6);
  const sales = billableDocuments(documents).filter(doc => doc.date >= start && doc.date <= today && ["invoice", "sale", "salesReturn", "credit", "debit"].includes(doc.kind));
  const days = Array.from({ length: period === "month" ? Number(today.slice(-2)) : 7 }, (_, index) => shiftedDate(start, index));
  const interval = period === "week" ? 1 : Math.max(1, Math.ceil(days.length / 12));
  const buckets = days.filter((_, index) => index % interval === 0).map(startDay => {
    const end = shiftedDate(startDay, interval - 1);
    const value = sales.filter(doc => doc.date >= startDay && doc.date <= end).reduce((sum, doc) => sum + direction(doc.kind) * totals(doc).total, 0);
    return { day: startDay, value };
  });
  const peak = Math.max(1, ...buckets.map(bucket => Math.abs(bucket.value)));
  const active = buckets.find(bucket => bucket.day === selected);
  const value = active?.value ?? sales.reduce((sum, doc) => sum + direction(doc.kind) * totals(doc).total, 0);

  return (
    <section className="sales-pulse" aria-label="Net sales">
      <div className="pulse-top"><span><i /> SALES PULSE</span>
        <div className="pulse-switch" aria-label="Sales period">
          <button type="button" aria-pressed={period === "week"} onClick={() => { setPeriod("week"); setSelected(null); }}>7 days</button>
          <button type="button" aria-pressed={period === "month"} onClick={() => { setPeriod("month"); setSelected(null); }}>Month</button>
        </div>
      </div>
      <div className="pulse-body">
        <div className="pulse-figure"><p>{active ? dateLabel(active.day, { day: "numeric", month: "short" }) : period === "month" ? "Net sales this month" : "Net sales in 7 days"}</p>
          <strong>{wholeMoney(value)}</strong>
          <span>Including GST</span>
        </div>
        <div className="pulse-chart">
          <div className="pulse-bars">
            {buckets.map((bar, index) => <button key={bar.day} type="button" className={(selected === bar.day ? "bar-selected " : "") + (bar.value < 0 ? "bar-negative" : "")} aria-pressed={selected === bar.day} title={dateLabel(bar.day) + " · " + money(bar.value)} aria-label={dateLabel(bar.day) + ", " + money(bar.value)} onClick={() => setSelected(selected === bar.day ? null : bar.day)}><i style={{ height: Math.max(6, Math.abs(bar.value) / peak * 100) + "%" }} /><span>{index === 0 || index === buckets.length - 1 || (buckets.length > 5 && index === Math.floor((buckets.length - 1) / 2)) ? dateLabel(bar.day, { day: "numeric", month: "short" }) : ""}</span></button>)}
          </div>
        </div>
      </div>
    </section>
  );
}

export function Overview({ workspace, go, create, createReturn, open, resumeDrafts, activity }: OverviewProps) {
  const today = dateKey();
  const documents = workspace.documents;
  const receivables = documents.filter(doc => doc.kind === "invoice" && doc.status === "Unpaid");
  const payables = documents.filter(doc => doc.kind === "purchase" && doc.status === "Unpaid");
  const quotes = documents.filter(doc => doc.kind === "quote" && posted(doc) && !convertedDocuments(doc, documents).length);
  const overdue = receivables.filter(doc => isOverdue(doc, today));
  const queue = [...overdue, ...quotes].slice(0, 4);
  const recent = [...documents].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  const stats = [
    { title: "To collect", amount: wholeMoney(receivables.reduce((sum, doc) => sum + totals(doc).total, 0)), meta: receivables.length + " unpaid invoices", tone: "lime", icon: WalletCards, view: "invoice" },
    { title: "To pay", amount: wholeMoney(payables.reduce((sum, doc) => sum + totals(doc).total, 0)), meta: payables.length + " unpaid purchases", tone: "sand", icon: ArrowDownRight, view: "purchase" },
    { title: "Open quotations", amount: String(quotes.length).padStart(2, "0"), meta: wholeMoney(quotes.reduce((sum, doc) => sum + totals(doc).total, 0)) + " quoted", tone: "blue", icon: FileText, view: "quote" },
  ] as const;

  return (
    <div className="overview page-enter" data-enter>
      <header className="page-heading overview-heading">
        <div><div className="page-kicker"><i /> WORKSPACE OVERVIEW</div><h1>Billing overview<span>.</span></h1><p>Track what’s billed, what’s due, and what needs your attention.</p></div>
        <span className="date-chip"><CalendarDays size={16} />{dateLabel(today, { day: "numeric", month: "long", year: "numeric" })}</span>
      </header>
      {!workspace.company.address?.trim() && <section className="panel">
        <header className="panel-header"><div><h2>Set up your business</h2><p>Add your billing address and GSTIN, if applicable, before issuing your first invoice.</p></div>
          <Button variant="outline" size="sm" onClick={() => go("settings")}>Business settings</Button>
        </header>
      </section>}
      <DraftShortcut onClick={resumeDrafts} />
      <div className="dashboard-lead">
        {activity.loading || activity.error ? <section className="panel">
          <header className="panel-header"><div><h2>Billing activity</h2><p role={activity.error ? "alert" : "status"}>{activity.error ?? "Loading billing activity…"}</p></div>
            {activity.error && <Button size="sm" variant="outline" onClick={activity.retry}>Try again</Button>}
          </header>
        </section> : <SalesPulse documents={documents} today={today} />}
        <section className="quick-panel">
          <h2>Quick create</h2>
          <div className="quick-grid">
            {shortcuts.map(({ kind, title, description, icon: Icon, tone }) => (
              <button key={kind} type="button" onClick={() => kind === "salesReturn" ? createReturn() : create(kind)} aria-label={"New " + title.toLowerCase()}>
                <span className={"quick-icon tone-" + tone}><Icon size={17} strokeWidth={1.9} /></span>
                <span><b>{title}</b><small>{description}</small></span><ArrowUpRight className="quick-arrow" size={13} />
              </button>
            ))}
          </div>
        </section>
      </div>
      {!activity.loading && !activity.error && <><div className="stats-grid">
        {stats.map(({ title, amount, meta, tone, icon: Icon, view }) => (
          <button className="stat-card" key={title} type="button" onClick={() => go(view)}>
            <span className={"stat-icon tone-" + tone}><Icon size={18} /></span>
            <span className="stat-text"><small>{title}</small><strong>{amount}</strong><span>{meta}</span></span><ChevronRight size={17} className="stat-arrow" />
          </button>
        ))}
      </div>
      <div className="dashboard-lower">
        <section className="panel activity-panel">
          <header className="panel-header"><div><h2>Recent activity</h2><p>Latest documents across the workspace</p></div><Button variant="outline" size="sm" onClick={() => go("activity")}>View all <ArrowRight size={14} /></Button></header>
          <div className="table-scroll"><table className="data-table compact-table"><thead><tr><th>Document</th><th>Party</th><th>Status</th><th className="align-right">Amount</th></tr></thead>
            <tbody>{recent.map(doc => <tr key={doc.id}>
              <td><button className="doc-link" type="button" onClick={() => open(doc)}><KindIcon kind={doc.kind} /><span><b>{doc.number}</b><small>{kinds[doc.kind].name}{convertedDocuments(doc, documents).length > 0 && " · Converted"}{isOverdue(doc, today) && " · Overdue"}</small></span></button></td>
              <td>{doc.party.name}</td>
              <td><StatusBadge status={doc.status} overdue={isOverdue(doc, today)} /></td>
              <td className="align-right amount">{money(totals(doc).total)}</td>
            </tr>)}</tbody></table>
            {recent.length === 0 && <p className="empty-line">New transactions will appear here.</p>}
          </div>
        </section>
        <section className="panel follow-panel">
          <header className="panel-header"><div><h2>Needs attention</h2><p>Follow up or take the next step</p></div><span className="queue-count">{queue.length}</span></header>
          {queue.length ? <div className="follow-list">{queue.map(doc => (
            <button key={doc.id} type="button" onClick={() => open(doc)}>
              <span className={"follow-icon " + (doc.kind === "quote" ? "tone-blue" : "tone-rose")}>{doc.kind === "quote" ? <NotebookPen size={17} /> : <Clock3 size={17} />}</span>
              <span><b>{doc.kind === "quote" ? "Follow up quotation" : "Collect overdue payment"}</b><small>{doc.number} · {doc.party.name}</small></span><ChevronRight size={16} />
            </button>
          ))}</div> : <div className="follow-empty"><Check size={20} /> You’re all caught up.</div>}
          <Button variant="ghost" className="report-link" onClick={() => go("gst")}>Open GST reports <ArrowUpRight size={15} /></Button>
        </section>
      </div></>}
    </div>
  );
}

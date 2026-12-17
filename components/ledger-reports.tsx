"use client";

import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowDownToLine, ArrowLeft, Printer, Search } from "lucide-react";
import { dateKey, dateLabel, downloadCsv, matches, money, type BillingDocument, type Company, type PartyRole } from "@/lib/billing";
import { registerPageSize, useLedgerDocuments } from "@/lib/billing-queries";
import { buildLedger, ledgerEntryLabel, type LedgerAccount } from "@/lib/ledger";
import { Pagination } from "./billing-lookup";
import { EmptyState } from "./billing-ui";
import { Button } from "./ui/button";

const amount = (paise: number) => money(paise / 100);
const balance = (paise: number) => amount(Math.abs(paise)) + (paise > 0 ? " Dr" : paise < 0 ? " Cr" : "");
const undatedTotal = (account: LedgerAccount) => account.undated.reduce((sum, payment) => sum + payment.amount, 0);

function LedgerTable({ accounts, account, open, select }: {
  accounts: LedgerAccount[]; account?: LedgerAccount; open: (doc: BillingDocument) => void; select: (id: string) => void;
}) {
  return <div className="table-scroll"><table className="data-table ledger-table">
    <thead><tr>{(account ? ["Date", "Entry", "Reference", "Debit", "Credit", "Balance"] :
      ["Account", "Opening", "Debit", "Credit", "Closing", "Undated payments"]).map(heading => <th scope="col" key={heading}>{heading}</th>)}</tr></thead>
    <tbody>{account ? <>
      <tr className="ledger-total"><th scope="row" colSpan={5}>Opening balance</th><td>{balance(account.opening)}</td></tr>
      {account.entries.map(entry => <tr key={entry.doc.id + entry.type}>
        <td>{dateLabel(entry.date)}</td><td>{ledgerEntryLabel(entry)}</td>
        <td><button type="button" className="text-link" onClick={() => open(entry.doc)}>{entry.doc.number}</button>
          {entry.doc.reference && <small className="block">{entry.doc.reference}</small>}</td>
        <td>{entry.debit ? amount(entry.debit) : "—"}</td>
        <td>{entry.credit ? amount(entry.credit) : "—"}</td>
        <td>{balance(entry.balance)}</td>
      </tr>)}
      <tr className="ledger-total"><th scope="row" colSpan={3}>Closing balance</th><td>{amount(account.debit)}</td><td>{amount(account.credit)}</td><td>{balance(account.closing)}</td></tr>
    </> : accounts.map(item => <tr key={item.party.id}>
      <td><button type="button" className="text-link" onClick={() => select(item.party.id)}>{item.party.name}</button>
        {item.party.gstin && <small className="block">{item.party.gstin}</small>}</td>
      <td>{balance(item.opening)}</td><td>{amount(item.debit)}</td><td>{amount(item.credit)}</td><td>{balance(item.closing)}</td>
      <td>{item.undated.length ? amount(undatedTotal(item)) : "—"}</td>
    </tr>)}</tbody>
  </table></div>;
}

function exportLedger(accounts: LedgerAccount[], account: LedgerAccount | undefined, role: PartyRole, from: string, to: string) {
  const debitBalance = (value: number) => Math.max(0, value) / 100;
  const creditBalance = (value: number) => Math.max(0, -value) / 100;
  const rows: (string | number)[][] = account ? [
    ["Party", "Date", "Entry", "Document", "External reference", "Debit (INR)", "Credit (INR)", "Balance Dr (INR)", "Balance Cr (INR)", "Undated payment (INR)"],
    [account.party.name, from, "Opening balance", "", "", "", "", debitBalance(account.opening), creditBalance(account.opening), ""],
    ...account.entries.map(entry => [account.party.name, entry.date, ledgerEntryLabel(entry), entry.doc.number, entry.doc.reference,
      entry.debit / 100, entry.credit / 100, debitBalance(entry.balance), creditBalance(entry.balance), ""]),
    [account.party.name, to, "Closing balance", "", "", account.debit / 100, account.credit / 100, debitBalance(account.closing), creditBalance(account.closing), ""],
    ...account.undated.map(payment => [account.party.name, "", "Payment date unavailable", payment.doc.number, payment.doc.reference,
      "", "", "", "", payment.amount / 100]),
  ] : [
    ["Party", "GSTIN", "From", "To", "Opening Dr (INR)", "Opening Cr (INR)", "Debit (INR)", "Credit (INR)", "Closing Dr (INR)", "Closing Cr (INR)", "Undated payments (INR)"],
    ...accounts.map(item => [item.party.name, item.party.gstin, from, to, debitBalance(item.opening), creditBalance(item.opening),
      item.debit / 100, item.credit / 100, debitBalance(item.closing), creditBalance(item.closing), undatedTotal(item) / 100]),
  ];
  downloadCsv("bay53-" + role + "-ledger-" + from + "-to-" + to + ".csv", rows);
}

export function LedgerReports({ company, open }: { company: Company; open: (doc: BillingDocument) => void }) {
  const today = dateKey();
  const financialYearStart = (Number(today.slice(0, 4)) - (today.slice(5, 7) < "04" ? 1 : 0)) + "-04-01";
  const [role, setRole] = useState<PartyRole>("customer");
  const [from, setFrom] = useState(financialYearStart);
  const [to, setTo] = useState(today);
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState("");
  const [page, setPage] = useState(0);
  const [printing, setPrinting] = useState(false);
  const valid = !!from && !!to && from <= to;
  const records = useLedgerDocuments(role, valid ? to : "");
  const accounts = useMemo(() => buildLedger(records.data ?? [], role, from, to), [records.data, role, from, to]);
  const filtered = accounts.filter(account => matches(search, account.party.name, account.party.gstin));
  const account = accounts.find(item => item.party.id === selection);
  const visible = account ? [account] : filtered;
  const totals = visible.reduce((sum, item) => ({
    opening: sum.opening + item.opening, debit: sum.debit + item.debit, credit: sum.credit + item.credit,
    closing: sum.closing + item.closing, undated: sum.undated + item.undated.length,
  }), { opening: 0, debit: 0, credit: 0, closing: 0, undated: 0 });
  const count = account ? account.entries.length : visible.length;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(count / registerPageSize) - 1));
  const offset = currentPage * registerPageSize;
  const ready = valid && records.isSuccess && visible.length > 0;

  useEffect(() => {
    const prepare = () => flushSync(() => setPrinting(true));
    const restore = () => setPrinting(false);
    window.addEventListener("beforeprint", prepare);
    window.addEventListener("afterprint", restore);
    return () => {
      window.removeEventListener("beforeprint", prepare);
      window.removeEventListener("afterprint", restore);
    };
  }, []);

  function select(id: string) {
    setSelection(id);
    setPage(0);
  }

  function switchRole(next: PartyRole) {
    if (next === role) return;
    setRole(next);
    setSearch("");
    select("");
  }

  return <div className="page-enter ledger-report">
    <header className="page-heading">
      <div><div className="page-kicker"><i /> INSIGHTS</div><h1>Ledger reports<span>.</span></h1>
        <p>Review customer receivables and supplier payables, including bills, adjustments and recorded payments.</p></div>
      <div className="ledger-actions">
        <Button variant="outline" disabled={!ready} onClick={() => window.print()}><Printer size={16} /> Print / PDF</Button>
        <Button disabled={!ready} onClick={() => exportLedger(visible, account, role, from, to)}><ArrowDownToLine size={16} /> Export CSV</Button>
      </div>
    </header>
    <div className="ledger-filters">
      <div className="filter-tabs" aria-label="Ledger type">
        <button type="button" aria-pressed={role === "customer"} onClick={() => switchRole("customer")}>Customers</button>
        <button type="button" aria-pressed={role === "supplier"} onClick={() => switchRole("supplier")}>Suppliers</button>
      </div>
      <label className="field">From<input type="date" value={from} onChange={event => { setFrom(event.target.value); setPage(0); }} /></label>
      <label className="field">To<input type="date" value={to} onChange={event => { setTo(event.target.value); setPage(0); }} /></label>
      <Button variant="outline" size="sm" onClick={() => { setFrom(today.slice(0, 7) + "-01"); setTo(today); setPage(0); }}>This month</Button>
      <Button variant="outline" size="sm" onClick={() => { setFrom(financialYearStart); setTo(today); setPage(0); }}>Financial year</Button>
    </div>
    {!valid ? <p className="form-error" role="alert">Choose a valid date range.</p> : records.isError ?
      <div className="ledger-error"><p className="form-error" role="alert">{records.error.message}</p><Button size="sm" variant="outline" onClick={() => void records.refetch()}>Try again</Button></div> :
      records.isPending ? <p className="empty-line" role="status">Loading ledger…</p> : <>
        <div className="ledger-print-heading"><strong>{company.name}</strong>{company.gstin && <span>GSTIN {company.gstin}</span>}</div>
        <section className="panel" aria-label={role + " ledger"}>
          <header className="panel-header ledger-heading">
            <div><h2>{account?.party.name ?? (role === "customer" ? "Customer balances" : "Supplier balances")}</h2>
              <p>{dateLabel(from)} to {dateLabel(to)} · INR</p></div>
            {account ? <Button variant="outline" size="sm" onClick={() => select("")}><ArrowLeft size={14} /> All {role}s</Button> :
              <label className="list-search"><Search size={16} /><input type="search" aria-label="Find accounts" placeholder="Find by name or GSTIN"
                value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} /></label>}
          </header>
          <dl className="ledger-balances">
            <div><dt>Opening balance</dt><dd>{balance(totals.opening)}</dd></div>
            <div><dt>Debits in period</dt><dd>{amount(totals.debit)}</dd></div>
            <div><dt>Credits in period</dt><dd>{amount(totals.credit)}</dd></div>
            <div><dt>Closing balance</dt><dd>{balance(totals.closing)}</dd></div>
          </dl>
          {totals.undated > 0 && <p className="ledger-notice">{totals.undated} paid {totals.undated === 1 ? "bill needs" : "bills need"} a payment date.
            Closing balances use dated activity. Open the account and edit any undated bill to record when it was paid.</p>}
          {ready ? <>
            <div className="ledger-screen-table"><LedgerTable accounts={visible.slice(offset, offset + registerPageSize)}
              account={account && { ...account, entries: account.entries.slice(offset, offset + registerPageSize) }} open={open} select={select} /></div>
            {printing && <div className="ledger-print-table"><LedgerTable accounts={visible} account={account} open={open} select={select} /></div>}
          </> : <EmptyState title="No matching ledger activity" text="Choose another period or account name." />}
          <Pagination page={currentPage} total={count} size={registerPageSize} setPage={setPage} />
        </section>
        {account && account.undated.length > 0 && <section className="panel ledger-undated">
          <header className="panel-header"><div><h2>Payments without a date</h2><p>Open a bill to enter its payment date.</p></div></header>
          <div className="table-scroll"><table className="data-table ledger-table">
            <thead><tr><th scope="col">Bill</th><th scope="col">Bill date</th><th scope="col">Amount paid</th></tr></thead>
            <tbody>{account.undated.map(({ doc, amount: paid }) => <tr key={doc.id}>
              <td><button type="button" className="text-link" onClick={() => open(doc)}>{doc.number}</button></td>
              <td>{dateLabel(doc.date)}</td><td>{amount(paid)}</td>
            </tr>)}</tbody>
          </table></div>
        </section>}
      </>}
  </div>;
}

import { direction, isInward, kinds, posted, totals, type BillingDocument, type Kind, type Party, type PartyRole } from "./billing";

export const ledgerKinds: Record<PartyRole, Kind[]> = {
  customer: ["sale", "invoice", "salesReturn", "credit", "debit"],
  supplier: ["purchase", "purchaseReturn"],
};

type EntryType = "document" | "sale reversal" | "payment";
type LedgerEntry = { doc: BillingDocument; type: EntryType; date: string; debit: number; credit: number; balance: number };
type UndatedPayment = { doc: BillingDocument; amount: number };
export type LedgerAccount = {
  party: Party;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
  entries: LedgerEntry[];
  undated: UndatedPayment[];
};

const sequence: Record<EntryType, number> = { "sale reversal": 0, document: 1, payment: 2 };

export function ledgerEntryLabel(entry: LedgerEntry) {
  if (entry.type === "sale reversal") return "Sale replaced by " + entry.doc.number;
  if (entry.type === "payment") return isInward(entry.doc.kind) ? "Payment sent" : "Payment received";
  return kinds[entry.doc.kind].name;
}

export function buildLedger(documents: BillingDocument[], role: PartyRole, from: string, to: string) {
  const allowedKinds = ledgerKinds[role];
  const eligible = documents.filter(doc => doc.date <= to && posted(doc) && allowedKinds.includes(doc.kind));
  const bills = new Map(eligible.map(doc => [doc.id, { doc, amount: Math.round(totals(doc).total * 100) }]));
  const replacedOnIssue = new Set<string>();
  const activity: LedgerEntry[] = [];
  const accounts = new Map<string, LedgerAccount>();

  const ensureAccount = (party: Party) => {
    let account = accounts.get(party.id);
    if (!account) {
      account = { party, opening: 0, debit: 0, credit: 0, closing: 0, entries: [], undated: [] };
      accounts.set(party.id, account);
    }
    return account;
  };
  const record = (doc: BillingDocument, type: EntryType, date: string, impact: number) => {
    if (date > to) return;
    const signed = role === "customer" ? impact : -impact;
    activity.push({ doc, type, date, debit: Math.max(0, signed), credit: Math.max(0, -signed), balance: 0 });
  };

  for (const { doc } of bills.values()) {
    if (doc.kind !== "invoice" || !doc.sourceId) continue;
    const sale = bills.get(doc.sourceId);
    if (sale?.doc.kind !== "sale") continue;
    if (sale.doc.date === doc.date) replacedOnIssue.add(sale.doc.id);
    else record(doc, "sale reversal", doc.date, -sale.amount);
  }

  for (const { doc, amount } of bills.values()) {
    if (replacedOnIssue.has(doc.id)) continue;
    record(doc, "document", doc.date, amount * direction(doc.kind));
    if (doc.status === "Paid") {
      if (doc.paidOn) record(doc, "payment", doc.paidOn, -amount);
      else ensureAccount(doc.party).undated.push({ doc, amount });
    }
  }

  activity.sort((a, b) => a.date.localeCompare(b.date) || sequence[a.type] - sequence[b.type]
    || a.doc.number.localeCompare(b.doc.number, "en-IN", { numeric: true }) || a.doc.id.localeCompare(b.doc.id));

  for (const entry of activity) {
    const account = ensureAccount(entry.doc.party);
    const net = entry.debit - entry.credit;
    account.closing += net;
    if (entry.date < from) account.opening += net;
    else {
      account.debit += entry.debit;
      account.credit += entry.credit;
      account.entries.push({ ...entry, balance: account.closing });
    }
    if (entry.type === "document") account.party = entry.doc.party;
  }
  return [...accounts.values()].filter(account => account.opening || account.entries.length || account.undated.length)
    .sort((a, b) => a.party.name.localeCompare(b.party.name) || a.party.id.localeCompare(b.party.id));
}

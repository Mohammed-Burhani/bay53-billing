import { ArrowDownLeft, BadgeIndianRupee, BookOpen, FileMinus2, FilePlus2, FileText, LayoutDashboard, NotebookPen, Package, ReceiptText, RotateCcw, ShoppingBag, Truck, UsersRound } from "lucide-react";
import Image from "next/image";
import { useId, useRef, useState } from "react";
import { dateKey, documentStatusOptions, isOverdue, kinds, type BillingDocument, type Kind, type Status, type Workspace } from "@/lib/billing";
import bay53Logo from "@/public/bay53-logo.png";
import { Button } from "./ui/button";

export type View = "overview" | "activity" | Kind | "returns" | "customers" | "suppliers" | "products" | "gst" | "ledger" | "settings";
export const viewNames: Record<View, string> = {
  overview: "Overview", activity: "All transactions", quote: "Quotations", sale: "Sales", invoice: "Invoices",
  purchase: "Purchases", returns: "Returns & notes", salesReturn: "Sales returns", purchaseReturn: "Purchase returns",
  credit: "Credit notes", debit: "Debit notes", customers: "Customers", suppliers: "Suppliers", products: "Products",
  gst: "GST reports", ledger: "Ledger reports", settings: "Workspace settings",
};

export const kindIcons = {
  quote: NotebookPen, sale: ShoppingBag, invoice: ReceiptText, purchase: ArrowDownLeft,
  salesReturn: RotateCcw, purchaseReturn: Truck, credit: FileMinus2, debit: FilePlus2,
};

export const navigation = [
  { label: "", items: [{ id: "overview", icon: LayoutDashboard }] },
  { label: "TRANSACTIONS", items: [
    { id: "quote", icon: NotebookPen }, { id: "invoice", icon: ReceiptText },
    { id: "sale", icon: ShoppingBag }, { id: "purchase", icon: ArrowDownLeft }, { id: "returns", icon: RotateCcw },
  ] },
  { label: "DIRECTORY", items: [
    { id: "customers", icon: UsersRound }, { id: "suppliers", icon: Truck }, { id: "products", icon: Package },
  ] },
  { label: "INSIGHTS", items: [{ id: "gst", icon: BadgeIndianRupee }, { id: "ledger", icon: BookOpen }] },
] as const;

export function Brand() {
  return <Image className="brand" src={bay53Logo} alt="Bay53 Billing Desk" sizes="112px" />;
}

export function KindIcon({ kind }: { kind: Kind }) {
  const Icon = kindIcons[kind];
  return <span className={"kind-icon tone-" + kinds[kind].tone}><Icon size={17} strokeWidth={1.8} /></span>;
}

export function documentActionName(kind: Kind, from: Kind) {
  const converts = from === "quote" || (from === "sale" && kind === "invoice");
  return (converts ? "Convert to " : "Create ") + kinds[kind].name.toLowerCase();
}

export function StatusBadge({ status, overdue }: { status: Status; overdue?: boolean }) {
  return <span className={"status status-" + (overdue ? "overdue" : status.toLowerCase())}><i />{status}</span>;
}

export function DocumentStatus({ doc, documents, pending, change, compact = false, today = dateKey() }: {
  doc: BillingDocument; documents: BillingDocument[]; pending: boolean; change: (status: Status) => void; compact?: boolean; today?: string;
}) {
  const id = useId();
  const control = useRef<HTMLSelectElement>(null);
  const [selection, setSelection] = useState<{ value: Status; status: Status; revision?: number } | null>(null);
  const options = documentStatusOptions(doc, documents);
  const selectionAllowed = options.some(option => option.status === selection?.value && !option.disabled);
  const selected = selection?.status === doc.status && selection.revision === doc.revision && selectionAllowed ? selection.value : doc.status;
  const changed = selected !== doc.status;
  const showOverdue = isOverdue(doc, today) && !pending && !changed;
  const statusTone = pending || changed ? "draft" : showOverdue ? "overdue" : doc.status.toLowerCase();
  const linkedHelp = options.some(option => option.disabled) ? "Some statuses are unavailable while linked documents are active." : undefined;
  function apply() {
    if (pending || !changed) return;
    setSelection(null);
    control.current?.focus();
    change(selected);
  }

  return <div className="document-status-picker" data-compact={compact || undefined}>
    <label htmlFor={id} className={compact ? "sr-only" : undefined}>Change status</label>
    <select id={id} ref={control} aria-label={"Change status for " + doc.number} aria-describedby={id + "-help"} title={linkedHelp}
      className={compact ? "status status-" + statusTone : showOverdue ? "status-overdue" : undefined}
      value={pending ? "" : selected} aria-disabled={pending || undefined} aria-busy={pending || undefined}
      onMouseDown={event => { if (pending) event.preventDefault(); }}
      onKeyDown={event => {
        if (pending && event.key !== "Tab" && !event.ctrlKey && !event.metaKey) event.preventDefault();
        if (event.key === "Escape" && changed) setSelection(null);
      }}
      onChange={event => {
        const option = options.find(option => option.status === event.target.value);
        if (!pending && option && !option.disabled) setSelection({ value: option.status, status: doc.status, revision: doc.revision });
      }}>
      {pending && <option value="">Saving…</option>}
      {options.map(({ status, disabled }) => <option key={status} value={status} disabled={disabled}>{status}</option>)}
    </select>
    {changed && !pending && <Button type="button" variant="outline" size="sm" aria-label={"Apply " + selected + " to " + doc.number} onClick={apply}>Apply</Button>}
    <span className="sr-only" id={id + "-help"}>Choose a status, then press Apply. {linkedHelp}</span>
    {pending && <span className="sr-only" role="status">Saving status for {doc.number}</span>}
  </div>;
}

export function EmptyState({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty"><span className="empty-icon"><FileText size={22} /></span><h3>{title}</h3><p>{text}</p>{action}</div>;
}

export function WorkspaceAvatar({ workspace }: { workspace: Workspace }) {
  const initials = workspace.company.name.split(/\s+/).slice(0, 2).map(word => word[0]).join("");
  return <span className="avatar">{initials}</span>;
}

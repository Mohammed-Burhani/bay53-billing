import { ArrowDownLeft, BadgeIndianRupee, FileMinus2, FilePlus2, FileText, LayoutDashboard, NotebookPen, Package, ReceiptText, RotateCcw, ShoppingBag, Truck, UsersRound } from "lucide-react";
import { kinds, type BillingDocument, type Kind, type Workspace } from "@/lib/billing";

export type View = "overview" | "activity" | Kind | "returns" | "customers" | "suppliers" | "products" | "gst" | "settings";
export const viewNames: Record<View, string> = {
  overview: "Overview", activity: "All transactions", quote: "Quotations", sale: "Sales", invoice: "Invoices",
  purchase: "Purchases", returns: "Returns & notes", salesReturn: "Sales returns", purchaseReturn: "Purchase returns",
  credit: "Credit notes", debit: "Debit notes", customers: "Customers", suppliers: "Suppliers", products: "Products",
  gst: "GST reports", settings: "Workspace settings",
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
  { label: "INSIGHTS", items: [{ id: "gst", icon: BadgeIndianRupee }] },
] as const;

export function Mark({ className = "" }: { className?: string }) {
  return <span className={"mark " + className} aria-hidden="true"><i /><i /></span>;
}

export function Brand() {
  return <span className="brand"><Mark /><span>bay<span className="brand-numerals">53</span><small>Billing Desk</small></span></span>;
}

export function KindIcon({ kind }: { kind: Kind }) {
  const Icon = kindIcons[kind];
  return <span className={"kind-icon tone-" + kinds[kind].tone}><Icon size={17} strokeWidth={1.8} /></span>;
}

export function documentActionName(kind: Kind, from: Kind) {
  const converts = from === "quote" || (from === "sale" && kind === "invoice");
  return (converts ? "Convert to " : "Create ") + kinds[kind].name.toLowerCase();
}

export function StatusBadge({ status, overdue }: { status: BillingDocument["status"] | "Converted"; overdue?: boolean }) {
  const display = overdue ? "Overdue" : status;
  return <span className={"status status-" + display.toLowerCase()}><i />{display}</span>;
}

export function EmptyState({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty"><span className="empty-icon"><FileText size={22} /></span><h3>{title}</h3><p>{text}</p>{action}</div>;
}

export function WorkspaceAvatar({ workspace }: { workspace: Workspace }) {
  const initials = workspace.company.name.split(/\s+/).slice(0, 2).map(word => word[0]).join("");
  return <span className="avatar">{initials}</span>;
}

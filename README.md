# Bay53 Billing Desk

An end-to-end billing prototype built with Next.js and local shadcn/ui components.

## Run locally

```sh
bun install
bun run dev
```

Open [localhost:3000](http://localhost:3000). Sign in with username `demo` and password `bay53`, or use **Fill credentials** on the sign-in screen. The sample data initializes on the first successful sign-in. Browser storage keeps changes across reloads and sign-outs. Use a separate browser profile to try a fresh workspace.

## Try a billing workflow

1. Set your business state and print details in **Settings**.
2. Add a customer or supplier and a product in the directory.
3. Create a quotation from **Quick create**. Pick the customer and add a product. Check the place of supply and the live tax total.
4. Save the quotation and choose **Convert to invoice** from its quick actions. Open either document to follow the source link. Mark the invoice paid, or print it to PDF using the browser.
5. Open the invoice and create a sales return or adjustment note. Open a supplier purchase to create a purchase return. Adjust linked return quantities before saving.
6. Use **Ctrl+K** on Windows or **⌘K** on Mac to find records by document number, customer, item, or external reference. Use **GST reports** to switch periods, review working summaries, and export a CSV.

When you select a returning customer or supplier, the editor can suggest items and unit rates from recent bills. It shows the source reference, applies the current product GST, and lets you review the rate before saving. Purchases warn about a matching supplier reference in the same financial year and link to the existing bill. Unfinished work is saved on this device and can be reopened from **Resume drafts** in the overview, **Create new**, or workspace search.

Transaction registers offer **Worklist** and **Table** views with the same search and filters. The Worklist groups bills by date and surfaces the next action, such as marking a bill paid or converting a quotation. Expand a row for line items, dates, links, and other actions. Bay53 remembers the chosen view in this browser.

## Prototype scope

- The prototype stores sample and entered data in the current browser. Demo login uses fixed credentials. Copied reference links open records in the browser profile that contains them.
- Rates can include or exclude GST. The editor calculates CGST with SGST or UTGST for same-region supply, and IGST when the supplier region differs from the place of supply. Tax rates and place of supply are entered by the operator.
- GST reporting shows working GSTR-1, GSTR-3B, HSN/SAC, and register summaries from posted documents. Sales returns and credit notes reduce outward figures, debit notes increase them, and purchase returns reduce recorded input GST. Once a sale has a posted linked invoice, reports use the invoice. These figures require reconciliation before filing.
- Payment tracking records full payment status. Inventory movements, partial payments, e-invoicing, GST portal submission, and multi-user accounts are outside this prototype.

See [AGENTS.md](./AGENTS.md) for the Supabase Auth, database, and TanStack React Query integration plan.

## Enterprise readiness

Use this build for demonstrations and workflow trials with sample data. Before using it as a billing system of record, verify these areas against the business's requirements:

- **Identity and access** with managed accounts, enforced organization isolation, permissions, and approval rules.
- **Financial record integrity** with server-side validation, transactional numbering and posting, an audit trail, and tested reconciliation and correction workflows.
- **Tax and accounting workflows** with validated GST reports, applicable statutory integrations, and the payment, inventory, or ledger features the business relies on.
- **Operations** with backups and restore drills, monitoring, load and security testing, and a support process.

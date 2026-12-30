# Bay53 Billing Desk

Bay53 is a Next.js billing workspace for quotations, sales, invoices, purchases, returns, credit and debit notes, and GST summaries.

## Resume on a new machine

Install Git, Node.js 24, and Bun. The Bun version is declared in [package.json](./package.json).

```sh
git clone --branch main https://github.com/Mohammed-Burhani/bay53-billing.git
cd bay53-billing
bun install --frozen-lockfile
```

1. Copy [.env.example](./.env.example) to `.env.local`. The template targets the existing Supabase project `xghyqptyvatpductvted`. Copy its **publishable key** from the Supabase Dashboard into `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. The app only needs the project URL and publishable key. Keep `.env.local`, service-role keys, and database passwords out of Git.
2. Run `bun dev` and open [localhost:3000](http://localhost:3000/). Sign in with the same email/password account to continue in your existing organization. An additional account needs its own organization membership. Creating an organization starts an empty workspace. Cloud drafts follow your account within the organization. Browser-only records from the original prototype require a separate import.
3. For a fresh coding session, open the clone and start with [AGENTS.md](./AGENTS.md). To restore the pinned Leon design skill, run `npx skills install --frozen-lockfile --agent codex` at the repo root. [Skills CLI install reference](https://github.com/vercel-labs/skills/blob/main/docs/commands.md).

## Supabase environments

Use an isolated Supabase project or branch for schema changes or test billing records. Update both values in `.env.local` to target that environment. Apply the repository migrations before deploying the matching app build.

For an authorized schema update, install the Supabase CLI, sign in with `supabase login`, and run the following. Replace `PROJECT_REF` with the intended environment’s reference and review the dry run before applying.

```sh
supabase link --project-ref PROJECT_REF
supabase migration list
supabase db push --dry-run
supabase db push
```

For new environments, enable email/password sign-in and allow the exact callback URL for each app origin. For `bun dev`, use `http://localhost:3000/auth/callback`. The hosted project’s Auth settings are managed in the Dashboard. The callback handles both PKCE codes and token hashes. [Supabase Next.js Auth guide](https://supabase.com/docs/guides/auth/server-side/nextjs).

Supabase dashboard, CLI, and optional Codex MCP access are authenticated separately from the billing app. Reconnect them on the new machine as needed. [Supabase MCP setup](https://supabase.com/docs/guides/ai-tools/mcp).

## Continue development

| Area | Entry point |
| --- | --- |
| App shell, navigation, and global search | [components/billing-app.tsx](./components/billing-app.tsx) |
| Auth sessions and email confirmation | [proxy.ts](./proxy.ts), [app/auth/callback/route.ts](./app/auth/callback/route.ts) |
| Billing rules, conversions, totals, and snapshots | [lib/billing.ts](./lib/billing.ts) |
| React Query reads and writes | [lib/billing-queries.ts](./lib/billing-queries.ts), [lib/workspace.ts](./lib/workspace.ts) |
| Database schema, RLS, numbering, and RPCs | [supabase/migrations/](./supabase/migrations/) |

Run `bun run lint` and `bun run build` before publishing. For billing changes, use a test workspace to check draft recovery, quotation conversion, mixed-unit invoice printing, linked returns, duplicate supplier references, and access from a separate organization. For query changes, check search and paging in both the transaction registers and editor pickers.

Run [billing_safety.sql](./supabase/tests/billing_safety.sql) and [unit_conversions.sql](./supabase/tests/unit_conversions.sql) with `psql -v ON_ERROR_STOP=1` against an isolated migrated database. Both use authenticated roles and roll back their sample records.

## Bill Upload

Apply the migrations in filename order through [20261224120000_bill_upload_imports.sql](./supabase/migrations/20261224120000_bill_upload_imports.sql). This migration follows the invoice payment details migration and adds import review queries and transactional posting. Use an isolated Supabase project, branch, or local stack for the walkthrough and SQL tests.

Set `GEMINI_API_KEY` in the Next.js server environment. `GEMINI_BILL_MODEL` is optional and defaults to `gemini-3.1-flash-lite`. Keep the key server-side. Without a Gemini key, users can still preview a file, save it locally, and enter its details manually. Configure the hosting proxy and runtime to accept 10 MB request bodies. [Gemini document processing](https://ai.google.dev/gemini-api/docs/document-processing).

1. Open **Invoices** and choose **Bill Upload**. Take a photo or choose a single JPEG, PNG, WebP or PDF up to 10 MB. Confirm the original in the preview. Camera preview requires HTTPS or localhost and permission to use the camera.
2. Use **Save draft** to capture bills consecutively. **Drafts (N)** beside **Bill Upload** stores and counts uploads in the current browser for this account, workspace and document kind. Ordinary editor drafts still appear in the workspace toolbar and sync through Supabase.
3. Resume a draft and choose **Read with Gemini** to send that file to Gemini. Review its parties, items and amounts. Choose eligible source records and map their lines for linked returns or notes. Approving a new party or product adds it only when the bill is successfully created. New products created through Bill Upload start without stock tracking.
4. Use **Save ready draft** for later, or **Confirm & create invoice** to post now. In **Drafts**, select reviewed invoices and use **Create selected invoices**. Independent bills continue if an earlier one fails. An interrupted save offers **Check saved result**. Use **View**, **Print**, or **Find in register** from the posted result. A paid cash invoice also has a printable **Cash receipt** in its detail view.
5. For the reference sample, use a same-state invoice dated 22 March 2023 with reference `TC/2022-23/68309`, buyer JBM AUTO LTD, and 20 LTR of TINNER at ₹115 with 18% exclusive GST. The taxable amount is ₹2,300 and the total is ₹2,714. For historical samples, use a product whose stock tracking permits the document date. Bay53 prevents stock changes for bills dated before tracking began.

Run `bun test`, `bun run lint`, `bunx tsc --noEmit`, and `bun run build`. Run [bill_upload_imports.sql](./supabase/tests/bill_upload_imports.sql) and [ledger_payment_dates.sql](./supabase/tests/ledger_payment_dates.sql) with `psql -v ON_ERROR_STOP=1` against the isolated database. The upload tests cover the reference sample, rollback, idempotent retry, directory reuse, duplicate references, charges, stock approval and organization isolation.

## Billing workflow

1. Set the business details in **Settings** and add customers, suppliers, and products. Keep billing and shipping addresses on the customer record. Enter a description for each product. It appears below the item name on new document lines and in Print / PDF. Give each distinguishable model or variant a unique SKU and fill in the category, brand, size, color, and material as needed.
2. Open a quotation, sale, purchase, or invoice. Choose the customer or supplier, or use **Add customer** or **Add supplier** to save and select someone while the bill stays open. Use **Add item** to find an existing product or **New item** to save and use a new one. A search with no matches also offers to create the record from the name you entered. Expand an item’s options to edit HSN, GST or discount, or to duplicate the line.
3. Convert the quotation to a sale or invoice, then follow the linked documents in either direction. The database assigns numbers when saving. Use **Mark paid** to record full payment. For an invoice, select Cash, Bank, Cheque, or UPI and enter the payment date and an optional reference number. Use **Print / PDF** to save a printable copy.
4. Use the original invoice or purchase to start a linked return. The database checks remaining quantities, keeps tax settings and original rates, and checks duplicate supplier references even if somebody posts another bill first.
5. Use **Ctrl+K** or **⌘K** for global search, quick create, and unfinished drafts. Open a row's **Actions** menu for payments, editing, printing, and linked documents. Directory listings, transaction registers, and editor pickers search and paginate in Supabase.
6. Use **GST reports** to review the monthly GST register, GSTR-1, GSTR-3B, and HSN/SAC working summaries and export a CSV.

Open workspace pages, documents, and editors from the tab bar above the toolbar. With a tab focused, use **Left** and **Right** to move between tabs, **Enter** to switch, **Down** to enter the active page, and **Delete** to close the focused tab. To update a status, choose a value in the **Status** column or under **Change status** in the document, then select **Apply**. **Converted** and **Overdue** appear with the document details and as filters in the relevant registers.

Choose the unit you count the product in from **Stock unit**, and enter the price for one of that unit. Under **Unit Conversion**, add any other unit you buy or sell it in and enter how much stock one of those units represents. If you keep onions in kilograms and one onion weighs 0.12 kg, choose **kg** for stock, add **pcs** as a billing unit, and enter **0.12 kg per piece**. Choose **pcs** on the bill and enter 100. Bay53 shows **Stock quantity 12 kg** and deducts 12 kg when you post the sale, or adds 12 kg when you post a purchase. A quotation shows the equivalent stock quantity without changing the balance. Use **Add conversion** on a new bill line to set up a missing conversion. Saved documents and linked returns keep the original billing units and amounts.

For a new physical product, leave **Track stock** selected and enter the quantity you counted in the stock unit. For a product already in the directory, edit it and choose **Start tracking stock**. Enter older bills before taking the opening count. From then on, posting purchases and sales returns adds stock, and posting an invoice, sale, or purchase return deducts it. A sale converted to an invoice counts once. Use **Record physical count** after a recount or to record damaged stock with a reason. Custom lines and untracked products leave the stock balance alone.

If the connection drops while saving a document, use **Retry save** in the same editor. Bay53 checks which version was already recorded before writing it again. If you have closed the editor, check the transaction register before entering another copy.

If a sale or invoice would leave tracked stock below zero, Bay53 shows the stock on hand, the amount needed, and the balance after posting for each short item. Choose **Review quantities** to keep working in the editor, or explicitly post with negative stock. Products and stock history show the shortage until incoming stock or a physical count corrects it.

Invoices display and print the saved billing and shipping addresses. Changing a master record preserves the addresses on issued documents. For an older invoice with a blank address, edit it and choose **Use saved billing address**, or enter the address directly, then save.

## Data and access

The organization creator becomes an owner. A project administrator can provision membership in `billing_members` for additional, verified Supabase user IDs. Members can read and write billing records within their organization. Owners can change the business profile. Drafts and preferences are private to the account and organization.

Migrations enforce organization-scoped row-level security in Postgres. Authenticated clients save documents through a transactional RPC. It allocates numbers by organization and document type, prevents duplicate supplier bills and conflicting conversions, enforces linked return quantities, and rejects stale revisions. The React Query cache is scoped to the signed-in user and organization.

GST summaries use operator-entered rates and place of supply and require reconciliation before filing. Payment tracking records full payment status. See [AGENTS.md](./AGENTS.md) for code and migration guidance.

Open **Ledger reports** for customer and supplier balances or a statement for one account. Choose the period, open source bills from the statement, or export and print the report. The opening balance uses posted activity before the selected period. Full payments appear on their recorded payment date. Use **Edit** on older paid bills to enter a missing payment date. If a sale is invoiced later, the statement offsets the earlier sale on the invoice date so the two documents count once.

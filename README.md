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
2. Run `bun dev` and open [localhost:3000](http://localhost:3000/). Sign in with the same email/password account to continue in your existing organization. An additional account needs its own organization membership. Creating an organization starts an empty workspace. Cloud drafts and the Worklist/Table preference follow your account within the organization. Browser-only records from the original prototype require a separate import.
3. For a fresh coding session, open the clone and start with [AGENTS.md](./AGENTS.md). To restore the pinned Leon design skill, run `npx skills install --frozen-lockfile --agent codex` at the repo root. [Skills CLI install reference](https://github.com/vercel-labs/skills/blob/main/docs/commands.md).

## Supabase environments

The shared project already has migrations `20261212125246` and `20261212132514`. Running the app against it requires no migration step. Use an isolated Supabase project or branch for schema changes or test billing records. Update both values in `.env.local` to target that environment.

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

## Billing workflow

1. Set the business details in **Settings** and add customers, suppliers, and products. Keep billing and shipping addresses on the customer record. Give each distinguishable model or variant a unique SKU and fill in the category, brand, size, color, and material as needed.
2. Create a quotation or invoice and choose the customer using the searchable picker. Select **Add item** to find products by name, SKU, HSN, or classification. Use the arrow keys and Enter to add a result. Expand an item’s options to edit HSN, GST or discount, or to duplicate the line.
3. Convert the quotation to a sale or invoice, then follow the linked documents in either direction. The database assigns numbers when saving. Use **Mark paid** to record full payment or **Print / PDF** to save a printable copy.
4. Use the original invoice or purchase to start a linked return. The database checks remaining quantities, keeps tax settings and original rates, and checks duplicate supplier references even if somebody posts another bill first.
5. Use **Ctrl+K** or **⌘K** for global search, quick create, and unfinished drafts. Transaction registers offer a date-grouped **Worklist** and **Table** with shared filters. Directory listings, transaction registers, and editor pickers search and paginate in Supabase.
6. Use **GST reports** to review the monthly GST register, GSTR-1, GSTR-3B, and HSN/SAC working summaries and export a CSV.

Set the product rate per base unit. Add alternate units by specifying how many base units each contains. For example, when the base unit is `pcs` and the conversion is `1 box = 12 pcs`, selecting `box` multiplies the rate by 12. You can bill in boxes and pieces on separate lines and override the rate on either line. Linked returns use the original billing unit.

Invoices display and print the saved billing and shipping addresses. Changing a master record preserves the addresses on issued documents. For an older invoice with a blank address, edit it and choose **Use saved billing address**, or enter the address directly, then save.

## Data and access

The organization creator becomes an owner. A project administrator can provision membership in `billing_members` for additional, verified Supabase user IDs. Members can read and write billing records within their organization. Owners can change the business profile. Drafts and preferences are private to the account and organization.

Migrations enforce organization-scoped row-level security in Postgres. Authenticated clients save documents through a transactional RPC. It allocates numbers by organization and document type, prevents duplicate supplier bills and conflicting conversions, enforces linked return quantities, and rejects stale revisions. The React Query cache is scoped to the signed-in user and organization.

GST summaries use operator-entered rates and place of supply and require reconciliation before filing. Payment tracking records full payment status. See [AGENTS.md](./AGENTS.md) for code and migration guidance.

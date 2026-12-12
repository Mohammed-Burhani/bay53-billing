# Bay53 Billing Desk

Bay53 is a Next.js billing workspace for quotations, sales, invoices, purchases, returns, credit and debit notes, and GST summaries.

## Set up Supabase

1. From the project’s **API Keys** settings, copy the project URL and publishable key into `.env.local` using [.env.example](./.env.example) as a template. The application uses the signed-in user’s token with row-level security.
2. With the Supabase CLI authorized for the project, link it and apply versioned migrations.

   ```sh
   supabase link --project-ref xghyqptyvatpductvted
   supabase db push
   ```

3. In Supabase Auth, enable email/password sign-in and add the exact application origin plus `/auth/callback` to the redirect allow list. The local default is `http://localhost:3000/auth/callback`. The callback supports both PKCE codes and email token hashes. Follow the [Supabase Next.js Auth guide](https://supabase.com/docs/guides/auth/server-side/nextjs) when customizing email templates.
4. Run `bun install` and `bun dev`. Open [localhost:3000](http://localhost:3000/), create or sign in to a Supabase account, then create a billing workspace.

A workspace starts empty. Earlier browser-only prototype records need a separate data migration. Drafts and the Worklist/Table preference follow the signed-in account within each workspace.

## Billing workflow

1. Set the business details in **Settings** and add customers, suppliers, and products.
2. Create a quotation. Choose a party, add items, and review the place of supply and live GST total. Returning parties can reuse rates from recent transactions.
3. Convert the quotation to a sale or invoice, then follow the linked documents in either direction. The database assigns numbers when saving. Use **Mark paid** to record full payment or **Print / PDF** to save a printable copy.
4. Use the original invoice or purchase to start a linked return. The database checks remaining quantities, keeps tax settings and original rates, and checks duplicate supplier references even if somebody posts another bill first.
5. Use **Ctrl+K** or **⌘K** for global search, quick create, and unfinished drafts. The transaction registers offer a date-grouped **Worklist** and **Table** with shared filters.
6. Use **GST reports** to review the monthly GST register, GSTR-1, GSTR-3B, and HSN/SAC working summaries and export a CSV.

## Data and access

The organization creator becomes an owner. A project administrator can provision membership in `billing_members` for additional, verified Supabase user IDs. Members can read and write billing records within their organization. Owners can change the business profile. Drafts and preferences are private to the account and organization.

Migrations enforce organization-scoped row-level security in Postgres. Authenticated clients save documents through a transactional RPC. It allocates numbers by organization and document type, prevents duplicate supplier bills and conflicting conversions, enforces linked return quantities, and rejects stale revisions. The React Query cache is scoped to the signed-in user and organization.

GST summaries use operator-entered rates and place of supply and require reconciliation before filing. Payment tracking records full payment status. See [AGENTS.md](./AGENTS.md) for code and migration guidance.

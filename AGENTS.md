<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->

## Bay53 Billing

- Start a fresh session with the setup, Supabase environment, and verification instructions in [README.md](./README.md). Restore the pinned Leon design skill from `skills-lock.json` for design work.
- Build billing in the existing Next.js App Router. Use Supabase Auth with email/password and cookie-backed sessions. Billing data, account drafts, and view preferences belong in Supabase.
- Cover quotations, sales, invoices, purchases, sales returns, purchase returns, credit and debit notes, customer/supplier/product masters, and GST summaries. Preserve document numbers and bidirectional source references across conversions and returns.
- Prioritize global reference search, keyboard access, quick create, quick convert, editable line items with live totals, and reusable master data. Use local shadcn/ui components and apply the Leon taste skill to navigation, visual hierarchy, and feedback.
- Keep unfinished edits recoverable without posting them or assigning a final document number. Reuse a party's recent item and unit-rate history with an explicit source. Check for duplicate supplier references while editing and again when saving.
- Keep the transaction Worklist and Table switchable over the same filtered records. Surface common document actions in the Worklist and keep additional actions in the expandable row.
- Keep GST calculation and document display rules in `lib/billing.ts`. Use INR, explicit place of supply, and stored line and party snapshots so edits to master records preserve existing transactions.
- Store invoice billing and shipping addresses as document snapshots. Store SKU, classifications, billing unit, conversion factor, and unit rate on each line. Preserve these values through conversions and linked returns. Search and paginate directory records, editor pickers, and transaction registers in Supabase.
- Use organization- and account-scoped TanStack React Query keys in `lib/workspace.ts`. Validate cross-organization access with real authenticated roles. Allocate document numbers and enforce save, conversion, and linked-return invariants in the transactional Supabase RPC. Keep deployment changes in versioned migrations and validate GST reports before filing.

"use client";

import { useEffect, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { addMonths, dateKey, shiftedDate, type BillingDocument, type Kind, type Party, type PartyRole, type Product } from "./billing";
import { ledgerKinds } from "./ledger";
import type { BillItem, BillParty } from "./bill-extraction";
import type { BillDuplicate } from "./workspace";
import { checked, dataKey, documentKey, useScope, type Scope } from "./workspace";

export type DirectoryType = "customers" | "suppliers" | "products";
export const registerPageSize = 25;
type Page<T> = { rows: T[]; total: number };
type RegisterPage = Page<BillingDocument> & { related: BillingDocument[] };
type RegisterFilter = {
  kinds?: Kind[]; query?: string; status?: string; page?: number; size?: number; target?: Kind;
  partyId?: string; before?: string; history?: boolean; enabled?: boolean;
};

export function useLookupQuery(value: string) {
  const [query, setQuery] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(value.trim().replace(/\s+/g, " ")), 180);
    return () => window.clearTimeout(timer);
  }, [value]);
  return query;
}

export function useDirectoryPage<T extends Party | Product>(type: DirectoryType, query: string, page = 0, size = registerPageSize, enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: [...dataKey(scope), "directory", type, query, page, size],
    queryFn: async ({ signal }) => {
      if (/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(query)) {
        const found = checked<{ data: T } | null>(await scope.client.from(type === "products" ? "billing_products" : "billing_parties")
          .select("data").eq("organization_id", scope.organizationId).eq("id", query).abortSignal(signal).maybeSingle());
        const item = found?.data;
        const rows = item && (!("role" in item) || item.role + "s" === type) ? [item] : [];
        return { rows, total: rows.length };
      }
      return checked<Page<T>>(await scope.client.rpc("billing_directory_page", {
        p_org: scope.organizationId, p_type: type, p_query: query, p_offset: page * size, p_limit: size,
      }).abortSignal(signal));
    },
    enabled, placeholderData: keepPreviousData,
  });
}

export function useDirectoryRecord(type: DirectoryType, id?: string) {
  const scope = useScope();
  return useQuery({
    queryKey: [...dataKey(scope), "directory-record", type, id],
    queryFn: async ({ signal }) => checked<{ data: Party | Product } | null>(await scope.client
      .from(type === "products" ? "billing_products" : "billing_parties").select("data")
      .eq("organization_id", scope.organizationId).eq("id", id!).abortSignal(signal).maybeSingle())?.data ?? null,
    enabled: !!id,
  });
}

export function useDocumentPage({ kinds, query = "", status = "", page = 0, size = registerPageSize, target, partyId, before, history = false, enabled = true }: RegisterFilter = {}) {
  const scope = useScope();
  const today = dateKey();
  return useQuery({
    queryKey: [...dataKey(scope), "register", kinds, query, status, page, size, target, partyId, before, history, today],
    queryFn: async ({ signal }) => checked<RegisterPage>(await scope.client.rpc("billing_document_page", {
      p_org: scope.organizationId, p_kinds: kinds ?? null, p_query: query, p_status: status, p_today: today,
      p_offset: page * size, p_limit: size, p_target: target ?? null, p_party_id: partyId ?? null, p_before: before ?? null, p_history: history,
    }).abortSignal(signal)),
    enabled, placeholderData: keepPreviousData,
  });
}

function documentRows(scope: Scope) {
  return scope.client.from("billing_documents").select("data").eq("organization_id", scope.organizationId);
}

async function documentRow(scope: Scope, id: string, signal: AbortSignal) {
  return checked<{ data: BillingDocument } | null>(await documentRows(scope).eq("id", id).abortSignal(signal).maybeSingle())?.data ?? null;
}

async function collectDocuments(read: (from: number, to: number) => PromiseLike<{ data: { data: BillingDocument }[] | null; error: { message: string } | null }>) {
  const size = 250;
  const items: BillingDocument[] = [];
  for (let offset = 0; ; offset += size) {
    const page = checked(await read(offset, offset + size - 1));
    items.push(...page.map(row => row.data));
    if (page.length < size) return items;
  }
}

export function useLedgerDocuments(role: PartyRole, through: string) {
  const scope = useScope();
  return useQuery({
    queryKey: [...dataKey(scope), "ledger", role, through],
    queryFn: ({ signal }) => collectDocuments((from, to) => documentRows(scope)
      .in("kind", ledgerKinds[role]).neq("status", "Draft").neq("status", "Void")
      .lte("issued_on", through).order("issued_on").order("id").range(from, to).abortSignal(signal)),
    enabled: !!through,
  });
}

export function useDocumentContext(id?: string) {
  const scope = useScope();
  return useQuery({
    queryKey: documentKey(scope, id),
    queryFn: ({ signal }) => documentContext(scope, id!, signal),
    enabled: !!id,
  });
}

async function documentContext(scope: Scope, id: string, signal: AbortSignal) {
  const doc = await documentRow(scope, id, signal);
  if (!doc) return null;
  const [source, children] = await Promise.all([
    doc.sourceId ? documentRow(scope, doc.sourceId, signal) : null,
    collectDocuments((from, to) => documentRows(scope).eq("source_id", id).order("id").range(from, to).abortSignal(signal)),
  ]);
  return { doc, related: source ? [source, ...children] : children };
}

export function useLoadDocument() {
  const scope = useScope();
  const cache = useQueryClient();
  return (id: string) => cache.fetchQuery({
    queryKey: documentKey(scope, id), queryFn: ({ signal }) => documentContext(scope, id, signal), staleTime: 0,
  });
}

export function useBillingAnalytics(enabled: boolean, month?: string) {
  const scope = useScope();
  const today = dateKey();
  const monthStart = today.slice(0, 7) + "-01";
  const weekStart = shiftedDate(today, -6);
  const start = month ? month + "-01" : weekStart < monthStart ? weekStart : monthStart;
  const end = month ? addMonths(month, 1) + "-01" : undefined;
  return useQuery({
    queryKey: [...dataKey(scope), "analytics", month ?? "overview", today],
    queryFn: async ({ signal }) => {
      const documents = await collectDocuments((from, to) => {
        const query = documentRows(scope);
        if (end) query.gte("issued_on", start).lt("issued_on", end);
        else query.or("issued_on.gte." + start + ",and(kind.in.(invoice,purchase),status.eq.Unpaid),and(kind.eq.quote,status.in.(Sent,Accepted))");
        return query.order("id").range(from, to).abortSignal(signal);
      });
      const latest = end ? [] : checked<{ data: BillingDocument }[]>(await documentRows(scope)
        .order("issued_on", { ascending: false }).order("number", { ascending: false }).limit(5).abortSignal(signal)).map(row => row.data);
      const inputs = [...documents, ...latest];
      const sourceIds = [...new Set(inputs.filter(doc => doc.kind === "sale" || doc.kind === "quote").map(doc => doc.id))];
      const following: BillingDocument[] = [];
      for (let from = 0; from < sourceIds.length; from += 80) {
        following.push(...await collectDocuments((offset, last) => documentRows(scope).in("source_id", sourceIds.slice(from, from + 80))
          .in("kind", ["sale", "invoice"]).neq("status", "Void").order("id").range(offset, last).abortSignal(signal)));
      }
      const earlier: BillingDocument[] = [];
      if (end) {
        const inPeriod = new Set(inputs.map(doc => doc.id));
        const conversionSources = [...new Set(inputs.flatMap(doc => doc.kind === "invoice" && doc.sourceId && !inPeriod.has(doc.sourceId) ? [doc.sourceId] : []))];
        for (let from = 0; from < conversionSources.length; from += 80) {
          const sources = checked<{ data: BillingDocument }[]>(await documentRows(scope).eq("kind", "sale")
            .in("id", conversionSources.slice(from, from + 80)).abortSignal(signal));
          earlier.push(...sources.map(row => row.data));
        }
      }
      return [...new Map([...inputs, ...following, ...earlier].map(doc => [doc.id, doc])).values()];
    },
    enabled,
  });
}

export function useProductsById(ids: string[]) {
  const scope = useScope();
  return useQuery({
    queryKey: [...dataKey(scope), "product-set", ids],
    queryFn: async ({ signal }) => checked<{ data: Product }[]>(await scope.client.from("billing_products").select("data")
      .eq("organization_id", scope.organizationId).in("id", ids).abortSignal(signal)).map(row => row.data),
    enabled: ids.length > 0,
  });
}

export function useSupplierDuplicate(partyId: string, date: string, reference: string, id: string, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: [...dataKey(scope), "duplicate-purchase", partyId, date, reference, id],
    queryFn: async ({ signal }) => checked<BillingDocument | null>(await scope.client.rpc("billing_duplicate_purchase", {
      p_org: scope.organizationId, p_party: partyId, p_date: date, p_reference: reference, p_id: id || null,
    }).abortSignal(signal)),
    enabled: enabled && !!partyId && !!date && !!reference,
  });
}

export async function readBillCandidates(scope: Scope, role: PartyRole, party: BillParty, items: BillItem[], signal: AbortSignal) {
  return checked<{ parties: Party[]; products: Product[][] }>(await scope.client.rpc("billing_bill_candidates", {
    p_org: scope.organizationId, p_role: role, p_party_name: party.name, p_gstin: party.gstin,
    p_lines: items.map(item => ({ name: item.name, sku: item.sku })),
  }).abortSignal(signal));
}

export function useBillImportDuplicate(kind: Kind, partyId: string, date: string, reference: string, id: string, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: [...dataKey(scope), "bill-import-duplicate", kind, partyId, date, reference, id],
    queryFn: async ({ signal }) => checked<BillDuplicate | null>(await scope.client.rpc("billing_bill_import_duplicate", {
      p_org: scope.organizationId, p_kind: kind, p_party: partyId || null, p_date: date, p_reference: reference, p_id: id,
    }).abortSignal(signal)),
    enabled: enabled && !!reference && !!date && (kind !== "purchase" || !!partyId),
  });
}

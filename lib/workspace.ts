"use client";

import { createContext, createElement, useContext, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { paise, totals, type BillingDocument, type Company, type Kind, type Party, type Product, type Workspace } from "./billing";
import { normalizedBillText, type BillImportRequest } from "./bill-review";
import { BillingConnectionError, isTemporaryFailure } from "./supabase/request";

export type EditorDraft = { key: string; doc: BillingDocument; updatedAt: number };
export type DocumentListMode = "worklist" | "table";
export type Organization = { id: string; profile: Company };
export type Scope = { client: SupabaseClient; organizationId: string; userId: string };
export type Stock = { product_id: string; unit: string; quantity: number; revision: number };
export type StockShortage = { productId: string; name: string; unit: string; available: string; required: string; balance: string };
export type DocumentSave = { doc: BillingDocument; draftKey?: string; stockShortageApproval?: StockShortage[] };

export class StockShortageError extends Error {
  constructor(readonly shortages: StockShortage[]) {
    super("Review the stock shortages before posting.");
  }
}

export type BillDuplicate = { id: string; number: string; kind: Kind };

export class BillDuplicateError extends Error {
  constructor(readonly document: BillDuplicate) {
    super("This printed reference was already recorded as " + document.number + ".");
  }
}

export class BillScopeChanged extends Error {
  constructor() { super("The active billing account or workspace changed."); }
}

export function verifyBillImport(saved: BillingDocument | null, request: BillImportRequest) {
  const unverified = "Bay53 could not verify the complete bill. Keep this draft and check its saved result before retrying.";
  if (!saved) throw new BillingConnectionError(unverified);
  const { doc, newParty, newProducts } = request;
  const partyMatches = saved.party?.id === doc.party.id || !!(newParty && saved.party?.id &&
    normalizedBillText(saved.party.name) === normalizedBillText(newParty.name) && saved.party.gstin === newParty.gstin &&
    saved.party.state === newParty.state && normalizedBillText(saved.party.address) === normalizedBillText(newParty.address));
  const linesMatch = Array.isArray(saved.lines) && saved.lines.length === doc.lines.length && saved.lines.every((line, index) => {
    const reviewed = doc.lines[index];
    const proposed = newProducts.find(product => product.id === reviewed.productId);
    const productMatches = line.productId === reviewed.productId || !!(line.productId && proposed &&
      normalizedBillText(line.sku) === normalizedBillText(proposed.sku));
    return productMatches && line.id === reviewed.id && line.description === reviewed.description && line.name === reviewed.name &&
      line.sourceLineId === reviewed.sourceLineId && line.unit === reviewed.unit && line.price === reviewed.price &&
      line.hsn === reviewed.hsn && line.unitFactor === reviewed.unitFactor &&
      line.discount === reviewed.discount && line.gst === reviewed.gst && line.quantity === reviewed.quantity;
  });
  const adjustments = saved.billImport;
  const expected = doc.billImport;
  const chargesMatch = !!adjustments && !!expected && adjustments.roundOff === expected.roundOff &&
    adjustments.charges.length === expected.charges.length && adjustments.charges.every((charge, index) =>
      charge.name === expected.charges[index].name && charge.hsn === expected.charges[index].hsn &&
      charge.amount === expected.charges[index].amount && charge.gst === expected.charges[index].gst);
  if (saved.id !== doc.id || !saved.number || saved.kind !== doc.kind || saved.reference !== doc.reference ||
    saved.status !== doc.status || saved.date !== doc.date || saved.due !== doc.due || saved.sourceId !== doc.sourceId || saved.place !== doc.place ||
    saved.taxMode !== doc.taxMode || saved.paidOn !== doc.paidOn || saved.paymentMode !== doc.paymentMode ||
    (saved.paymentReference ?? "") !== (doc.paymentReference?.trim() ?? "") || !partyMatches || !linesMatch ||
    (saved.billingAddress ?? "") !== (doc.billingAddress?.trim() ?? "") ||
    (saved.shippingAddress ?? "") !== (doc.shippingAddress?.trim() ?? "") ||
    adjustments?.order !== expected?.order || !chargesMatch ||
    paise(totals(saved).total) !== paise(totals(doc).total))
    throw new BillingConnectionError(unverified);
  return saved;
}

export function usePostBillImport() {
  const scope = useScope();
  const cache = useQueryClient();
  return async (request: BillImportRequest, active: () => boolean, approval?: StockShortage[], reconcileOnly = false) => {
    if (!active()) throw new BillScopeChanged();
    const { data, error } = await scope.client.auth.getUser();
    if (!active() || (data.user && data.user.id !== scope.userId)) throw new BillScopeChanged();
    if (error || !data.user) throw new BillingConnectionError("Could not verify your sign-in. Sign in again before checking this bill.");
    async function reconcile() {
      const result = checked<BillingDocument | null>(await scope.client.rpc("billing_bill_import_receipt", {
        p_org: scope.organizationId, p_id: request.doc.id,
      }));
      return result ? verifyBillImport(result, request) : null;
    }
    function finish(saved: BillingDocument | null) {
      if (saved) {
        void cache.invalidateQueries({ queryKey: dataKey(scope) });
      }
      return saved;
    }
    const previous = await reconcile();
    if (previous || reconcileOnly) return finish(previous);
    if (!active()) throw new BillScopeChanged();
    const result = await scope.client.rpc("billing_import_bill", {
      p_org: scope.organizationId, p_id: request.doc.id, p_user: scope.userId,
      p_request: request, p_approval: approval ?? null,
    });
    if (result.error?.hint === "bay53_import_duplicate") {
      const duplicate = JSON.parse(result.error.details) as BillDuplicate;
      throw new BillDuplicateError(duplicate);
    }
    if (result.error?.hint === "bay53_stock_shortage") {
      const shortages = readStockShortages(result.error.details);
      if (shortages) throw new StockShortageError(shortages);
    }
    if (result.error && isTemporaryFailure(result.status, result.error.code)) {
      const saved = await reconcile();
      if (saved) return finish(saved);
      throw new BillingConnectionError("The save result is uncertain. Check the saved result before retrying this bill.");
    }
    return finish(verifyBillImport(checked<BillingDocument>(result), request));
  };
}

function readStockShortages(details: string): StockShortage[] | undefined {
  try {
    const shortages: unknown = JSON.parse(details);
    if (Array.isArray(shortages) && shortages.length && shortages.every(item =>
      item && ["productId", "name", "unit", "available", "required", "balance"].every(key => typeof item[key] === "string"))) {
      return shortages;
    }
  } catch {
    return undefined;
  }
}
type StockChange = { revision: number; change: number; balance: number; reason: string | null; document: { number: string } | null };

const WorkspaceContext = createContext<Scope | null>(null);
export function WorkspaceScope({ value, children }: { value: Scope; children: ReactNode }) {
  return createElement(WorkspaceContext.Provider, { value }, children);
}

export function useScope() {
  const scope = useContext(WorkspaceContext);
  if (!scope) throw new Error("Select a billing workspace.");
  return scope;
}

const orgKey = (userId: string) => ["billing", userId, "organizations"] as const;
export const dataKey = (scope: Scope) => ["billing", scope.userId, scope.organizationId, "data"] as const;
const workspaceKey = (scope: Scope) => [...dataKey(scope), "workspace"] as const;
export const documentKey = (scope: Scope, id?: string) => [...dataKey(scope), "document", id] as const;
const draftsKey = (scope: Scope) => ["billing", scope.userId, scope.organizationId, "drafts"] as const;
const layoutKey = (scope: Scope) => ["billing", scope.userId, scope.organizationId, "list-view"] as const;
const writeScope = (scope: Scope) => ({ id: "billing:" + scope.userId + ":" + scope.organizationId });

export function checked<T>(result: { data: T | null; status?: number; error: { message: string; code?: string } | null }): T {
  if (result.error) {
    if (isTemporaryFailure(result.status, result.error.code)) throw new BillingConnectionError();
    throw new Error(result.error.message);
  }
  return result.data as T;
}

export function useOrganizations(client: SupabaseClient, userId: string) {
  return useQuery({
    queryKey: orgKey(userId),
    queryFn: async ({ signal }) => checked<Organization[]>(await client.from("billing_organizations").select("id,profile").order("id").abortSignal(signal)),
  });
}

export function useCreateOrganization(client: SupabaseClient, userId: string) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async ({ name, state, requestId }: { name: string; state: string; requestId: string }) =>
      checked<string>(await client.rpc("billing_create_organization", { p_name: name, p_state: state, p_request_id: requestId })),
    retry: (count, error) => count < 1 && error instanceof BillingConnectionError,
    onSuccess: () => { void cache.invalidateQueries({ queryKey: orgKey(userId) }); },
  });
}

export function useWorkspace() {
  const scope = useScope();
  return useQuery({
    queryKey: workspaceKey(scope),
    queryFn: async ({ signal }): Promise<Workspace> => {
      const { profile } = checked<{ profile: Company }>(await scope.client.from("billing_organizations")
        .select("profile").eq("id", scope.organizationId).abortSignal(signal).single());
      return { company: profile, parties: [], products: [], documents: [] };
    },
  });
}

export function useDraftQuery() {
  const scope = useScope();
  return useQuery({
    queryKey: draftsKey(scope),
    queryFn: async ({ signal }) => {
      const result = await scope.client.from("billing_drafts").select("data,draft_key,updated_at")
        .eq("organization_id", scope.organizationId).eq("user_id", scope.userId).order("updated_at", { ascending: false }).abortSignal(signal);
      return checked<{ data: BillingDocument; draft_key: string; updated_at: string }[]>(result).map<EditorDraft>(
        row => ({ key: row.draft_key, doc: row.data, updatedAt: Date.parse(row.updated_at) }),
      );
    },
  });
}

export function useEditorDrafts() {
  return useDraftQuery().data ?? [];
}

export function useStoreDraft() {
  const scope = useScope();
  const cache = useQueryClient();
  return useMutation({
    scope: writeScope(scope),
    mutationFn: async (draft: { key: string; doc: BillingDocument }) => {
      const row = checked<{ updated_at: string }>(await scope.client.from("billing_drafts").upsert({
        organization_id: scope.organizationId, user_id: scope.userId, draft_key: draft.key,
        data: draft.doc, updated_at: new Date().toISOString(),
      }, { onConflict: "organization_id,user_id,draft_key" }).select("updated_at").single());
      return { ...draft, updatedAt: Date.parse(row.updated_at) };
    },
    onSuccess: async draft => {
      const queryKey = draftsKey(scope);
      await cache.cancelQueries({ queryKey });
      cache.setQueryData<EditorDraft[]>(queryKey, current => [draft, ...(current ?? []).filter(item => item.key !== draft.key)]);
    },
  });
}

export function useRemoveDraft() {
  const scope = useScope();
  const cache = useQueryClient();
  return useMutation({
    scope: writeScope(scope),
    mutationFn: async (key: string) => {
      checked(await scope.client.from("billing_drafts").delete().eq("organization_id", scope.organizationId).eq("user_id", scope.userId).eq("draft_key", key));
    },
    onSuccess: (_, key) => {
      cache.setQueryData<EditorDraft[]>(draftsKey(scope), current => (current ?? []).filter(item => item.key !== key));
      void cache.invalidateQueries({ queryKey: draftsKey(scope) });
    },
  });
}

export function useSaveDocument() {
  const scope = useScope();
  const cache = useQueryClient();
  return useMutation({
    scope: writeScope(scope),
    mutationFn: async ({ doc, draftKey, stockShortageApproval }: DocumentSave) => {
      const result = await scope.client.rpc("billing_save_document", {
        p_org: scope.organizationId, p_id: doc.id || draftKey,
        p_document: stockShortageApproval ? { ...doc, stockShortageApproval } : doc,
        p_revision: doc.revision ?? null, p_draft_key: draftKey ?? null,
      });
      if (result.error && isTemporaryFailure(result.status, result.error.code)) {
        throw new BillingConnectionError("Bay53 could not confirm the save. Use Retry save to check and finish this same document.");
      }
      if (result.error?.hint === "bay53_stock_shortage") {
        const shortages = readStockShortages(result.error.details);
        if (shortages) throw new StockShortageError(shortages);
      }
      return checked<BillingDocument>(result);
    },
    retry: (count, error) => count < 1 && error instanceof BillingConnectionError,
    onSuccess: (saved, { draftKey }) => {
      cache.setQueryData<{ doc: BillingDocument; related: BillingDocument[] }>(documentKey(scope, saved.id), current => ({
        doc: saved, related: current?.related ?? [],
      }));
      if (draftKey) cache.setQueryData<EditorDraft[]>(draftsKey(scope), current => (current ?? []).filter(item => item.key !== draftKey));
      void cache.invalidateQueries({ queryKey: dataKey(scope) });
      void cache.invalidateQueries({ queryKey: draftsKey(scope) });
    },
    onError: () => { void cache.invalidateQueries({ queryKey: dataKey(scope) }); },
  });
}

export function useSaveMaster() {
  const scope = useScope();
  const cache = useQueryClient();
  return useMutation({
    scope: writeScope(scope),
    mutationFn: async ({ item, openingStock }: { item: Party | Product; openingStock?: number }) => {
      const table = "sku" in item ? "billing_products" : "billing_parties";
      const result = openingStock === undefined
        ? await scope.client.from(table).upsert({ organization_id: scope.organizationId, id: item.id, data: item }, { onConflict: "organization_id,id" })
        : await scope.client.rpc("billing_create_stock_product", {
          p_org: scope.organizationId, p_id: item.id, p_product: item, p_opening_quantity: openingStock,
        });
      if ("sku" in item && result.error?.code === "23505") throw new Error("This SKU is already used by another product.");
      checked(result);
    },
    onSuccess: () => { void cache.invalidateQueries({ queryKey: dataKey(scope) }); },
  });
}

export function useStock(productIds: string[]) {
  const scope = useScope();
  return useQuery({
    queryKey: [...dataKey(scope), "stock", productIds],
    queryFn: async ({ signal }) => checked<Stock[]>(await scope.client.from("billing_stock").select("product_id,unit,quantity,revision")
      .eq("organization_id", scope.organizationId).in("product_id", productIds).abortSignal(signal)),
    enabled: productIds.length > 0,
  });
}

export function useStockHistory(productId: string, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: [...dataKey(scope), "stock", "history", productId],
    queryFn: async ({ signal }) => checked<StockChange[]>(await scope.client.from("billing_stock_changes")
      .select("revision,change,balance,reason,document:billing_documents(number)")
      .eq("organization_id", scope.organizationId).eq("product_id", productId).order("revision", { ascending: false }).limit(8)
      .abortSignal(signal).overrideTypes<StockChange[], { merge: false }>()),
    enabled,
  });
}

export function useCountStock() {
  const scope = useScope();
  const cache = useQueryClient();
  return useMutation({
    scope: writeScope(scope),
    mutationFn: async ({ productId, quantity, revision, countId, reason }: {
      productId: string; quantity: number; revision: number; countId: string; reason: string;
    }) => checked<Stock>(await scope.client.rpc("billing_count_stock", {
      p_org: scope.organizationId, p_product: productId, p_quantity: quantity, p_revision: revision, p_count_id: countId, p_reason: reason,
    })),
    retry: (count, error) => count < 1 && error instanceof BillingConnectionError,
    onSuccess: value => {
      cache.setQueryData<Stock[]>([...dataKey(scope), "stock", [value.product_id]], [value]);
      void cache.invalidateQueries({ queryKey: [...dataKey(scope), "stock"] });
    },
  });
}

export function useSaveCompany() {
  const scope = useScope();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async (profile: Company) => {
      checked(await scope.client.from("billing_organizations").update({ profile }).eq("id", scope.organizationId).select("id").single());
    },
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: workspaceKey(scope) }),
      cache.invalidateQueries({ queryKey: orgKey(scope.userId) }),
    ]),
  });
}

export function useDocumentListMode() {
  const scope = useScope();
  const cache = useQueryClient();
  const preference = useQuery({
    queryKey: layoutKey(scope),
    queryFn: async ({ signal }): Promise<DocumentListMode> => {
      const row = checked<{ document_list: DocumentListMode } | null>(await scope.client.from("billing_preferences").select("document_list")
        .eq("organization_id", scope.organizationId).eq("user_id", scope.userId).abortSignal(signal).maybeSingle());
      return row?.document_list ?? "worklist";
    },
  });
  const update = useMutation({
    scope: { id: "layout:" + scope.userId + ":" + scope.organizationId },
    mutationFn: async (mode: DocumentListMode) => {
      checked(await scope.client.from("billing_preferences").upsert({
        organization_id: scope.organizationId, user_id: scope.userId, document_list: mode,
      }, { onConflict: "organization_id,user_id" }));
    },
    onMutate: async (mode) => {
      await cache.cancelQueries({ queryKey: layoutKey(scope) });
      cache.setQueryData(layoutKey(scope), mode);
    },
    onError: () => cache.invalidateQueries({ queryKey: layoutKey(scope) }),
  });
  return { mode: preference.data ?? "worklist", setMode: update.mutate, error: update.error };
}

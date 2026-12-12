"use client";

import { createContext, createElement, useContext, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BillingDocument, Company, Party, Product, Workspace } from "./billing";

export type EditorDraft = { key: string; doc: BillingDocument; updatedAt: number };
export type DocumentListMode = "worklist" | "table";
export type Organization = { id: string; profile: Company };
export type Scope = { client: SupabaseClient; organizationId: string; userId: string };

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

export function checked<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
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
    mutationFn: async ({ name, state }: { name: string; state: string }) =>
      checked<string>(await client.rpc("billing_create_organization", { p_name: name, p_state: state })),
    onSuccess: () => cache.invalidateQueries({ queryKey: orgKey(userId) }),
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
    onSuccess: draft => {
      cache.setQueryData<EditorDraft[]>(draftsKey(scope), current => [draft, ...(current ?? []).filter(item => item.key !== draft.key)]);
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
    mutationFn: async ({ doc, draftKey }: { doc: BillingDocument; draftKey?: string }) => checked<BillingDocument>(await scope.client.rpc("billing_save_document", {
      p_org: scope.organizationId, p_id: doc.id || draftKey, p_document: doc,
      p_revision: doc.revision ?? null, p_draft_key: draftKey ?? null,
    })),
    onSuccess: (saved, { draftKey }) => {
      cache.setQueryData<{ doc: BillingDocument; related: BillingDocument[] }>(documentKey(scope, saved.id), current => ({
        doc: saved, related: current?.related ?? [],
      }));
      if (draftKey) cache.setQueryData<EditorDraft[]>(draftsKey(scope), current => (current ?? []).filter(item => item.key !== draftKey));
      void cache.invalidateQueries({ queryKey: dataKey(scope) });
      void cache.invalidateQueries({ queryKey: draftsKey(scope) });
    },
    onError: () => cache.invalidateQueries({ queryKey: dataKey(scope) }),
  });
}

export function useSaveMaster() {
  const scope = useScope();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async (item: Party | Product) => {
      const table = "sku" in item ? "billing_products" : "billing_parties";
      const result = await scope.client.from(table).upsert({ organization_id: scope.organizationId, id: item.id, data: item }, { onConflict: "organization_id,id" });
      if ("sku" in item && result.error?.code === "23505") throw new Error("This SKU is already used by another product.");
      checked(result);
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: dataKey(scope) }),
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

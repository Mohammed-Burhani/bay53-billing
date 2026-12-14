"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { ArrowRight, Building2, LoaderCircle } from "lucide-react";
import { stateNames } from "@/lib/billing";
import { getBrowserClient } from "@/lib/supabase/browser";
import { BillingConnectionError } from "@/lib/supabase/request";
import { useCreateOrganization, useOrganizations, WorkspaceScope, type Organization } from "@/lib/workspace";
import { Login, NewPassword } from "./login";
import { Button } from "./ui/button";

export type WorkspaceAccount = {
  current: Organization;
  organizations: Organization[];
  select: (id: string) => void;
  signOut: () => Promise<void>;
};

export function WorkspaceMessage({ title, children }: { title: string; children?: ReactNode }) {
  return <main className="login-main"><section className="sign-in-panel workspace-message"><h1>{title}</h1>{children}</section></main>;
}

function OrganizationForm({ client, userId, onCreate, signOut }: {
  client: SupabaseClient; userId: string; onCreate: (id: string) => void; signOut: () => Promise<void>;
}) {
  const creation = useCreateOrganization(client, userId);
  const requestId = useRef<string | null>(null);
  const submitting = useRef(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const state = String(form.get("state") ?? "");
    if (!name || !state) return setError("Enter the business name and choose its state.");
    setError("");
    submitting.current = true;
    try {
      requestId.current ??= crypto.randomUUID();
      onCreate(await creation.mutateAsync({ name, state, requestId: requestId.current }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create your workspace.");
    } finally {
      submitting.current = false;
    }
  }

  return <main className="login-main"><section className="sign-in-panel workspace-message">
    <span className="login-lock"><Building2 size={20} /></span><h1>Create a workspace</h1>
    <p>Set up the business you’ll bill from.</p>
    <form className="login-form" onSubmit={submit}>
      <label>Business name<input name="name" autoComplete="organization" maxLength={120} required /></label>
      <label className="field">Business state<select name="state" required defaultValue="">
        <option value="">Select a state</option>{Object.entries(stateNames).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Button type="submit" className="sign-in-button" disabled={creation.isPending}>{creation.isPending ? "Creating workspace…" : "Create workspace"}<ArrowRight size={17} /></Button>
      <Button variant="ghost" type="button" onClick={() => void signOut().catch(cause => setError(cause.message))}>Sign out</Button>
    </form>
  </section></main>;
}

function selectionFromUrl() {
  return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("org");
}

function SelectOrganization({ client, session, children }: {
  client: SupabaseClient; session: Session; children: (account: WorkspaceAccount) => ReactNode;
}) {
  const userId = session.user.id;
  const organizations = useOrganizations(client, userId);
  const [selection, setSelection] = useState(selectionFromUrl);
  useEffect(() => {
    function readLocation() { setSelection(selectionFromUrl()); }
    window.addEventListener("popstate", readLocation);
    return () => window.removeEventListener("popstate", readLocation);
  }, []);

  function select(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("org", id);
    url.searchParams.delete("doc");
    url.searchParams.delete("view");
    window.history.replaceState(null, "", url);
    setSelection(id);
  }

  async function signOut() {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) throw error;
  }

  if (organizations.isPending) return <WorkspaceMessage title="Opening your workspace"><LoaderCircle className="spinner" size={20} /></WorkspaceMessage>;
  if (organizations.isError) return <WorkspaceMessage title="Could not load workspaces"><p role="alert">{organizations.error.message}</p>
    <Button onClick={() => void organizations.refetch()}>Try again</Button>
  </WorkspaceMessage>;
  if (!organizations.data.length) return <OrganizationForm client={client} userId={userId} onCreate={select} signOut={signOut} />;

  const current = selection ? organizations.data.find(item => item.id === selection) : organizations.data[0];
  if (!current) return <WorkspaceMessage title="Workspace unavailable"><p>Choose a workspace you belong to.</p>
    {organizations.data.map(item => <Button key={item.id} onClick={() => select(item.id)}>{item.profile.name}</Button>)}
  </WorkspaceMessage>;

  return <WorkspaceScope key={current.id} value={{ client, userId, organizationId: current.id }}>
    {children({ current, organizations: organizations.data, select, signOut })}
  </WorkspaceScope>;
}

function AccountQueries({ client, session, children }: {
  client: SupabaseClient; session: Session; children: (account: WorkspaceAccount) => ReactNode;
}) {
  const [cache] = useState(() => new QueryClient({ defaultOptions: {
    queries: { staleTime: 15_000, networkMode: "always", retry: (count, error) => count < 1 && error instanceof BillingConnectionError },
    mutations: { networkMode: "always" },
  } }));
  return <QueryClientProvider client={cache}><SelectOrganization client={client} session={session}>{children}</SelectOrganization></QueryClientProvider>;
}

export function WorkspaceAuth({ children }: { children: (account: WorkspaceAccount) => ReactNode }) {
  const [client] = useState(getBrowserClient);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [recovering, setRecovering] = useState(() => typeof window !== "undefined"
    && new URLSearchParams(window.location.search).get("reset") === "password");

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event, next) => {
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      setSession(next);
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

  if (!client) return <WorkspaceMessage title="Supabase setup required"><p>Set the project URL and publishable key to open Bay53.</p></WorkspaceMessage>;
  if (session === undefined) return <WorkspaceMessage title="Opening Bay53"><LoaderCircle className="spinner" size={20} /></WorkspaceMessage>;
  if (!session) return <Login client={client} />;
  if (recovering) return <NewPassword client={client} done={() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("reset");
    window.history.replaceState(null, "", url);
    setRecovering(false);
  }} />;
  return <AccountQueries key={session.user.id} client={client} session={session}>{children}</AccountQueries>;
}

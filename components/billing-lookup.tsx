"use client";

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Package, Plus, Search, UserRound } from "lucide-react";
import { classificationLabel, kinds, money, type BillingDocument, type Kind, type Party, type PartyRole, type Product } from "@/lib/billing";
import { useDirectoryPage, useDocumentPage, useLookupQuery } from "@/lib/billing-queries";
import { KindIcon } from "./billing-ui";
import { Button } from "./ui/button";

export function Pagination({ page, total, size, setPage, busy = false }: { page: number; total: number; size: number; setPage: (page: number) => void; busy?: boolean }) {
  if (total <= size && page === 0) return null;
  const first = total ? Math.min(page * size + 1, total) : 0;
  return <div className="register-pagination" aria-label="Pagination">
    <span>{first}–{Math.min((page + 1) * size, total)} of {total}</span>
    <div>
      <Button variant="outline" size="icon" type="button" aria-label="Previous page" title="Previous page" disabled={busy || page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={17} /></Button>
      <Button variant="outline" size="icon" type="button" aria-label="Next page" title="Next page" disabled={busy || (page + 1) * size >= total} onClick={() => setPage(page + 1)}><ChevronRight size={17} /></Button>
    </div>
  </div>;
}

const pickerSize = 7;
type Choice<T> = { item: T; key: string; title: string; detail: string; extra?: string; icon: ReactNode };

function Lookup<T>({ label, placeholder, text, setText, choices, page, total, setPage, busy, error, select, close }: {
  label: string; placeholder: string; text: string; setText: (text: string) => void;
  choices: Choice<T>[]; page: number; total: number; setPage: (page: number) => void;
  busy: boolean; error: boolean; select: (item: T) => void; close?: () => void;
}) {
  const id = useId();
  const [active, setActive] = useState(-1);

  function keydown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && close) {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const choice = choices[Math.max(active, 0)];
      if (!busy && choice) select(choice.item);
      return;
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !busy && choices.length) {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? (active + 1) % choices.length : (active <= 0 ? choices.length - 1 : active - 1);
      setActive(next);
      document.getElementById(id + "-" + next)?.scrollIntoView({ block: "nearest" });
    }
  }

  return <div className="billing-lookup">
    <div className="lookup-bar">
      <label className="list-search"><Search size={17} /><input autoFocus type="search" aria-label={label} placeholder={placeholder} value={text}
        role="combobox" aria-controls={id} aria-expanded="true" aria-activedescendant={!busy && choices[active] ? id + "-" + active : undefined}
        onKeyDown={keydown} onChange={event => { setActive(-1); setText(event.target.value); }} /></label>
      {close && <Button variant="ghost" size="sm" type="button" onClick={close}>Done</Button>}
    </div>
    <div id={id} role="listbox" aria-label={label + " results"} aria-busy={busy} className="lookup-results">
      {error ? <p role="alert">Could not load results. Try again.</p> : busy ? <p>Searching…</p> : choices.length === 0 ? <p>No matching results.</p> :
        choices.map((choice, index) => <button key={choice.key} id={id + "-" + index} type="button" role="option"
          aria-selected={active === index} onMouseEnter={() => setActive(index)} onClick={() => select(choice.item)}>
          {choice.icon}<span className="lookup-choice"><b>{choice.title}</b>{choice.detail && <small>{choice.detail}</small>}</span>
          {choice.extra && <span className="lookup-extra">{choice.extra}</span>}<Plus size={16} className="lookup-add" />
        </button>)}
    </div>
    <Pagination page={page} total={total} size={pickerSize} setPage={value => { setActive(-1); setPage(value); }} busy={busy} />
  </div>;
}

function usePickerState() {
  const [text, setText] = useState("");
  const [page, setPage] = useState(0);
  const query = useLookupQuery(text);
  return { text, query, page, setPage, setText: (next: string) => { setText(next); setPage(0); }, typing: query !== text.trim().replace(/\s+/g, " ") };
}

export function ProductLookup({ select, close, add }: { select: (product: Product) => void; close: () => void; add?: (name: string) => void }) {
  const state = usePickerState();
  const result = useDirectoryPage<Product>("products", state.query, state.page, pickerSize);
  const choices = (result.data?.rows ?? []).map(product => ({
    item: product, key: product.id, title: product.name, detail: [product.sku, classificationLabel(product), product.hsn && "HSN " + product.hsn].filter(Boolean).join(" · "),
    extra: money(product.price) + " / " + product.unit, icon: <span className="kind-icon tone-lime"><Package size={16} /></span>,
  }));
  return <><Lookup {...state} label="Search products to add" placeholder="Name, SKU, brand, size, color…" choices={choices} total={result.data?.total ?? 0}
    busy={result.isPending || result.isPlaceholderData || state.typing} error={result.isError} select={select} close={close} />
    {add && result.isSuccess && !result.isPlaceholderData && !state.typing && !result.data?.total &&
      <Button type="button" size="sm" variant="outline" onClick={() => add(state.text.trim())}><Plus size={15} /> Create item</Button>}</>;
}

export function PartyLookup({ role, select, close, add }: { role: PartyRole; select: (party: Party) => void; close: () => void; add?: (name: string) => void }) {
  const state = usePickerState();
  const result = useDirectoryPage<Party>(role === "supplier" ? "suppliers" : "customers", state.query, state.page, pickerSize);
  const choices = (result.data?.rows ?? []).map(party => ({
    item: party, key: party.id, title: party.name, detail: [party.gstin, party.address || party.email || party.phone].filter(Boolean).join(" · "),
    icon: <span className="kind-icon tone-blue"><UserRound size={16} /></span>,
  }));
  return <><Lookup {...state} label={"Search " + role + "s"} placeholder="Name, GSTIN, address, email, or phone" choices={choices} total={result.data?.total ?? 0}
    busy={result.isPending || result.isPlaceholderData || state.typing} error={result.isError} select={select} close={close} />
    {add && result.isSuccess && !result.isPlaceholderData && !state.typing && !result.data?.total &&
      <Button type="button" size="sm" variant="outline" onClick={() => add(state.text.trim())}><Plus size={15} /> Create {role}</Button>}</>;
}

export function SourceLookup({ target, select, close }: { target: Kind; select: (doc: BillingDocument) => void; close: () => void }) {
  const state = usePickerState();
  const result = useDocumentPage({ target, query: state.query, page: state.page, size: pickerSize });
  const choices = (result.data?.rows ?? []).map(doc => ({
    item: doc, key: doc.id, title: doc.number + " · " + doc.party.name, detail: kinds[doc.kind].name + (doc.reference ? " · " + doc.reference : ""),
    icon: <KindIcon kind={doc.kind} />,
  }));
  return <Lookup {...state} label="Search source documents" placeholder="Document number, customer, or reference" choices={choices} total={result.data?.total ?? 0}
    busy={result.isPending || result.isPlaceholderData || state.typing} error={result.isError} select={select} close={close} />;
}

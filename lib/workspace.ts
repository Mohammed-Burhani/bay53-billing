"use client";

import { useMemo, useSyncExternalStore } from "react";
import { dateKey, kinds, lineFromProduct, shiftedDate, type BillingDocument, type Kind, type Party, type Product, type Status, type Workspace } from "./billing";

const dataKey = "bay53.billing.v1";
const authKey = "bay53.session.v1";
const draftsKey = "bay53.billing.drafts.v1";
const documentListKey = "bay53.billing.list-view";
const workspaceEvent = "bay53:workspace";
const authEvent = "bay53:session";
const draftsEvent = "bay53:drafts";
const documentListEvent = "bay53:document-list";

export type EditorDraft = { key: string; doc: BillingDocument; updatedAt: number; base?: string };
export type DocumentListMode = "worklist" | "table";

export const demoLogin = { username: "demo", password: "bay53" };

export function createDemoWorkspace(today = dateKey()): Workspace {
  const company = { name: "Bay53 Trading", gstin: "", state: "29", address: "Bengaluru, Karnataka" };
  const parties: Party[] = [
    { id: "p1", role: "customer", name: "Meridian Studio", state: "29", email: "accounts@meridian.example", phone: "", address: "Bengaluru, Karnataka", gstin: "29ABCDE1234F1Z5" },
    { id: "p2", role: "customer", name: "Northstar Retail", state: "27", email: "billing@northstar.example", phone: "", address: "Mumbai, Maharashtra", gstin: "27ABCDE1234F1Z3" },
    { id: "p3", role: "customer", name: "Common Ground Interiors", state: "29", email: "office@commonground.example", phone: "", address: "Bengaluru, Karnataka", gstin: "" },
    { id: "p4", role: "supplier", name: "Atlas Supplies", state: "29", email: "orders@atlas.example", phone: "", address: "Mysuru, Karnataka", gstin: "29BCDEF2345A1Z8" },
    { id: "p5", role: "supplier", name: "Papertrail Wholesale", state: "33", email: "sales@papertrail.example", phone: "", address: "Chennai, Tamil Nadu", gstin: "33BCDEF2345A1Z9" },
  ];
  const products: Product[] = [
    { id: "s1", name: "Oak monitor stand", sku: "DSK-01", hsn: "4421", price: 3200, gst: 18, unit: "pcs" },
    { id: "s2", name: "Modular desk lamp", sku: "LGT-02", hsn: "9405", price: 4750, gst: 18, unit: "pcs" },
    { id: "s3", name: "Workspace setup", sku: "SVC-01", hsn: "9987", price: 12000, gst: 18, unit: "job" },
    { id: "s4", name: "A5 grid notebook", sku: "STN-04", hsn: "4820", price: 260, gst: 12, unit: "pcs" },
    { id: "s5", name: "Birch cable tray", sku: "DSK-03", hsn: "4421", price: 1850, gst: 18, unit: "pcs" },
  ];
  const seed: [number, Kind, number, number, number, number, Status, number][] = [
    [1048, "invoice", 0, 0, 1, 7, "Unpaid", 10],
    [1012, "quote", 1, 1, 2, 4, "Sent", 12],
    [1031, "purchase", 3, 2, 0, 10, "Paid", 2],
    [1047, "invoice", 2, 3, 0, 6, "Paid", 4],
    [1056, "sale", 1, 4, 3, 38, "Completed", 0],
    [1011, "quote", 2, 5, 1, 3, "Draft", 7],
    [1046, "invoice", 1, 6, 2, 5, "Unpaid", -2],
    [1030, "purchase", 4, 7, 4, 14, "Unpaid", 8],
    [1045, "invoice", 0, 9, 1, 5, "Paid", 3],
    [1055, "sale", 2, 11, 0, 8, "Completed", 0],
    [1044, "invoice", 2, 14, 4, 7, "Paid", 5],
    [1043, "invoice", 1, 17, 3, 49, "Paid", 0],
    [1042, "invoice", 0, 24, 0, 10, "Paid", 0],
    [1054, "sale", 1, 30, 2, 2, "Completed", 0],
  ];
  const documents: BillingDocument[] = seed.map(([sequence, kind, partyIndex, daysAgo, productIndex, quantity, status, dueOffset]) => {
    const number = kinds[kind].prefix + "-" + sequence;
    const date = shiftedDate(today, -daysAgo);
    const party = parties[partyIndex];
    return {
      id: number, number, kind, date, company, party, status, due: shiftedDate(today, dueOffset),
      place: kind === "purchase" ? company.state : party.state, reference: kind === "purchase" ? "PO-" + sequence : "",
      taxMode: "exclusive", lines: [{ ...lineFromProduct(products[productIndex], number + "-1"), quantity }], notes: "",
    };
  });
  return { company, parties, products, documents };
}

function subscribe(event: string, callback: () => void) {
  window.addEventListener(event, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(event, callback);
    window.removeEventListener("storage", callback);
  };
}

const subscribeData = (callback: () => void) => subscribe(workspaceEvent, callback);
const subscribeAuth = (callback: () => void) => subscribe(authEvent, callback);
const subscribeDrafts = (callback: () => void) => subscribe(draftsEvent, callback);
const subscribeDocumentList = (callback: () => void) => subscribe(documentListEvent, callback);
function readStorage(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
const getData = () => readStorage(dataKey);
const getDraftData = () => readStorage(draftsKey);
const getAuth = () => readStorage(authKey) === "true";
const serverData = () => "";
const serverAuth = () => false;
const defaultDocumentList = (): DocumentListMode => "worklist";
const getDocumentList = (): DocumentListMode => readStorage(documentListKey) === "table" ? "table" : defaultDocumentList();

function readData(raw: string): Workspace {
  if (raw) {
    try {
      const stored = JSON.parse(raw) as Workspace;
      if (stored.company && Array.isArray(stored.parties) && Array.isArray(stored.products) && Array.isArray(stored.documents)) return stored;
    } catch {
      // A malformed snapshot falls back to the demo dataset.
    }
  }
  return createDemoWorkspace();
}

export function useWorkspace() {
  const raw = useSyncExternalStore(subscribeData, getData, serverData);
  return useMemo(() => readData(raw), [raw]);
}

export function useDocumentListMode() {
  return useSyncExternalStore(subscribeDocumentList, getDocumentList, defaultDocumentList);
}

export function setDocumentListMode(mode: DocumentListMode) {
  localStorage.setItem(documentListKey, mode);
  window.dispatchEvent(new Event(documentListEvent));
}

export function updateWorkspace(change: (current: Workspace) => Workspace) {
  const next = change(readData(getData()));
  localStorage.setItem(dataKey, JSON.stringify(next));
  window.dispatchEvent(new Event(workspaceEvent));
}

function parseDrafts(raw: string): EditorDraft[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function useEditorDrafts() {
  const raw = useSyncExternalStore(subscribeDrafts, getDraftData, serverData);
  return useMemo(() => parseDrafts(raw), [raw]);
}

export function getEditorDraft(key: string) {
  return parseDrafts(getDraftData()).find(draft => draft.key === key);
}

function changeDrafts(change: (drafts: EditorDraft[]) => EditorDraft[]) {
  try {
    localStorage.setItem(draftsKey, JSON.stringify(change(parseDrafts(getDraftData()))));
    window.dispatchEvent(new Event(draftsEvent));
    return true;
  } catch {
    return false;
  }
}

export function storeEditorDraft(draft: Omit<EditorDraft, "updatedAt">) {
  const updatedAt = Date.now();
  return changeDrafts(current => [{ ...draft, updatedAt }, ...current.filter(item => item.key !== draft.key)]);
}

export function removeEditorDraft(key: string) {
  return changeDrafts(current => current.filter(item => item.key !== key));
}

export function useSession() {
  return useSyncExternalStore(subscribeAuth, getAuth, serverAuth);
}

export function signIn(username: string, password: string) {
  if (username.trim() !== demoLogin.username || password !== demoLogin.password) return false;
  if (!getData()) updateWorkspace(current => current);
  localStorage.setItem(authKey, "true");
  window.dispatchEvent(new Event(authEvent));
  return true;
}

export function signOut() {
  localStorage.removeItem(authKey);
  window.dispatchEvent(new Event(authEvent));
}

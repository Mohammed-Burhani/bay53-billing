import type { Kind } from "./billing";
import type { BillMime, ExtractedBill } from "./bill-extraction";
import type { BillImportRequest, BillReview } from "./bill-review";
import type { BillDuplicate, StockShortage } from "./workspace";

export type BillDraftScope = { userId: string; organizationId: string; kind: Kind };
export type BillDraftStage = "unread" | "review" | "ready" | "saving";
export type BillDraft = BillDraftScope & {
  id: string; documentId: string; revision: number; filename: string; mime: BillMime; file: Blob;
  origin: "camera" | "file"; createdAt: number; updatedAt: number; stage: BillDraftStage;
  extracted?: ExtractedBill; review?: BillReview; readyRequest?: BillImportRequest;
  claim?: { token: string; expires: number };
  error?: string;
  duplicate?: BillDuplicate;
  shortages?: StockShortage[];
};

const storeName = "drafts";
const changeEvent = "bay53-bill-drafts";
const claimDuration = 120_000;
const scopeKey = (scope: BillDraftScope) => [scope.userId, scope.organizationId, scope.kind];
const keyFor = (scope: BillDraftScope, id: string) => [...scopeKey(scope), id];

export function newBillDraft(scope: BillDraftScope, file: File, mime: BillMime, origin: BillDraft["origin"]): BillDraft {
  const now = Date.now();
  return { ...scope, id: crypto.randomUUID(), documentId: crypto.randomUUID(), revision: 0,
    file, filename: file.name, mime, origin, createdAt: now, updatedAt: now, stage: "unread" };
}

let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("This browser does not support saved bill uploads."));
    const request = indexedDB.open("bay53-bill-uploads", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(storeName, { keyPath: ["userId", "organizationId", "kind", "id"] });
      store.createIndex("scope", ["userId", "organizationId", "kind"]);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close other Bay53 tabs and try opening browser drafts again."));
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => { connection.close(); database = undefined; };
      connection.onclose = () => { database = undefined; };
      resolve(connection);
    };
  }).catch(error => { database = undefined; throw error; });
  return database;
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => Promise<T>) {
  const db = await openDatabase();
  const transaction = db.transaction(storeName, mode);
  const finished = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("Browser storage canceled the update."));
    transaction.onerror = () => reject(transaction.error ?? new Error("Browser storage could not save the bill."));
  });
  void finished.catch(() => {});
  try {
    const item = await action(transaction.objectStore(storeName));
    await finished;
    return item;
  } catch (error) {
    try { transaction.abort(); } catch { /* already closed */ }
    throw error;
  }
}

export function sameBillScope(a: BillDraftScope, b: BillDraftScope) {
  return a.userId === b.userId && a.organizationId === b.organizationId && a.kind === b.kind;
}

function notify(scope: BillDraftScope) {
  const value = { userId: scope.userId, organizationId: scope.organizationId, kind: scope.kind };
  window.dispatchEvent(new CustomEvent(changeEvent, { detail: value }));
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(changeEvent);
      channel.postMessage(value);
      channel.close();
    } catch { /* focus also refreshes drafts */ }
  }
}

export function watchBillDrafts(scope: BillDraftScope, refresh: () => void) {
  const onLocal = (event: Event) => { if (sameBillScope(scope, (event as CustomEvent<BillDraftScope>).detail)) refresh(); };
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(changeEvent);
  if (channel) channel.onmessage = event => { if (sameBillScope(scope, event.data)) refresh(); };
  window.addEventListener(changeEvent, onLocal);
  window.addEventListener("focus", refresh);
  return () => {
    channel?.close();
    window.removeEventListener(changeEvent, onLocal);
    window.removeEventListener("focus", refresh);
  };
}

export const countBillDrafts = (scope: BillDraftScope) =>
  transact("readonly", store => result(store.index("scope").count(IDBKeyRange.only(scopeKey(scope)))));
export const listBillDrafts = async (scope: BillDraftScope) =>
  (await transact("readonly", store => result<BillDraft[]>(store.index("scope").getAll(IDBKeyRange.only(scopeKey(scope))))))
    .sort((a, b) => b.updatedAt - a.updatedAt);

export const getBillDraft = (scope: BillDraftScope, id: string) =>
  transact("readonly", store => result<BillDraft | undefined>(store.get(keyFor(scope, id))));

function sameRevision(current: BillDraft | undefined, revision: number) {
  if (revision !== (current?.revision ?? 0))
    throw new Error("This draft changed in another tab. Reopen it from Drafts before saving again.");
}

export async function storeBillDraft(scope: BillDraftScope, draft: BillDraft) {
  if (!sameBillScope(scope, draft)) throw new Error("The active workspace changed.");
  const saved = await transact("readwrite", async store => {
    const current = await result<BillDraft | undefined>(store.get(keyFor(scope, draft.id)));
    sameRevision(current, draft.revision);
    if (current?.stage === "saving") throw new Error("Check the interrupted save before editing this draft.");
    const next = { ...draft, updatedAt: Date.now(), revision: draft.revision + 1 };
    await result(store.put(next));
    return next;
  });
  notify(scope);
  return saved;
}

export async function deleteBillDraft(scope: BillDraftScope, draft: BillDraft) {
  if (!sameBillScope(scope, draft)) throw new Error("The active workspace changed.");
  await transact("readwrite", async store => {
    const current = await result<BillDraft | undefined>(store.get(keyFor(scope, draft.id)));
    sameRevision(current, draft.revision);
    if (current?.stage === "saving") throw new Error("Check the interrupted save before deleting this draft.");
    await result(store.delete(keyFor(scope, draft.id)));
  });
  notify(scope);
}

export async function claimBillDraft(scope: BillDraftScope, draft: BillDraft) {
  if (!sameBillScope(scope, draft)) throw new Error("The active workspace changed.");
  const claimed = await transact("readwrite", async store => {
    const current = await result<BillDraft | undefined>(store.get(keyFor(scope, draft.id)));
    if (current?.claim && current.claim.expires > Date.now())
      throw new Error("This draft is being saved in another tab. Check it again shortly.");
    sameRevision(current, draft.revision);
    if (!current?.readyRequest || (current.stage !== "ready" && current.stage !== "saving"))
      throw new Error("Finish reviewing this bill before creating it.");
    const next: BillDraft = { ...current, revision: current.revision + 1, stage: "saving",
      claim: { token: crypto.randomUUID(), expires: Date.now() + claimDuration }, updatedAt: Date.now() };
    await result(store.put(next));
    return next;
  });
  notify(scope);
  return claimed;
}

export async function settleBillDraft(scope: BillDraftScope, claimed: BillDraft, outcome: "created" | "retry" | "review" | "uncertain",
  details?: Pick<BillDraft, "error" | "duplicate" | "shortages">) {
  if (!sameBillScope(scope, claimed)) throw new Error("The active workspace changed.");
  const saved = await transact("readwrite", async store => {
    const key = keyFor(scope, claimed.id);
    const current = await result<BillDraft | undefined>(store.get(key));
    sameRevision(current, claimed.revision);
    if (!claimed.claim || current?.claim?.token !== claimed.claim.token) throw new Error("A different tab now owns this save.");
    if (outcome === "created") {
      await result(store.delete(key));
      return;
    }
    const next: BillDraft = { ...current, claim: undefined, revision: current.revision + 1, updatedAt: Date.now(),
      stage: outcome === "uncertain" ? "saving" : outcome === "review" ? "review" : "ready",
      readyRequest: outcome === "review" ? undefined : current.readyRequest, ...details };
    await result(store.put(next));
    return next;
  });
  notify(scope);
  return saved;
}

export function billStorageError(error: unknown) {
  if (error instanceof DOMException && error.name === "QuotaExceededError")
    return "Browser storage is full. Free up space or delete an old draft, then retry from this review.";
  if (error instanceof DOMException)
    return "Browser draft storage is unavailable. Keep this review open and try again.";
  return error instanceof Error ? error.message : "Could not access browser drafts.";
}

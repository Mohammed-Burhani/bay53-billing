"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, FileUp, Files, Printer } from "lucide-react";
import { billingUnitKey, kinds, money, partyRole, totals, type BillingDocument, type Company, type Kind } from "@/lib/billing";
import { billFormatHelp, billMimeTypes, emptyBill, parseBillExtraction, validateBillFile, type ExtractedBill } from "@/lib/bill-extraction";
import {
  billStorageError, claimBillDraft, countBillDrafts, deleteBillDraft, getBillDraft, listBillDrafts, newBillDraft,
  settleBillDraft, storeBillDraft, watchBillDrafts, type BillDraft, type BillDraftScope,
} from "@/lib/bill-drafts";
import {
  billCounterparty, billNumber, billReview, billState, compatibleParty, compatibleProduct, prepareBillImport, validBillDate,
} from "@/lib/bill-review";
import { readBillCandidates, useBillImportDuplicate } from "@/lib/billing-queries";
import { BillDuplicateError, BillScopeChanged, StockShortageError, usePostBillImport, useScope, type BillDuplicate } from "@/lib/workspace";
import { BillingConnectionError } from "@/lib/supabase/request";
import { BillCamera } from "./bill-camera";
import { BillPrintDialog } from "./bill-print";
import { BillReviewForm } from "./bill-review-form";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

type PostResult = { id: string; saved?: BillingDocument; draft?: BillDraft; error?: string; stop?: boolean };
type UploadProps = {
  company: Company; kind: Kind; source?: BillingDocument;
  onView: (doc: BillDuplicate) => void; onPosted?: (documents: BillingDocument[]) => void;
};
const stageName: Record<BillDraft["stage"], string> = {
  unread: "Ready to read", review: "Needs review", ready: "Ready to create", saving: "Interrupted save",
};
const draftLabel = (draft: BillDraft) => draft.review?.input.number || draft.filename;

export function PostedBillActions({ doc, view, print, reveal }: {
  doc: BillingDocument; view: () => void; print: () => void; reveal?: () => void;
}) {
  return <div className="bill-posted">
    <span><Check size={17} /> <strong>{doc.number}</strong> created <small>{money(totals(doc).total)}</small></span>
    <div className="bill-actions">
      {reveal && <Button type="button" size="sm" variant="ghost" onClick={reveal}>Find in register</Button>}
      <Button type="button" size="sm" variant="outline" onClick={view}>View</Button>
      <Button type="button" size="sm" variant="outline" onClick={print}><Printer size={15} /> Print</Button>
    </div>
  </div>;
}

function BillPreview({ draft }: { draft: BillDraft }) {
  const [url, setUrl] = useState("");
  const [zoom, setZoom] = useState(100);
  const [page, setPage] = useState(1);
  useEffect(() => {
    const preview = URL.createObjectURL(new Blob([draft.file], { type: draft.mime }));
    let live = true;
    queueMicrotask(() => { if (live) setUrl(preview); });
    return () => { live = false; URL.revokeObjectURL(preview); };
  }, [draft.file, draft.mime]);
  return <div className="bill-preview">
    <div className="bill-preview-tools">
      <b title={draft.filename}>{draft.filename}</b>
      <label>Zoom <select value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        <option value={75}>75%</option><option value={100}>100%</option><option value={150}>150%</option><option value={200}>200%</option>
      </select></label>
      {draft.mime === "application/pdf" && <label>Page <input aria-label="PDF page" type="number" min={1} value={page}
        onChange={event => setPage(Math.max(1, Number(event.target.value) || 1))} /></label>}
    </div>
    <div className="bill-preview-frame">{url && (draft.mime === "application/pdf" ?
      <iframe title="Original PDF bill" src={url + "#page=" + page + "&zoom=" + zoom} /> :
      // The original image is a local browser blob.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="Original bill" style={{ width: zoom + "%" }} />)}</div>
    {url && draft.mime === "application/pdf" && <a className="text-link" href={url} target="_blank" rel="noreferrer">Open PDF preview</a>}
  </div>;
}

export function BillUploadActions({ company, kind, source, onView, onPosted }: UploadProps) {
  const scope = useScope();
  const draftScope = useMemo<BillDraftScope>(() => ({ userId: scope.userId, organizationId: scope.organizationId, kind }),
    [scope.userId, scope.organizationId, kind]);
  const [mode, setMode] = useState<"upload" | "drafts" | null>(null);
  const [count, setCount] = useState(0);
  const [storageError, setStorageError] = useState("");
  const [rows, setRows] = useState<BillDraft[]>([]);
  const [listing, setListing] = useState(false);
  const [draft, setDraft] = useState<BillDraft | null>(null);
  const [camera, setCamera] = useState(false);
  const [reading, setReading] = useState<"reading" | "matching" | null>(null);
  const [busy, setBusy] = useState(false);
  const [invalidating, setInvalidating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const [approved, setApproved] = useState(false);
  const [selected, setSelected] = useState<ReadonlyMap<string, number>>(new Map());
  const [outcomes, setOutcomes] = useState<(PostResult & { label: string })[]>([]);
  const [progress, setProgress] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [print, setPrint] = useState<BillingDocument | null>(null);
  const [savedDocs, setSavedDocs] = useState<BillingDocument[]>([]);
  const opener = useRef<HTMLElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const operation = useRef<AbortController | null>(null);
  const alive = useRef(false);
  const locked = useRef(false);
  const listGeneration = useRef(0);
  const countGeneration = useRef(0);
  const fileGeneration = useRef(0);
  const postImport = usePostBillImport();

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; operation.current?.abort(); };
  }, []);

  const refreshCount = useCallback(() => {
    const generation = ++countGeneration.current;
    void countBillDrafts(draftScope).then(value => {
      if (alive.current && generation === countGeneration.current) { setCount(value); setStorageError(""); }
    }, cause => {
      if (alive.current && generation === countGeneration.current) setStorageError(billStorageError(cause));
    });
  }, [draftScope]);

  const refreshRows = useCallback(() => {
    const generation = ++listGeneration.current;
    void listBillDrafts(draftScope).then(value => {
      if (!alive.current || generation !== listGeneration.current) return;
      setRows(value);
      setSelected(current => new Map([...current].filter(([id, revision]) =>
        value.some(row => row.id === id && row.revision === revision && row.stage === "ready"))));
    }, cause => {
      if (alive.current && generation === listGeneration.current) setError(billStorageError(cause));
    }).finally(() => {
      if (alive.current && generation === listGeneration.current) setListing(false);
    });
  }, [draftScope]);

  useEffect(() => {
    refreshCount();
    return watchBillDrafts(draftScope, () => {
      refreshCount();
      if (mode === "drafts") refreshRows();
    });
  }, [draftScope, mode, refreshCount, refreshRows]);

  function reset() {
    fileGeneration.current++;
    operation.current?.abort();
    setReading(null);
    setDraft(null);
    setCamera(false);
    setNotice("");
    setError("");
    setApproved(false);
    setShowIssues(false);
    setPreview(false);
  }

  function changeMode(next: "upload" | "drafts", trigger?: HTMLElement) {
    if (locked.current) return;
    if (trigger) opener.current = trigger;
    reset();
    setSavedDocs([]);
    setOutcomes([]);
    setProgress("");
    setDeleting(null);
    setSelected(new Map());
    setMode(next);
    if (next === "drafts") {
      setRows([]);
      setListing(true);
      refreshRows();
    }
  }

  function close() {
    if (locked.current) return;
    reset();
    setMode(null);
    setPrint(null);
  }

  function applyMaterialEdit(current: BillDraft, next: BillDraft) {
    setDraft(next);
    setNotice("");
    setApproved(false);
    if (current.stage !== "ready") return;
    setInvalidating(true);
    void storeBillDraft(draftScope, next).then(saved => {
      if (alive.current) setDraft(open => open?.id === saved.id && open.revision === current.revision ?
        { ...open, revision: saved.revision, updatedAt: saved.updatedAt } : open);
    }, cause => {
      if (alive.current) setError(billStorageError(cause));
    }).finally(() => {
      if (alive.current) setInvalidating(false);
    });
  }

  async function acceptFile(file: File, origin: BillDraft["origin"]) {
    const generation = ++fileGeneration.current;
    const mime = await validateBillFile(file);
    if (!alive.current || generation !== fileGeneration.current) return;
    operation.current?.abort();
    setReading(null);
    setCamera(false);
    setError("");
    setShowIssues(false);
    setPreview(false);
    if (draft) applyMaterialEdit(draft, { ...draft, file, filename: file.name, mime, origin, stage: "unread",
      extracted: undefined, review: undefined, readyRequest: undefined, shortages: undefined, duplicate: undefined, error: undefined });
    else setDraft(newBillDraft(draftScope, file, mime, origin));
  }

  function choose(files: FileList | null, origin: BillDraft["origin"]) {
    if (!files?.length) return;
    if (files.length !== 1) { setError("Choose one bill file at a time."); return; }
    void acceptFile(files[0], origin).catch(cause => setError(billStorageError(cause)));
  }

  async function match(extracted: ExtractedBill | null) {
    if (!draft || reading) return;
    const controller = new AbortController();
    operation.current?.abort();
    operation.current = controller;
    const { signal } = controller;
    const active = () => !signal.aborted && alive.current && operation.current === controller;
    setError("");
    setNotice("");
    setShowIssues(false);
    setApproved(false);
    try {
      let current = draft.review;
      if (extracted) current = billReview(extracted, source);
      else if (!current) {
        setReading("reading");
        const response = await fetch("/api/bill-upload", {
          method: "POST", headers: { "Content-Type": draft.mime, "x-billing-organization": scope.organizationId,
            "x-billing-account": scope.userId }, body: draft.file, signal,
        });
        const result = await response.json().catch(() => null);
        if (!response.ok) throw new Error(result?.error ?? (response.status === 413 ?
          "The server could not accept this file size. Try a smaller file or enter the details manually." : "Could not read this bill. Try again."));
        const original = parseBillExtraction(result);
        const input = { ...original, place: billState(original.place), taxMode: original.taxMode.toLowerCase(),
          buyer: { ...original.buyer, state: billState(original.buyer.state, original.buyer.gstin) },
          seller: { ...original.seller, state: billState(original.seller.state, original.seller.gstin) },
          lines: original.lines.map(item => ({ ...item, unit: billingUnitKey(item.unit) })),
        };
        current = billReview(input, source);
        if (!active()) return;
        setDraft({ ...draft, extracted: original, review: current, stage: "review", readyRequest: undefined, error: undefined });
      }
      if (!current || !active()) return;
      setReading("matching");
      const review = current;
      const counterparty = billCounterparty(kind, review.input);
      let matched = review;
      try {
        const candidates = await readBillCandidates(scope, partyRole(kind), counterparty, review.input.lines, signal);
        const parties = candidates.parties.filter(party => compatibleParty(party, counterparty, kind));
        if (!current.party && !current.source && candidates.parties.length < 31 && parties.length === 1)
          matched = { ...matched, party: { record: parties[0] } };
        matched = { ...matched, lines: matched.lines.map((line, index) => {
          if (line.product || line.custom) return line;
          const products = candidates.products[index] ?? [];
          const matches = products.filter(product => compatibleProduct(product, review.input.lines[index]));
          return products.length < 31 && matches.length === 1 ? { ...line, product: { record: matches[0] } } : line;
        }) };
      } catch {
        if (active()) setError("Could not match the directory. Retry matching or select records with the search controls.");
      }
      if (active()) {
        if (draft.stage === "ready") applyMaterialEdit(draft, { ...draft, review: matched, stage: "review", readyRequest: undefined });
        else setDraft(previous => previous?.id === draft.id ? { ...previous, review: matched,
          stage: "review", readyRequest: undefined, error: undefined } : previous);
      }
    } catch (cause) {
      if (active()) setError(cause instanceof Error ? cause.message : "Could not read this bill.");
    } finally {
      if (active()) setReading(null);
    }
  }

  const prepared = draft?.review ? prepareBillImport(draft.review, company, kind, draft.documentId) : null;
  const reference = prepared?.request.doc.reference ?? "";
  const issueDate = prepared?.request.doc.date ?? "";
  const duplicate = useBillImportDuplicate(kind, prepared?.request.doc.party.id ?? "", issueDate, reference, draft?.documentId ?? "",
    !!prepared && validBillDate(issueDate) && reference.length <= 60);
  const canCreate = !!prepared && prepared.issues.length === 0 && !duplicate.data && !duplicate.isFetching && !duplicate.isError;

  async function saveDraft(ready: boolean) {
    if (!draft || locked.current || invalidating || reading || ready && (!prepared || !canCreate)) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await storeBillDraft(draftScope, { ...draft, stage: ready ? "ready" : draft.review ? "review" : "unread",
        readyRequest: ready ? prepared?.request : undefined, error: undefined, duplicate: undefined });
      if (alive.current) {
        setDraft(saved);
        setNotice(ready ? "Ready draft saved in this browser." : "Draft saved in this browser.");
      }
    } catch (cause) {
      if (alive.current) setError(billStorageError(cause));
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function post(row: BillDraft, approve = false, reconcileOnly = false): Promise<PostResult> {
    let claimed: BillDraft | undefined;
    try {
      claimed = await claimBillDraft(draftScope, row);
      const saved = await postImport(claimed.readyRequest!, () => alive.current, approve ? row.shortages : undefined, reconcileOnly);
      if (!saved) {
        const updated = await settleBillDraft(draftScope, claimed, "retry", { error: "No saved bill found. Confirm creation to retry.",
          shortages: claimed.shortages, duplicate: undefined });
        return { id: row.id, draft: updated, error: updated?.error };
      }
      try {
        await settleBillDraft(draftScope, claimed, "created");
        return { id: row.id, saved };
      } catch {
        return { id: row.id, saved, error: "Created. Check the saved result again to clear its browser draft." };
      }
    } catch (cause) {
      const message = billStorageError(cause);
      if (!claimed) return { id: row.id, error: message };
      const outcome = cause instanceof StockShortageError ? "retry" :
        cause instanceof BillingConnectionError || cause instanceof BillScopeChanged ? "uncertain" : "review";
      try {
        const updated = await settleBillDraft(draftScope, claimed, outcome, { error: message,
          duplicate: cause instanceof BillDuplicateError ? cause.document : undefined,
          shortages: cause instanceof StockShortageError ? cause.shortages : undefined });
        return { id: row.id, draft: updated, error: message, stop: cause instanceof BillScopeChanged };
      } catch {
        return { id: row.id, error: message + " Reopen Drafts to check the saved result." };
      }
    }
  }

  async function confirmSingle() {
    if (!draft || !prepared || !canCreate || locked.current || invalidating || (draft.shortages?.length && !approved)) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const row = await storeBillDraft(draftScope, { ...draft, stage: "ready", readyRequest: prepared.request });
      if (!alive.current) return;
      setDraft(row);
      const outcome = await post(row, approved);
      if (!alive.current) return;
      setError(outcome.error ?? "");
      setApproved(false);
      if (outcome.saved) {
        setDraft(null);
        setSavedDocs([outcome.saved]);
        onPosted?.([outcome.saved]);
      } else if (outcome.draft) setDraft(outcome.draft);
    } catch (cause) {
      if (alive.current) setError(billStorageError(cause));
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const ready = rows.filter(row => row.stage === "ready" && !!row.readyRequest);
  const picked = ready.filter(row => selected.get(row.id) === row.revision);
  async function batch() {
    if (!picked.length || locked.current) return;
    locked.current = true;
    setBusy(true);
    setOutcomes([]);
    setSavedDocs([]);
    setError("");
    const documents: BillingDocument[] = [];
    try {
      for (const [index, row] of picked.entries()) {
        if (!alive.current) break;
        setProgress("Creating " + (index + 1) + " of " + picked.length + " · " + draftLabel(row));
        const outcome = await post(row);
        if (!alive.current) break;
        setOutcomes(current => [...current, { ...outcome, label: draftLabel(row) }]);
        if (outcome.saved) documents.push(outcome.saved);
        if (outcome.stop) break;
      }
      if (alive.current) {
        setSelected(new Map());
        if (documents.length) onPosted?.(documents);
      }
    } finally {
      locked.current = false;
      if (alive.current) { setProgress(""); setBusy(false); refreshRows(); }
    }
  }

  async function resume(row: BillDraft) {
    if (locked.current) return;
    setError("");
    try {
      const current = await getBillDraft(draftScope, row.id);
      if (!alive.current) return;
      if (!current) throw new Error("This draft was removed or already created in another tab.");
      if (current.stage !== "saving") {
        changeMode("upload");
        setDraft(current);
        return;
      }
      locked.current = true;
      setBusy(true);
      try {
        const outcome = await post(current, false, true);
        if (!alive.current) return;
        setError(outcome.error ?? "");
        if (outcome.saved) {
          setOutcomes(previous => [...previous, { ...outcome, label: draftLabel(current) }]);
          onPosted?.([outcome.saved]);
        } else if (outcome.draft?.stage === "ready") {
          locked.current = false;
          changeMode("upload");
          setDraft(outcome.draft);
        }
      } finally {
        locked.current = false;
        if (alive.current) setBusy(false);
      }
    } catch (cause) {
      if (alive.current) setError(billStorageError(cause));
    }
  }

  async function remove(row: BillDraft) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await deleteBillDraft(draftScope, row);
      if (alive.current) { setDeleting(null); setError(""); }
    } catch (cause) {
      if (alive.current) setError(billStorageError(cause));
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const label = kinds[kind].name.toLowerCase();
  const plural = kinds[kind].plural.toLowerCase();
  const view = (doc: BillDuplicate) => { close(); onView(doc); };
  const created = (doc: BillingDocument) => <PostedBillActions key={doc.id} doc={doc} view={() => view(doc)} print={() => setPrint(doc)} />;
  const issueList = prepared ? [...prepared.issues, ...(duplicate.isError ? ["Could not check the printed reference. Retry the duplicate check."] : [])] : [];
  const printed = prepared && draft?.review ? billNumber(draft.review.input.total) : undefined;

  return <div className="bill-upload-actions">
    <Button type="button" variant="outline" onClick={event => changeMode("drafts", event.currentTarget)} aria-label={"Drafts (" + count + ")"}>
      <Files size={16} /> Drafts ({count})
    </Button>
    <Button type="button" variant="accent" onClick={event => changeMode("upload", event.currentTarget)}><FileUp size={17} /> Bill Upload</Button>

    <Dialog open={mode !== null} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className={"bill-upload-dialog" + (draft?.review && mode === "upload" ? " bill-review-dialog" : "")}
        onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={event => { if (busy) event.preventDefault(); }}
        onCloseAutoFocus={event => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus(); } }}>
        <header className="dialog-heading bill-upload-header"><div>
          <DialogTitle>{mode === "drafts" ? kinds[kind].name + " upload drafts" : draft?.review ? "Review " + label : "Bill Upload"}</DialogTitle>
          <DialogDescription>{mode === "drafts" ? "Saved in this browser for this account and workspace." :
            draft?.review ? "Compare the original with the details Bay53 will save." : "Scan or choose one bill for this " + label + "."}</DialogDescription>
        </div></header>
        {mode === "drafts" ? <>
          <div className="bill-upload-body bill-draft-list">
            {storageError && <p className="form-error" role="alert">{storageError}</p>}
            <div className="bill-draft-toolbar">
              <span>{count} saved · {ready.length} ready · {picked.length} selected</span>
              <div className="bill-actions">
                <Button type="button" variant="outline" size="sm" disabled={busy || listing || !ready.length}
                  onClick={() => setSelected(new Map(ready.map(row => [row.id, row.revision])))}>Select all ready</Button>
                <Button type="button" variant="ghost" size="sm" disabled={busy || listing || !picked.length} onClick={() => setSelected(new Map())}>Clear selection</Button>
              </div>
            </div>
            {listing ? <p role="status">Loading saved drafts…</p> : !rows.length && !storageError ? <p>No upload drafts saved in this browser.</p> : null}
            {rows.map(row => <div key={row.id} className="bill-draft-row">
              <input type="checkbox" checked={selected.get(row.id) === row.revision} disabled={busy || row.stage !== "ready"}
                aria-label={"Select " + draftLabel(row)} onChange={event => setSelected(previous => {
                  const next = new Map(previous);
                  if (event.target.checked) next.set(row.id, row.revision); else next.delete(row.id);
                  return next;
                })} />
              <div>
                <strong>{draftLabel(row)}</strong>
                <small className="block">{[row.review && billCounterparty(kind, row.review.input).name,
                  row.review?.input.date, row.review && billNumber(row.review.input.total) !== undefined ? money(billNumber(row.review.input.total)!) : ""].filter(Boolean).join(" · ")}</small>
                <span className="bill-stage">{stageName[row.stage]}</span>
                {row.error && <p className="form-error">{row.error}</p>}
                {row.duplicate && <Button variant="ghost" size="sm" onClick={() => view(row.duplicate!)}>View {row.duplicate.number}</Button>}
              </div>
              <div className="bill-actions">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void resume(row)}>
                  {row.stage === "saving" ? "Check saved result" : "Resume"}</Button>
                {deleting === row.id ? <>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void remove(row)}>Confirm delete</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>Keep draft</Button>
                </> : <Button type="button" size="sm" variant="ghost" disabled={busy || row.stage === "saving"}
                  onClick={() => setDeleting(row.id)} aria-label={"Delete " + draftLabel(row)}>Delete</Button>}
              </div>
            </div>)}
            {picked.length > 0 && <section className="bill-batch-selection"><h3>Selected for creation</h3>
              {picked.map(row => <div key={row.id}><strong>{draftLabel(row)}</strong>
                <span>{money(totals(row.readyRequest!.doc).total)}</span>
                {row.readyRequest?.newParty && <small>New party approved · {row.readyRequest.newParty.name}</small>}
                {row.readyRequest?.newProducts.map(product => <small key={product.id}>New product approved · {product.name}</small>)}
              </div>)}</section>}
            {outcomes.length > 0 && <section className="bill-batch-selection" aria-live="polite">
              <h3>{outcomes.filter(outcome => outcome.saved).length} created · {outcomes.filter(outcome => !outcome.saved).length} to review</h3>
              {outcomes.map(outcome => <div key={outcome.id}>
                <strong>{outcome.label}</strong>{outcome.saved && created(outcome.saved)}
                {outcome.error && <p>{outcome.error}</p>}
                {!outcome.saved && outcome.draft && <Button type="button" size="sm" variant="outline" disabled={busy}
                  onClick={() => void resume(outcome.draft!)}>{outcome.draft.stage === "saving" ? "Check saved result" : "Resume"}</Button>}
              </div>)}
            </section>}
          </div>
          <footer className="dialog-footer bill-upload-footer">
            {error && <p className="form-error" role="alert">{error}</p>}
            {progress && <p role="status">{progress}</p>}
            <Button type="button" variant="outline" disabled={busy} onClick={() => changeMode("upload")}>Capture a bill</Button>
            {picked.length > 0 && <strong>Selected total {money(picked.reduce((sum, row) => sum + totals(row.readyRequest!.doc).total, 0))}</strong>}
            <Button type="button" disabled={busy || listing || !picked.length} onClick={() => void batch()}>Create selected {plural} ({picked.length})</Button>
          </footer>
        </> : <>
          <input hidden ref={fileInput} type="file" aria-label="Choose one bill file" accept={billMimeTypes.join(",")}
            onChange={event => { choose(event.target.files, "file"); event.target.value = ""; }} />
          <input hidden ref={cameraInput} type="file" aria-label="Take one bill photo" accept="image/*" capture="environment"
            onChange={event => { choose(event.target.files, "camera"); event.target.value = ""; }} />
          <div className="bill-upload-body">
            {savedDocs.length > 0 ? <>
              {savedDocs.map(created)}
              <Button type="button" variant="outline" onClick={() => { reset(); setSavedDocs([]); }}>Capture next bill</Button>
            </> : camera ? <BillCamera capture={file => acceptFile(file, "camera")} back={() => { fileGeneration.current++; setCamera(false); }}
              fallback={() => cameraInput.current?.click()} browse={() => fileInput.current?.click()} /> : !draft ?
              <div className="bill-drop" onDragOver={event => event.preventDefault()} onDrop={event => {
                event.preventDefault(); choose(event.dataTransfer.files, "file");
              }}>
                <FileUp size={32} /><b>Drop one bill here</b><p>{billFormatHelp}</p>
                <div className="bill-actions">
                  <Button type="button" onClick={() => setCamera(true)}><Camera size={17} /> Scan with camera</Button>
                  <Button type="button" variant="outline" onClick={() => fileInput.current?.click()}>Choose file</Button>
                  <Button type="button" variant="ghost" onClick={() => cameraInput.current?.click()}>Use device camera</Button>
                </div>
              </div> : <>
                {draft.review && <div className="bill-mobile-preview">
                  <Button type="button" size="sm" variant="outline" onClick={() => setPreview(!preview)}>{preview ? "Review details" : "Show original"}</Button>
                </div>}
                <div className={"bill-stage-grid" + (draft.review ? " bill-split" : "") + (preview ? " bill-original-active" : "")}>
                  <div className="bill-original">
                    <BillPreview key={draft.id + ":" + draft.filename + ":" + draft.file.size} draft={draft} />
                    {draft.stage !== "saving" && <div className="bill-actions">
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { operation.current?.abort(); setReading(null); setCamera(true); }}>
                        <Camera size={15} /> {draft.origin === "camera" ? "Retake" : "Scan again"}</Button>
                      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => fileInput.current?.click()}>Replace file</Button>
                    </div>}
                    {!draft.review && <p className="bill-subtle">Read with Gemini sends this file to Gemini for extraction. Save draft keeps it in this browser.</p>}
                    {prepared && <dl className="bill-print-totals bill-computed">
                      <dt>Calculated taxable amount</dt><dd>{money(prepared.amounts.taxable)}</dd>
                      {(["cgst", "sgst", "utgst", "igst"] as const).filter(key => prepared.amounts[key] !== 0).map(key =>
                        <div key={key}><dt>{key.toUpperCase()}</dt><dd>{money(prepared.amounts[key])}</dd></div>)}
                    </dl>}
                  </div>
                  {draft.review && <fieldset className="bill-review-fields" disabled={busy || !!reading || draft.stage === "saving"}>
                    <BillReviewForm review={draft.review} company={company} kind={kind} change={review => {
                      applyMaterialEdit(draft, { ...draft, review, stage: "review", readyRequest: undefined,
                        error: undefined, duplicate: undefined, shortages: undefined });
                    }} />
                    <Button type="button" variant="outline" size="sm" onClick={() => void match(null)}>Find directory matches</Button>
                  </fieldset>}
                </div>
                {draft.shortages?.length && draft.stage !== "saving" ? <section className="bill-notes">
                  <h3>Review stock shortages</h3>
                  <ul>{draft.shortages.map(item => <li key={item.productId}>
                    {item.name} · {item.available} {item.unit} on hand, {item.required} needed, {item.balance} after posting
                  </li>)}</ul>
                  <label className="bill-check"><input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)} />
                    Approve these negative stock balances for this bill</label>
                </section> : null}
              </>}
          </div>
          <footer className="dialog-footer bill-upload-footer">
            {storageError && <p className="form-error" role="alert">{storageError}</p>}
            {(error || draft?.error) && <p className="form-error" role="alert">{error || draft?.error}</p>}
            {notice && <p role="status">{notice} <Button type="button" size="sm" variant="ghost" onClick={reset}>Capture next bill</Button></p>}
            {reading && <p role="status">{reading === "reading" ? "Reading with Gemini…" : "Matching directory records…"}
              <Button type="button" size="sm" variant="ghost" onClick={() => { operation.current?.abort(); setReading(null); }}>Cancel reading</Button></p>}
            {busy && <p role="status">Saving…</p>}
            {prepared && <div className="bill-review-total"><span>Printed <b>{printed === undefined ? "—" : money(printed)}</b></span>
              <span>Calculated <b>{money(prepared.amounts.total)}</b></span>
              <span>Difference <b>{printed === undefined ? "—" : money(printed - prepared.amounts.total)}</b></span></div>}
            {duplicate.data || draft?.duplicate ? <p role="alert" className="form-error">This reference already exists.
              <Button type="button" variant="ghost" size="sm" onClick={() => view((duplicate.data ?? draft?.duplicate)!)}>
                View {(duplicate.data ?? draft?.duplicate)?.number}</Button></p> : null}
            {prepared && issueList.length > 0 && draft?.stage !== "saving" && <div className="bill-issues">
              <Button type="button" variant="outline" size="sm" aria-expanded={showIssues} onClick={() => setShowIssues(!showIssues)}>
                {showIssues ? "Hide" : "Review"} {issueList.length} {issueList.length === 1 ? "issue" : "issues"}</Button>
              {duplicate.isError && <Button type="button" variant="ghost" size="sm" onClick={() => void duplicate.refetch()}>Retry duplicate check</Button>}
              {showIssues && <ul>{issueList.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
            </div>}
            <div className="bill-actions">
              <Button type="button" variant="ghost" disabled={busy} onClick={close}>{savedDocs.length ? "Done" : "Cancel"}</Button>
              {draft && !camera && (draft.stage === "saving" ?
                <Button type="button" disabled={busy} onClick={() => void resume(draft)}>Check saved result</Button> : <>
                  <Button type="button" variant="outline" disabled={busy || invalidating || !!reading} onClick={() => void saveDraft(false)}>Save draft</Button>
                  {draft.review ? <>
                    <Button type="button" variant="outline" disabled={busy || invalidating || !!reading || !canCreate} onClick={() => void saveDraft(true)}>Save ready draft</Button>
                    <Button type="button" disabled={busy || invalidating || !!reading || !canCreate || (!!draft.shortages?.length && !approved)}
                      onClick={() => void confirmSingle()}>Confirm &amp; create {label}</Button>
                  </> : <>
                    <Button type="button" variant="ghost" disabled={busy || !!reading} onClick={() => void match(emptyBill())}>Enter details manually</Button>
                    <Button type="button" disabled={busy || !!reading} onClick={() => void match(null)}>Read with Gemini</Button>
                  </>}
                </>)}
            </div>
          </footer>
        </>}
      </DialogContent>
    </Dialog>
    {print && <BillPrintDialog doc={print} close={() => setPrint(null)} />}
  </div>;
}

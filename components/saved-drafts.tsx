"use client";

import { useEffect, useRef, useState, type Ref } from "react";
import { ArrowRight, Check, FileClock, Trash2 } from "lucide-react";
import { kinds } from "@/lib/billing";
import { useEditorDrafts, useRemoveDraft } from "@/lib/workspace";
import { KindIcon } from "./billing-ui";
import type { EditorRequest } from "./document-editor";
import { Button } from "./ui/button";
import { DialogDescription, DialogTitle } from "./ui/dialog";

const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
const draftCountLabel = (count: number) => `${count} unfinished ${count === 1 ? "document" : "documents"}`;

export function DraftButton({ buttonRef, open, feedbackPaused, onClick }: {
  buttonRef: Ref<HTMLButtonElement>; open: boolean; feedbackPaused: boolean; onClick: () => void;
}) {
  const count = useEditorDrafts().length;
  const [previousCount, setPreviousCount] = useState(count);
  const [addedCount, setAddedCount] = useState<number | null>(null);
  if (count !== previousCount) {
    setPreviousCount(count);
    setAddedCount(count > previousCount ? count : null);
  }

  const showFeedback = addedCount !== null && !feedbackPaused;
  useEffect(() => {
    if (!showFeedback) return;
    const timer = window.setTimeout(() => setAddedCount(null), 2800);
    return () => window.clearTimeout(timer);
  }, [addedCount, showFeedback]);

  return <div className="draft-control">
    <Button ref={buttonRef} type="button" variant="outline" className="draft-button" aria-label={`Drafts, ${draftCountLabel(count)}`}
      aria-haspopup="dialog" aria-expanded={open} onClick={onClick}>
      <FileClock size={17} aria-hidden="true" /><span className="draft-button-label" aria-hidden="true">Drafts</span>
      <span key={addedCount} className="draft-count" data-filled={count > 0} data-added={showFeedback} aria-hidden="true">{count}</span>
    </Button>
    <span role="status" className="sr-only">{showFeedback && `Draft saved. ${draftCountLabel(count)}.`}</span>
    {showFeedback && <span key={addedCount} className="draft-notice" aria-hidden="true"><Check size={14} /> Draft saved</span>}
  </div>;
}

export function DraftShortcut({ onClick }: { onClick: () => void }) {
  const count = useEditorDrafts().length;
  if (!count) return null;
  return <button className="draft-shortcut" type="button" onClick={onClick}>
    <span className="kind-icon tone-lime"><FileClock size={18} /></span>
    <span><b>Resume drafts</b><small>{draftCountLabel(count)}</small></span>
    <ArrowRight size={16} />
  </button>;
}

export function DraftDrawer({ openKeys, resume }: { openKeys: string[]; resume: (request: EditorRequest, title: string) => void }) {
  const drafts = useEditorDrafts();
  const { mutateAsync: removeDraft, isPending } = useRemoveDraft();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState("");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const discardTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => { titleRef.current?.focus(); }, []);

  async function discard(key: string) {
    if (isPending || openKeys.includes(key)) return;
    setError("");
    try {
      await removeDraft(key);
      setConfirming(null);
      titleRef.current?.focus({ preventScroll: true });
    } catch {
      setError("Could not discard this draft. Try again.");
    }
  }

  return <>
    <header className="dialog-heading"><div><DialogTitle ref={titleRef} tabIndex={-1}>Drafts</DialogTitle>
      <DialogDescription>{draftCountLabel(drafts.length)}</DialogDescription></div></header>
    {drafts.length ? <ul className="saved-drafts">{drafts.map(({ key, doc, updatedAt }) => {
      const title = doc.id ? "Edit " + doc.number : "New " + kinds[doc.kind].name.toLowerCase();
      const description = [doc.party.name, doc.sourceNumber, dateTime.format(updatedAt)].filter(Boolean).join(" · ");
      const isOpen = openKeys.includes(key);
      const isConfirming = confirming === key;
      return <li className="saved-draft" key={key}>
        <div className="saved-draft-row">
          <button className="saved-draft-resume" type="button" disabled={isPending}
            onClick={() => resume({ kind: doc.kind, id: doc.id || undefined, sourceId: doc.sourceId, draftKey: key }, title)}>
            <KindIcon kind={doc.kind} /><span><b>{title}</b><small>{description}</small>{isOpen && <small>Open in workspace</small>}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
          {!isOpen && <Button variant="ghost" size="icon" type="button" className="saved-draft-discard" aria-label={`Discard ${title.toLowerCase()}`}
            aria-expanded={isConfirming} title="Discard draft" disabled={isPending} onClick={event => {
              discardTrigger.current = event.currentTarget;
              setError("");
              setConfirming(isConfirming ? null : key);
            }}><Trash2 size={16} aria-hidden="true" /></Button>}
        </div>
        {!isOpen && isConfirming && <div className="draft-discard-confirmation">
          <p>Discard this draft? Its unfinished changes will be lost.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div>
            <Button autoFocus variant="outline" size="sm" type="button" disabled={isPending} onClick={() => {
              setConfirming(null);
              discardTrigger.current?.focus();
            }}>Keep draft</Button>
            <Button size="sm" type="button" disabled={isPending} onClick={() => void discard(key)}>{isPending ? "Discarding…" : "Discard draft"}</Button>
          </div>
        </div>}
      </li>;
    })}</ul> : <div className="draft-empty"><span className="kind-icon tone-lime"><FileClock size={20} aria-hidden="true" /></span>
      <b>No drafts yet</b><p>Unfinished changes appear here after they autosave.</p></div>}
  </>;
}

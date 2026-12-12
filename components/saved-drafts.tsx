"use client";

import { ArrowRight, FileClock } from "lucide-react";
import { kinds, type Workspace } from "@/lib/billing";
import { useEditorDrafts } from "@/lib/workspace";
import { KindIcon } from "./billing-ui";
import type { EditorRequest } from "./document-editor";
import { DialogDescription, DialogTitle } from "./ui/dialog";

const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

export function DraftShortcut({ onClick }: { onClick: () => void }) {
  const count = useEditorDrafts().length;
  if (!count) return null;
  return <button className="draft-shortcut" type="button" onClick={onClick}>
    <span className="kind-icon tone-lime"><FileClock size={18} /></span>
    <span><b>Resume drafts</b><small>{count} unfinished {count === 1 ? "document" : "documents"}</small></span>
    <ArrowRight size={16} />
  </button>;
}

export function DraftPicker({ workspace, resume }: { workspace: Workspace; resume: (request: EditorRequest) => void }) {
  const drafts = useEditorDrafts();
  return <>
    <header className="dialog-heading"><div><DialogTitle>Resume a draft</DialogTitle><DialogDescription>Pick up an unfinished document from your account.</DialogDescription></div></header>
    {drafts.length ? <div className="saved-drafts">{drafts.map(({ key, doc, updatedAt }) => {
      const source = workspace.documents.find(item => item.id === doc.sourceId);
      const title = doc.id ? "Edit " + doc.number : "New " + kinds[doc.kind].name.toLowerCase();
      const description = [doc.party.name, source?.number, dateTime.format(updatedAt)].filter(Boolean).join(" · ");
      return <button key={key} type="button" onClick={() => resume({ kind: doc.kind, id: doc.id || undefined, sourceId: doc.sourceId, draftKey: key })}>
        <KindIcon kind={doc.kind} /><span><b>{title}</b><small>{description}</small></span><ArrowRight size={16} />
      </button>;
    })}</div> : <p className="empty-line">You have no unfinished documents in this workspace.</p>}
  </>;
}

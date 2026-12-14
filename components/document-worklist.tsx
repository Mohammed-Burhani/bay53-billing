"use client";

import { useState } from "react";
import { ArrowUpRight, Check, ChevronDown, Copy, Link2, Pencil, type LucideIcon } from "lucide-react";
import { convertedDocuments, dateLabel, kinds, money, relatedDocuments, shiftedDate, suggestedActions, totals, type BillingDocument, type Kind, type Status } from "@/lib/billing";
import { documentActionName, DocumentStatus, KindIcon, kindIcons } from "./billing-ui";
import { Button } from "./ui/button";

type WorklistActions = {
  open: (doc: BillingDocument) => void;
  edit: (doc: BillingDocument) => void;
  changeStatus: (doc: BillingDocument, status: Status) => void;
  createFrom: (kind: Kind, sourceId: string) => void;
  copyLink: (doc: BillingDocument) => void;
};

type RowAction = { key: string; label: string; icon: LucideIcon; run: () => void };

function WorklistRow({ doc, documents, today, expanded, toggle, actions, statusPending }: {
  doc: BillingDocument; documents: BillingDocument[]; today: string; expanded: boolean; toggle: () => void; actions: WorklistActions; statusPending: boolean;
}) {
  const converted = convertedDocuments(doc, documents)[0];
  const linked = expanded ? relatedDocuments(doc, documents) : [];
  const available = suggestedActions(doc, documents).map(kind => ({
    key: kind, label: documentActionName(kind, doc.kind), icon: kindIcons[kind], run: () => actions.createFrom(kind, doc.id),
  }));
  const edit: RowAction = { key: "edit", label: "Edit", icon: Pencil, run: () => actions.edit(doc) };
  const open: RowAction = { key: "open", label: "Open", icon: ArrowUpRight, run: () => actions.open(doc) };
  const copy: RowAction = { key: "copy", label: "Copy link", icon: Copy, run: () => actions.copyLink(doc) };
  let primary = edit;
  if (doc.status === "Unpaid") primary = { key: "paid", label: statusPending ? "Saving payment…" : "Mark paid", icon: Check, run: () => actions.changeStatus(doc, "Paid") };
  else if (converted) primary = { key: "linked:" + converted.id, label: "Open " + kinds[converted.kind].name.toLowerCase(), icon: ArrowUpRight, run: () => actions.open(converted) };
  else if (doc.status === "Void") primary = open;
  else primary = available.find(action => action.key === "invoice") ?? edit;

  const detailId = "worklist-detail-" + doc.id;
  const date = dateLabel(doc.date, { day: "numeric", month: "short", year: doc.date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" });
  const PrimaryIcon = primary.icon;
  const dueLabel = doc.kind === "quote" ? "Valid until" : "Due";
  const showDue = doc.due && ["quote", "invoice", "purchase"].includes(doc.kind);
  const quotation = doc.kind === "quote";
  const status = <DocumentStatus doc={doc} converted={!!converted} today={today} pending={statusPending}
    change={next => actions.changeStatus(doc, next)} />;

  return <li className="worklist-entry" data-expanded={expanded}>
    <div className={quotation ? "worklist-row worklist-quote" : "worklist-row"}>
      <button className="worklist-open" type="button" onClick={open.run} aria-label={"Open " + doc.number + " for " + doc.party.name}>
        <KindIcon kind={doc.kind} />
        <span className="worklist-identity">
          <b title={doc.party.name}>{doc.party.name}</b>
          <small><strong>{doc.number}</strong><span aria-hidden="true">·</span><time dateTime={doc.date}>{date}</time></small>
        </span>
      </button>
      {quotation && <div className="worklist-quote-status">{status}</div>}
      <div className="worklist-amount">
        <strong>{money(totals(doc).total)}</strong>
        {!quotation && status}
      </div>
      <div className="worklist-tools">
        <Button type="button" variant={primary.key === "paid" || primary.key === "invoice" ? "accent" : "outline"} size="sm" className="worklist-primary"
          disabled={statusPending}
          aria-label={primary.label + " for " + doc.number} title={primary.label} onClick={primary.run}>
          <PrimaryIcon size={15} /><span>{primary.label}</span>
        </Button>
        <Button type="button" variant="ghost" size="icon" className="worklist-expand" aria-label={(expanded ? "Hide" : "Show") + " actions for " + doc.number}
          aria-expanded={expanded} aria-controls={expanded ? detailId : undefined} onClick={toggle}>
          <ChevronDown size={17} />
        </Button>
      </div>
    </div>
    {expanded && <div className="worklist-detail" id={detailId}>
      <dl className="worklist-facts">
        <div><dt>Items</dt><dd>{doc.lines.slice(0, 2).map(line => line.quantity + " × " + line.name).join(" · ")}{doc.lines.length > 2 ? " · +" + (doc.lines.length - 2) + " more" : ""}</dd></div>
        {showDue && <div><dt>{dueLabel}</dt><dd>{dateLabel(doc.due)}</dd></div>}
        {doc.reference && <div><dt>Reference</dt><dd>{doc.reference}</dd></div>}
        {doc.kind === "quote" && converted && <div><dt>Status</dt><dd>Converted by linked {kinds[converted.kind].name.toLowerCase()}</dd></div>}
      </dl>
      <div className="worklist-extra" role="group" aria-label={"Actions for " + doc.number}>
        {[open, edit, copy, ...available].filter(action => action.key !== primary.key).map(({ key, label, icon: Icon, run }) =>
          <Button key={key} type="button" variant="outline" size="sm" disabled={statusPending && key !== "open" && key !== "copy"} onClick={run}><Icon size={14} />{label}</Button>)}
        {linked.filter(item => "linked:" + item.id !== primary.key).slice(0, 2).map(item =>
          <Button key={item.id} type="button" variant="ghost" size="sm" onClick={() => actions.open(item)} title={kinds[item.kind].name}><Link2 size={14} />{item.number}</Button>)}
      </div>
    </div>}
  </li>;
}

export function DocumentWorklist({ rows, documents, today, actions, pendingStatuses }: {
  rows: BillingDocument[]; documents: BillingDocument[]; today: string; actions: WorklistActions; pendingStatuses: ReadonlySet<string>;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const groups = { "Upcoming": [], "Today": [], "Last 7 days": [], "Earlier": [] } as Record<string, BillingDocument[]>;
  const recent = shiftedDate(today, -7);
  for (const doc of rows) {
    if (doc.date > today) groups.Upcoming.push(doc);
    else if (doc.date === today) groups.Today.push(doc);
    else if (doc.date >= recent) groups["Last 7 days"].push(doc);
    else groups.Earlier.push(doc);
  }

  return <div className="document-worklist">
    {Object.entries(groups).map(([label, members], index) => members.length > 0 && <section key={label} className="worklist-group" aria-labelledby={"worklist-group-" + index}>
      <h2 id={"worklist-group-" + index}><span>{label}</span><span className="worklist-count">{members.length}</span></h2>
      <ul>{members.map(doc => <WorklistRow key={doc.id} doc={doc} documents={documents} today={today} expanded={expanded === doc.id} statusPending={pendingStatuses.has(doc.id)}
        toggle={() => setExpanded(expanded === doc.id ? null : doc.id)} actions={actions} />)}</ul>
    </section>)}
  </div>;
}

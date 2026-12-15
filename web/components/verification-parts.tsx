// Shared pieces of the documents page (specialist) and the moderation case page (staff). Server components.
import type { Messages } from "@/lib/i18n";
import type { CheckReport } from "@/lib/verification/auto-check";
import { ownerMayDelete } from "@/lib/verification/document-review";
import type { DocumentRow } from "@/lib/verification/service";
import { DeleteDocumentButton } from "./verification-forms";
import v from "./verification.module.css";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const MARKS = { pass: "✓", warn: "!", fail: "✕", skipped: "–" } as const;

type ListProps = {
  docs: DocumentRow[];
  m: Messages["verification"];
  numbers: string;
  /** Whether the profile itself may be edited; each document's own ticket status decides the rest (ADR 0015). */
  canDelete: boolean;
  /** Show each document's ticket status and the rejection reason (the owner's own pages). */
  review?: boolean;
  /** Staff: short-lived signed download links by document id; a document without one gets no link. */
  urls?: Record<string, string | null>;
};

export function DocumentList({ docs, m, numbers, canDelete, review = false, urls }: ListProps) {
  if (docs.length === 0) return <p className={v.intro}>{m.docsEmpty}</p>;
  const date = new Intl.DateTimeFormat(numbers, { dateStyle: "medium" });
  const mb = new Intl.NumberFormat(numbers, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  return (
    <ul className={v.docs}>
      {docs.map((d) => (
        <li key={d.id} className={v.doc}>
          <div>
            <p className={v.docName}>{d.fileName}</p>
            <p className={v.docMeta}>
              {m.kinds[d.kind]} · {fill(m.sizeMb, { size: mb.format(Math.max(d.sizeBytes / (1024 * 1024), 0.1)) })} · {fill(m.uploadedOn, { date: date.format(d.createdAt) })}
            </p>
            {review ? (
              <p className={v.docMeta}>
                <span className={`${v.reviewPill} ${v[`review_${d.reviewStatus}`]}`}>{m.review.statuses[d.reviewStatus]}</span>
              </p>
            ) : null}
            {review && d.reviewStatus === "rejected" && d.reviewReason ? (
              <div className={v.reason}>
                <strong>{m.reasonLabel}</strong>
                {d.reviewReason}
              </div>
            ) : null}
          </div>
          <div className={v.docActions}>
            {urls === undefined || urls[d.id] ? (
              <a className={v.link} href={urls?.[d.id] ?? `/api/verification/documents/${d.id}`} download aria-label={`${m.download}: ${d.fileName}`}>
                {m.download}
              </a>
            ) : null}
            {ownerMayDelete(d.reviewStatus, canDelete) && !urls ? <DeleteDocumentButton m={m} id={d.id} name={d.fileName} /> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function CheckList({ report, m }: { report: CheckReport; m: Messages["verification"] }) {
  return (
    <ul className={v.checks}>
      {report.items.map((it) => (
        <li key={it.code} className={`${v.check} ${v[it.result]}`}>
          <span className={v.mark} aria-hidden="true">
            {MARKS[it.result]}
          </span>
          <span>
            {m.checks[it.code]}
            {it.count ? ` (${it.count})` : ""}
            <span className={v.result}>{m.results[it.result]}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

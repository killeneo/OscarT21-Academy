// Shared pieces of the documents page (specialist) and the moderation case page (staff). Server components.
import type { Messages } from "@/lib/i18n";
import type { CheckReport } from "@/lib/verification/auto-check";
import type { DocumentRow } from "@/lib/verification/service";
import { DeleteDocumentButton } from "./verification-forms";
import v from "./verification.module.css";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const MARKS = { pass: "✓", warn: "!", fail: "✕", skipped: "–" } as const;

export function DocumentList({ docs, m, numbers, canDelete }: { docs: DocumentRow[]; m: Messages["verification"]; numbers: string; canDelete: boolean }) {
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
          </div>
          <div className={v.docActions}>
            <a className={v.link} href={`/api/verification/documents/${d.id}`} download aria-label={`${m.download}: ${d.fileName}`}>
              {m.download}
            </a>
            {canDelete ? <DeleteDocumentButton m={m} id={d.id} name={d.fileName} /> : null}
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

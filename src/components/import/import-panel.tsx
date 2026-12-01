"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { Alert, Badge } from "@/components/ui/primitives";
import { ApiError, errorMessage, uploadFile } from "@/lib/client-api";
import { importSlug, MAX_IMPORT_BYTES, type ImportCheckResult, type ImportRowResult, type ImportRunResult, type ImportTypeKey } from "@/modules/imports/client";

const SHOW_ROWS = 300;

/**
 * Upload → check (nothing saved, every row ✅ / ⏭ / ❌) → import (all or nothing). The same file is sent
 * again for the import and checked again on the server.
 */
export function ImportPanel({ type }: { type: ImportTypeKey }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"check" | "import" | null>(null);
  const [check, setCheck] = useState<ImportCheckResult | null>(null);
  const [done, setDone] = useState<ImportRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedRows, setFailedRows] = useState<ImportRowResult[]>([]);
  const [problemsOnly, setProblemsOnly] = useState(true);
  const slug = importSlug(type);

  async function choose(next: File | null) {
    setFile(next);
    setCheck(null);
    setDone(null);
    setError(null);
    setFailedRows([]);
    if (!next) return;
    if (next.size > MAX_IMPORT_BYTES) {
      setError(`The file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB — split it into smaller files.`);
      return;
    }
    setBusy("check");
    try {
      const result = await uploadFile<ImportCheckResult>(`/api/import/${slug}/check?name=${encodeURIComponent(next.name)}`, next);
      setCheck(result);
      setProblemsOnly(result.errors > 0);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    if (!file || !check) return;
    if (!window.confirm(`Import ${check.ok} new row(s) from ${file.name}? Rows that already exist are skipped.`)) return;
    setBusy("import");
    setError(null);
    setFailedRows([]);
    try {
      const result = await uploadFile<ImportRunResult>(`/api/import/${slug}/run?name=${encodeURIComponent(file.name)}`, file);
      setDone(result);
      setCheck(null);
      setFile(null);
      if (input.current) input.current.value = "";
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      const rows = err instanceof ApiError ? (err.details as { rows?: ImportRowResult[] } | undefined)?.rows : undefined;
      if (rows) setFailedRows(rows);
    } finally {
      setBusy(null);
    }
  }

  const visible = check ? (problemsOnly ? check.rows.filter((r) => r.status === "error") : check.rows) : [];
  const canImport = Boolean(check && check.fileProblems.length === 0 && check.errors === 0 && check.ok > 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <a href={`/api/import/${slug}/template`} className={buttonClass("secondary")}>
          <Icon name="download" className="h-4 w-4" /> Download template
        </a>
        <label className={`${buttonClass("primary")} ${busy ? "pointer-events-none opacity-60" : ""}`}>
          <Icon name="plus" className="h-4 w-4" /> {busy === "check" ? "Checking…" : file ? "Choose another file" : "Choose file to check"}
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="hidden"
            onChange={(e) => choose(e.target.files?.[0] ?? null)}
          />
        </label>
        {file ? <span className="text-sm text-slate-500">{file.name}</span> : null}
      </div>

      {error ? <Alert>{error}</Alert> : null}
      {failedRows.length > 0 ? <RowTable rows={failedRows} /> : null}
      {done ? (
        <Alert tone="green">
          Imported <strong>{done.number}</strong>: {done.summary.join(" · ")}
          {done.skipped > 0 ? ` · ${done.skipped} row(s) already existed and were skipped` : ""}.
        </Alert>
      ) : null}

      {check ? (
        <div className="space-y-3 rounded-lg border border-slate-200 p-4">
          {check.fileProblems.length > 0 ? (
            <Alert>
              {check.fileProblems.map((p) => (
                <div key={p}>{p}</div>
              ))}
            </Alert>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-slate-600">{check.rowCount} row(s) checked — nothing saved yet:</span>
                <Badge tone="green">✓ {check.ok} new</Badge>
                {check.skipped > 0 ? <Badge>{check.skipped} already exist (skipped)</Badge> : null}
                {check.errors > 0 ? <Badge tone="red">✕ {check.errors} to fix</Badge> : null}
              </div>
              {check.errors === 0 && check.summary.length > 0 ? (
                <ul className="list-disc pl-5 text-sm text-slate-700">
                  {check.summary.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              ) : null}
              {check.errors > 0 ? (
                <Alert tone="amber">
                  Fix the rows marked ✕ in your Excel file, save it, then choose it again. Nothing is imported until every row is correct.
                </Alert>
              ) : null}
              {check.ignoredColumns.length > 0 ? (
                <p className="text-xs text-slate-500">Ignored columns: {check.ignoredColumns.join(", ")}</p>
              ) : null}
              <div className="flex gap-2 text-sm">
                <button
                  type="button"
                  className={`rounded-full border px-3 py-1 ${problemsOnly ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}
                  onClick={() => setProblemsOnly(true)}
                >
                  Problems only
                </button>
                <button
                  type="button"
                  className={`rounded-full border px-3 py-1 ${!problemsOnly ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}
                  onClick={() => setProblemsOnly(false)}
                >
                  All rows
                </button>
              </div>
              {visible.length > 0 ? <RowTable rows={visible.slice(0, SHOW_ROWS)} /> : <p className="text-sm text-slate-500">No problems found.</p>}
              {visible.length > SHOW_ROWS ? <p className="text-xs text-slate-500">Showing the first {SHOW_ROWS} of {visible.length}.</p> : null}
              <div className="flex justify-end">
                <Button onClick={runImport} disabled={!canImport} loading={busy === "import"}>
                  <Icon name="check" className="h-4 w-4" /> Import {check.ok} row(s)
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function RowTable({ rows }: { rows: ImportRowResult[] }) {
  return (
    <div className="max-h-96 overflow-y-auto rounded-md border border-slate-200">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">Row</th>
            <th className="px-3 py-2 font-medium">Item</th>
            <th className="px-3 py-2 font-medium">Result</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.row} className={r.status === "error" ? "bg-rose-50/50" : ""}>
              <td className="px-3 py-1.5 tabular-nums text-slate-500">{r.row}</td>
              <td className="px-3 py-1.5">{r.label || "—"}</td>
              <td className={`px-3 py-1.5 ${r.status === "error" ? "text-rose-700" : r.status === "skip" ? "text-slate-500" : "text-emerald-700"}`}>
                {r.status === "error" ? "✕ " : r.status === "skip" ? "⏭ " : "✓ "}
                {r.message}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

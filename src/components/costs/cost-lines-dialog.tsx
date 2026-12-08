"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import type { CostCorrectionResult, CostLinePlan } from "@/modules/costs/client";

export type CostLine = { key: string; label: string; sku: string; serialized: boolean; quantity: number; costCents: number };
export type CostField = { name: string; label: string; required?: boolean; placeholder?: string; initial?: string; maxLength: number };

/**
 * Correct the costs of a document's lines (goods receipt → invoice costs, stock-in adjustment → opening stock typed
 * wrong …). Check first — it shows what changes (phones, sold ones' profit, transfers, accessories' average) — then save.
 */
export function CostLinesDialog({
  buttonLabel,
  buttonVariant = "secondary",
  title,
  intro,
  currency,
  lines,
  costLabel,
  fields,
  endpoint,
  buildBody,
}: {
  buttonLabel: string;
  buttonVariant?: "primary" | "secondary";
  title: string;
  intro: ReactNode;
  currency: string;
  lines: CostLine[];
  /** Header of the new-cost column, e.g. "Invoice cost" */
  costLabel: string;
  fields: CostField[];
  endpoint: string;
  buildBody: (costs: Record<string, number>, values: Record<string, string>) => Record<string, unknown>;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [open, setOpen] = useState(false);
  const [costs, setCosts] = useState<Record<string, number>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<{ key: string; result: CostCorrectionResult } | null>(null);
  const [saved, setSaved] = useState<CostCorrectionResult | null>(null);

  function start() {
    setCosts(Object.fromEntries(lines.map((l) => [l.key, l.costCents])));
    setValues(Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ""])));
    setError(null);
    setChecked(null);
    setSaved(null);
    setOpen(true);
  }

  const body = buildBody(costs, values);
  // what was checked: the costs (notes / invoice no. / reason can still be typed after checking)
  const key = JSON.stringify(body.lines ?? body);
  const upToDate = checked?.key === key;
  const missing = fields.find((f) => f.required && !(values[f.name] ?? "").trim());

  async function run(check: boolean) {
    setError(null);
    if (!check && missing) return setError(`${missing.label}: required`);
    setBusy(true);
    try {
      // checking needs no reason yet
      const checkValues = Object.fromEntries(fields.map((f) => [f.name, (values[f.name] ?? "").trim() || (f.required ? "(check)" : "")]));
      const sent = check ? buildBody(costs, checkValues) : body;
      const result = await apiRequest<CostCorrectionResult>(endpoint, { body: { ...sent, check } });
      if (check) setChecked({ key, result });
      else {
        setSaved(result);
        router.refresh();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const shown = saved ?? (upToDate && checked ? checked.result : null);

  return (
    <>
      <Button variant={buttonVariant} size="sm" onClick={start}>
        {buttonLabel}
      </Button>
      <Modal
        open={open}
        title={title}
        onClose={() => setOpen(false)}
        size="xl"
        footer={
          saved ? (
            <Button onClick={() => setOpen(false)}>Done</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="secondary" onClick={() => run(true)} loading={busy && !upToDate}>
                Check
              </Button>
              <Button onClick={() => run(false)} loading={busy && upToDate} disabled={!upToDate || Boolean(missing)}>
                Save costs
              </Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
          {saved ? (
            <Alert tone="green">
              Saved{saved.adjustmentNumber ? ` — adjustment ${saved.adjustmentNumber}` : ""}. The new costs are on the document, the phones and
              the sales listed below.
            </Alert>
          ) : (
            <div className="text-sm text-slate-600">{intro}</div>
          )}

          {!saved ? (
            <>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Cost now</th>
                      <th className="px-3 py-2 text-right">{costLabel}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines.map((l) => (
                      <tr key={l.key}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900">{l.label}</div>
                          <div className="text-xs text-slate-500">
                            {l.sku} {l.serialized ? <Badge tone="indigo">IMEI</Badge> : null}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.quantity}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${l.costCents === 0 ? "font-medium text-rose-600" : ""}`}>{money(l.costCents)}</td>
                        <td className="px-3 py-2">
                          <MoneyInput
                            className="ml-auto w-32"
                            value={costs[l.key] ?? l.costCents}
                            onChange={(c) => setCosts((all) => ({ ...all, [l.key]: c }))}
                            ariaLabel={`${costLabel} of ${l.label}`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {fields.map((f) => (
                  <Field key={f.name} label={f.required ? f.label : `${f.label} (optional)`}>
                    <input
                      className={inputClass}
                      value={values[f.name] ?? ""}
                      onChange={(e) => setValues((all) => ({ ...all, [f.name]: e.target.value }))}
                      maxLength={f.maxLength}
                      placeholder={f.placeholder}
                    />
                  </Field>
                ))}
              </div>
            </>
          ) : null}

          {shown ? <CostCorrectionSummary result={shown} money={money} /> : null}
          {!saved && checked && !upToDate ? <p className="text-xs text-amber-700">Something changed — Check again before saving.</p> : null}
        </div>
      </Modal>
    </>
  );
}

export function CostCorrectionSummary({ result, money }: { result: CostCorrectionResult; money: (c: number) => string }) {
  const changes = result.lines.filter((l) => l.fromCents !== l.toCents);
  if (changes.length === 0) return <p className="text-sm text-slate-600">No cost changes.</p>;
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      <div className="font-medium text-slate-900">{result.saved ? "What changed" : "What will change"}</div>
      <ul className="space-y-2">
        {changes.map((l) => (
          <li key={l.key}>
            <div>
              <span className="font-medium">{l.description}</span>: {money(l.fromCents)} → <strong>{money(l.toCents)}</strong>
            </div>
            <LineEffects line={l} money={money} />
          </li>
        ))}
      </ul>
      {result.intercompanyInvoices.length > 0 ? (
        <Alert tone="amber">
          Inter-company invoices issued with the old cost: {result.intercompanyInvoices.map((i) => `${i.number} (${i.transferNumber})`).join(", ")} —
          void them and issue them again on the transfer.
        </Alert>
      ) : null}
    </div>
  );
}

function LineEffects({ line, money }: { line: CostLinePlan; money: (c: number) => string }) {
  const items: string[] = [];
  if (line.serialized) {
    items.push(line.units === 1 ? (line.unitsToChange === 1 ? "the phone gets the new cost" : "the phone is left alone") : `${line.unitsToChange} of ${line.units} phones get the new cost`);
    if (line.salesToChange > 0) items.push(`profit corrected on ${line.salesToChange} sale line${line.salesToChange === 1 ? "" : "s"} (${line.saleNumbers.join(", ")})`);
    if (line.transfersToChange > 0) items.push(`${line.transfersToChange} transfer line${line.transfersToChange === 1 ? "" : "s"}`);
  } else if (line.inStock !== null) {
    items.push(
      line.inStock > 0
        ? `${line.inStock} of ${line.quantity} still in stock (estimate) — average cost ${money(line.averageFromCents ?? 0)} → ${money(line.averageToCents ?? 0)}; sold ones keep their cost`
        : "none of them is in stock any more — the average cost stays; sold ones keep their cost",
    );
  }
  return (
    <div className="text-xs text-slate-600">
      {items.join(" · ")}
      {line.unitsSkipped.length > 0 ? (
        <div className="text-amber-700">
          Left alone (cost changed separately): {line.unitsSkipped.map((u) => `${u.identifier} (${money(u.costCents)})`).join(", ")}
        </div>
      ) : null}
    </div>
  );
}

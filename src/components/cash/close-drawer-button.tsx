"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import {
  denominationLabel,
  denominationsFor,
  denominationTotal,
  differenceLabel,
  type CashCloseResult,
  type SettlementLine,
} from "@/modules/sales/client";

/**
 * End-of-day settlement: count the cash (notes & coins, or the total), enter each card / e-wallet total from the
 * terminal or bank app, choose the float to leave for the next opening, then close. With blind count,
 * `expectedCents` is null and the differences show after closing.
 */
export function CloseDrawerButton({
  sessionId,
  currency,
  openingCents,
  expectedCents,
  settlement,
}: {
  sessionId: string;
  currency: string;
  /** Suggested float to leave (same as this opening) */
  openingCents: number;
  /** null = blind count */
  expectedCents: number | null;
  /** Non-cash methods to check against the terminal / bank (expected shown only when not blind) */
  settlement: SettlementLine[];
}) {
  const router = useRouter();
  const denominations = denominationsFor(currency);
  const [open, setOpen] = useState(false);
  const [byNotes, setByNotes] = useState(denominations.length > 0);
  const [pieces, setPieces] = useState<Record<string, string>>({});
  const [totalCents, setTotalCents] = useState(0);
  const [leftCents, setLeftCents] = useState(openingCents);
  const [note, setNote] = useState("");
  /** Terminal / bank totals as typed (cents); unused methods start at 0 */
  const [reported, setReported] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(settlement.map((l) => [l.paymentMethodId, l.count > 0 ? null : 0])),
  );
  const blind = expectedCents === null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const money = (c: number) => formatMoney(c, currency);

  const counts: Record<string, number> = Object.fromEntries(
    Object.entries(pieces)
      .map(([value, text]) => [value, Number.parseInt(text, 10)] as const)
      .filter(([, n]) => Number.isInteger(n) && n > 0),
  );
  const countedCents = byNotes ? denominationTotal(counts) : totalCents;
  const takenOutCents = countedCents - leftCents;

  async function close() {
    if (leftCents > countedCents) return setError("You cannot leave more cash in the drawer than you counted.");
    const missing = settlement.find((l) => reported[l.paymentMethodId] === null || reported[l.paymentMethodId] === undefined);
    if (missing) return setError(`Enter the ${missing.methodName} total from the terminal / bank app.`);
    if (!window.confirm(`Close the drawer with ${money(countedCents)} counted? It cannot be changed after closing.`)) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiRequest<CashCloseResult>("/api/cash/close", {
        body: {
          sessionId,
          countedCents,
          denominations: byNotes ? counts : null,
          leftInDrawerCents: leftCents,
          note: note.trim() || null,
          settlements: settlement.map((l) => ({ paymentMethodId: l.paymentMethodId, reportedCents: reported[l.paymentMethodId] ?? 0 })),
        },
      });
      router.push(`/cash/${result.id}?closed=1`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="danger"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        <Icon name="check" className="h-4 w-4" /> Close &amp; settle
      </Button>
      <Modal
        open={open}
        title="End-of-day settlement · close the drawer"
        size="lg"
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={close} loading={busy}>
              Close drawer · cash {money(countedCents)}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
          {expectedCents === null ? (
            <Alert tone="blue">Count all the cash in the drawer. The difference is shown after you close.</Alert>
          ) : null}

          {denominations.length > 0 ? (
            <div className="flex gap-2 text-sm">
              <button
                type="button"
                className={`rounded-full border px-3 py-1 ${byNotes ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}
                onClick={() => setByNotes(true)}
              >
                Count notes &amp; coins
              </button>
              <button
                type="button"
                className={`rounded-full border px-3 py-1 ${!byNotes ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}
                onClick={() => setByNotes(false)}
              >
                Enter the total
              </button>
            </div>
          ) : null}

          {byNotes ? (
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {denominations.map((cents) => {
                const n = counts[String(cents)] ?? 0;
                return (
                  <label key={cents} className="flex items-center gap-2 text-sm">
                    <span className="w-12 text-right font-medium tabular-nums text-slate-700">{denominationLabel(cents, currency)}</span>
                    <span className="text-slate-400">×</span>
                    <input
                      inputMode="numeric"
                      className={`${inputClass} w-20 text-right tabular-nums`}
                      value={pieces[String(cents)] ?? ""}
                      onChange={(e) => setPieces((p) => ({ ...p, [String(cents)]: e.target.value.replace(/[^\d]/g, "").slice(0, 5) }))}
                      aria-label={`Number of ${denominationLabel(cents, currency)}`}
                    />
                    <span className="ml-auto tabular-nums text-slate-500">{n > 0 ? money(n * cents) : ""}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <Field label="Cash counted">
              <MoneyInput value={totalCents} onChange={setTotalCents} ariaLabel="Cash counted" />
            </Field>
          )}

          <div className="rounded-lg bg-slate-50 px-4 py-3 text-sm">
            <div className="flex justify-between text-base font-semibold text-slate-900">
              <span>Counted</span>
              <span className="tabular-nums">{money(countedCents)}</span>
            </div>
            {expectedCents !== null ? (
              <>
                <div className="mt-1 flex justify-between text-slate-600">
                  <span>Expected</span>
                  <span className="tabular-nums">{money(expectedCents)}</span>
                </div>
                <div
                  className={`mt-1 flex justify-between font-medium ${
                    countedCents === expectedCents ? "text-emerald-700" : "text-rose-700"
                  }`}
                >
                  <span>Difference</span>
                  <span className="tabular-nums">{differenceLabel(countedCents - expectedCents, money)}</span>
                </div>
              </>
            ) : null}
          </div>

          {settlement.length > 0 ? (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Card / e-wallet settlement</h3>
              <p className="mb-2 text-xs text-slate-500">
                Print the settlement on each terminal (or check the bank app) and enter its total for today.
              </p>
              <div className="overflow-hidden rounded-md border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">Method</th>
                      {!blind ? <th className="px-3 py-1.5 text-right font-medium">System</th> : null}
                      <th className="px-3 py-1.5 text-right font-medium">Terminal / bank</th>
                      {!blind ? <th className="px-3 py-1.5 text-right font-medium">Difference</th> : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {settlement.map((l) => {
                      const value = reported[l.paymentMethodId];
                      const diff = value === null || value === undefined ? null : value - l.expectedCents;
                      return (
                        <tr key={l.paymentMethodId}>
                          <td className="px-3 py-1.5">
                            {l.methodName}
                            {!blind && l.count > 0 ? <span className="text-xs text-slate-400"> · {l.count}</span> : null}
                          </td>
                          {!blind ? <td className="px-3 py-1.5 text-right tabular-nums text-slate-600">{money(l.expectedCents)}</td> : null}
                          <td className="px-3 py-1.5">
                            <MoneyInput
                              className="ml-auto w-32"
                              value={value ?? 0}
                              onChange={(c) => setReported((r) => ({ ...r, [l.paymentMethodId]: c }))}
                              ariaLabel={`${l.methodName} total from the terminal`}
                            />
                            {value === null ? <div className="mt-0.5 text-right text-xs text-amber-700">Enter the total</div> : null}
                          </td>
                          {!blind ? (
                            <td className={`px-3 py-1.5 text-right tabular-nums ${diff === null ? "text-slate-400" : diff === 0 ? "text-emerald-700" : "text-rose-700"}`}>
                              {diff === null ? "—" : differenceLabel(diff, money)}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Leave in the drawer (float for next opening)"
              hint={takenOutCents >= 0 ? `Taken out (bank / owner): ${money(takenOutCents)}` : "More than you counted"}
              error={takenOutCents < 0 ? "Cannot be more than the cash counted" : undefined}
            >
              <MoneyInput value={leftCents} onChange={setLeftCents} ariaLabel="Left in drawer" />
            </Field>
            <Field label="Note (optional)">
              <input
                className={inputClass}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. $500 to bank tomorrow"
                maxLength={500}
              />
            </Field>
          </div>
        </div>
      </Modal>
    </>
  );
}

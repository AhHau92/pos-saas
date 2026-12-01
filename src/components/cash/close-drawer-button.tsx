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
import { denominationLabel, denominationsFor, denominationTotal, differenceLabel, type CashCloseResult } from "@/modules/sales/client";

/**
 * Close the drawer: count the cash (notes & coins, or the total), choose the float to leave for the next
 * opening, then close. With blind count, `expectedCents` is null and the difference shows after closing.
 */
export function CloseDrawerButton({
  sessionId,
  currency,
  openingCents,
  expectedCents,
}: {
  sessionId: string;
  currency: string;
  /** Suggested float to leave (same as this opening) */
  openingCents: number;
  /** null = blind count */
  expectedCents: number | null;
}) {
  const router = useRouter();
  const denominations = denominationsFor(currency);
  const [open, setOpen] = useState(false);
  const [byNotes, setByNotes] = useState(denominations.length > 0);
  const [pieces, setPieces] = useState<Record<string, string>>({});
  const [totalCents, setTotalCents] = useState(0);
  const [leftCents, setLeftCents] = useState(openingCents);
  const [note, setNote] = useState("");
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
        <Icon name="check" className="h-4 w-4" /> Close drawer
      </Button>
      <Modal
        open={open}
        title="Close drawer · count the cash"
        size="lg"
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={close} loading={busy}>
              Close drawer · {money(countedCents)}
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

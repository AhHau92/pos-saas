"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import type { AverageCostResult } from "@/modules/costs/client";

/**
 * "Change average cost" (product page → Stock & costs) for an accessory: the new average cost and why. Check shows what
 * the stock is worth before / after; saving records a Cost changed adjustment (stock ledger). Past sales keep their cost.
 */
export function AverageCostButton({
  variantId,
  label,
  currency,
  costCents,
}: {
  variantId: string;
  label: string;
  currency: string;
  costCents: number;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [open, setOpen] = useState(false);
  const [cost, setCost] = useState(costCents);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<{ cost: number; result: AverageCostResult } | null>(null);
  const [saved, setSaved] = useState<AverageCostResult | null>(null);

  function start() {
    setCost(costCents);
    setReason("");
    setError(null);
    setChecked(null);
    setSaved(null);
    setOpen(true);
  }

  // the reason can still be typed after checking; a different cost needs a new check
  const upToDate = checked?.cost === cost;

  async function run(check: boolean) {
    setError(null);
    if (cost === costCents) return setError("The new average cost is the same as now");
    if (!check && !reason.trim()) return setError("Say why the average cost changes");
    setBusy(true);
    try {
      const result = await apiRequest<AverageCostResult>(`/api/inventory/variants/${variantId}/average-cost`, {
        body: { costCents: cost, reason: reason.trim() || (check ? "(check)" : ""), check },
      });
      if (check) setChecked({ cost, result });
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
      <Button variant="secondary" size="sm" onClick={start}>
        Change average cost
      </Button>
      <Modal
        open={open}
        title={`Average cost · ${label}`}
        onClose={() => setOpen(false)}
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
              <Button onClick={() => run(false)} loading={busy && upToDate} disabled={!upToDate || !reason.trim()}>
                Save average cost
              </Button>
            </>
          )
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          {saved ? (
            <Alert tone="green">Saved{saved.adjustmentNumber ? ` — adjustment ${saved.adjustmentNumber}` : ""}.</Alert>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                Now: <strong className="tabular-nums">{money(costCents)}</strong> — the cost of every one in stock and of what is sold from
                now on. Past sales keep their cost. Each purchase&apos;s own price stays in the purchase history.
              </p>
              <Field label="New average cost">
                <MoneyInput value={cost} onChange={setCost} ariaLabel="New average cost" />
              </Field>
              <Field label="Why">
                <input
                  className={inputClass}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. supplier credit note, opening stock cost was a guess"
                  maxLength={200}
                />
              </Field>
            </>
          )}
          {shown ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <div>
                Average cost {money(shown.fromCents)} → <strong>{money(shown.toCents)}</strong>
              </div>
              <div className="text-xs text-slate-600">
                {shown.onHand > 0
                  ? `${shown.onHand} in stock (all outlets): worth ${money(shown.onHand * shown.fromCents)} → ${money(shown.onHand * shown.toCents)}`
                  : "None in stock now — the next delivery sets a new average anyway"}
              </div>
            </div>
          ) : null}
          {!saved && checked && !upToDate ? <p className="text-xs text-amber-700">The cost changed — Check again before saving.</p> : null}
        </div>
      </Modal>
    </>
  );
}

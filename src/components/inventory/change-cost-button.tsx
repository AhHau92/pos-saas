"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CostCorrectionSummary } from "@/components/costs/cost-lines-dialog";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import type { PhoneCostMode, PhoneCostResult } from "@/modules/costs/client";

/**
 * "Change cost" on the IMEI page. Two kinds:
 * - wrong from the start (typed wrong on receiving, a trade-in, opening stock …): the phone and the sales / transfers that
 *   used the old cost (profit corrected) — also for a phone already sold;
 * - from now on (price protection, a repair added): only the phone, past sales stay — only stock we still have.
 */
export function ChangeCostButton({
  unitId,
  identifier,
  currency,
  costCents,
  fromNowAllowed,
}: {
  unitId: string;
  identifier: string;
  currency: string;
  costCents: number;
  /** The phone is still ours (not sold / written off / returned / in transit) */
  fromNowAllowed: boolean;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [open, setOpen] = useState(false);
  const [cost, setCost] = useState(costCents);
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<PhoneCostMode>("FROM_START");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<{ key: string; result: PhoneCostResult } | null>(null);
  const [saved, setSaved] = useState<PhoneCostResult | null>(null);

  function start() {
    setCost(costCents);
    setReason("");
    setMode("FROM_START");
    setError(null);
    setChecked(null);
    setSaved(null);
    setOpen(true);
  }

  // what was checked: the cost and the kind (the reason can still be typed after checking)
  const key = JSON.stringify({ cost, mode });
  const upToDate = checked?.key === key;

  async function run(check: boolean) {
    setError(null);
    if (cost === costCents) return setError("The new cost is the same as now");
    if (!check && !reason.trim()) return setError("Say why the cost changes");
    setBusy(true);
    try {
      const result = await apiRequest<PhoneCostResult>(`/api/inventory/units/${unitId}/cost`, {
        body: { costCents: cost, mode, reason: reason.trim() || (check ? "(check)" : ""), check },
      });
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
  const option = (value: PhoneCostMode, title: string, text: string, disabled = false) => (
    <label
      className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
        mode === value ? "border-indigo-300 bg-indigo-50" : "border-slate-200"
      } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <input type="radio" className="mt-1" name="cost-mode" checked={mode === value} disabled={disabled} onChange={() => setMode(value)} />
      <span>
        <span className="block font-medium text-slate-900">{title}</span>
        <span className="block text-xs text-slate-600">{text}</span>
      </span>
    </label>
  );

  return (
    <>
      <Button variant="secondary" onClick={start}>
        Change cost
      </Button>
      <Modal
        open={open}
        title={`Change cost · ${identifier}`}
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
                Save cost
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
                Now: <strong className="tabular-nums">{money(costCents)}</strong>
              </p>
              <div className="space-y-2">
                {option(
                  "FROM_START",
                  "The cost was wrong from the start",
                  "Typed wrong (receiving, trade-in, opening stock …). The sales and transfers that used the old cost are corrected too — the profit of a sold phone changes.",
                )}
                {option(
                  "FROM_NOW",
                  "The cost changes from now on",
                  fromNowAllowed
                    ? "E.g. supplier price protection, a repair added. Only this phone — past sales stay as they were."
                    : "Only for phones we still have.",
                  !fromNowAllowed,
                )}
              </div>
              <Field label="New cost">
                <MoneyInput value={cost} onChange={setCost} ariaLabel="New cost" />
              </Field>
              <Field label="Why">
                <input
                  className={inputClass}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={mode === "FROM_START" ? "e.g. typed 100 instead of 1,000 on the trade-in" : "e.g. supplier price protection"}
                  maxLength={200}
                />
              </Field>
            </>
          )}
          {shown ? <CostCorrectionSummary result={shown} money={money} /> : null}
          {!saved && checked && !upToDate ? <p className="text-xs text-amber-700">Something changed — Check again before saving.</p> : null}
        </div>
      </Modal>
    </>
  );
}

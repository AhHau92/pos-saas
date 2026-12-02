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

/** "Change cost" on the IMEI page: correct the cost of a phone we still have (ADJ- document, kept in its history). */
export function ChangeCostButton({
  unitId,
  identifier,
  currency,
  costCents,
}: {
  unitId: string;
  identifier: string;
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

  function start() {
    setCost(costCents);
    setReason("");
    setError(null);
    setOpen(true);
  }

  async function save() {
    setError(null);
    if (cost === costCents) return setError("The new cost is the same as now");
    if (!reason.trim()) return setError("Say why the cost changes");
    setBusy(true);
    try {
      await apiRequest(`/api/inventory/units/${unitId}/cost`, { body: { costCents: cost, reason: reason.trim() } });
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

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
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} loading={busy}>
              Save cost
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-sm text-slate-600">
            Now: <strong className="tabular-nums">{money(costCents)}</strong>. The new cost is used for the profit when this phone is sold. The
            change is kept in its history and in the stock ledger (adjustment “Cost changed”).
          </p>
          <Field label="New cost">
            <MoneyInput value={cost} onChange={setCost} ariaLabel="New cost" />
          </Field>
          <Field label="Why">
            <input
              className={inputClass}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. supplier price protection / wrong cost on the goods receipt"
              maxLength={200}
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}

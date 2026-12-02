"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { CASH_IN_CATEGORIES, CASH_OUT_CATEGORIES, type CashMovementType } from "@/modules/sales/client";

/** "Cash in" / "Cash out" with a reason (expenses, bank deposit, float top-up …). */
export function CashMovementButtons({ currency }: { currency: string }) {
  const router = useRouter();
  const [type, setType] = useState<CashMovementType | null>(null);
  const [category, setCategory] = useState("");
  const [amountCents, setAmountCents] = useState(0);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const categories = type === "CASH_IN" ? CASH_IN_CATEGORIES : CASH_OUT_CATEGORIES;

  function start(next: CashMovementType) {
    setType(next);
    setCategory((next === "CASH_IN" ? CASH_IN_CATEGORIES : CASH_OUT_CATEGORIES)[0].value);
    setAmountCents(0);
    setReason("");
    setError(null);
  }

  async function save() {
    if (!type) return;
    if (amountCents <= 0) return setError("Enter the amount");
    if (!reason.trim()) return setError("Write what the cash is for");
    setBusy(true);
    setError(null);
    try {
      await apiRequest("/api/cash/movements", { body: { type, category, amountCents, reason: reason.trim() } });
      setType(null);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="secondary" onClick={() => start("CASH_IN")}>
        <Icon name="plus" className="h-4 w-4" /> Cash in
      </Button>
      <Button variant="secondary" onClick={() => start("CASH_OUT")}>
        <Icon name="cash" className="h-4 w-4" /> Cash out
      </Button>
      <Modal
        open={type !== null}
        title={type === "CASH_IN" ? "Put cash into the drawer" : "Take cash out of the drawer"}
        onClose={() => setType(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setType(null)}>
              Cancel
            </Button>
            <Button onClick={save} loading={busy}>
              Save {amountCents > 0 ? formatMoney(amountCents, currency) : ""}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          {type === "CASH_OUT" ? (
            <Alert tone="blue">
              Shop expenses (Lalamove, stationery, food …) go in <strong>Record expense</strong> — with a receipt photo, and the cash
              still comes out of this drawer.
            </Alert>
          ) : null}
          <Field label="What for">
            <select className={selectClass} value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Amount">
            <MoneyInput value={amountCents} onChange={setAmountCents} ariaLabel="Amount" />
          </Field>
          <Field label="Details" hint="Who, what, receipt no. — the owner sees this on the drawer report.">
            <input
              className={inputClass}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={type === "CASH_IN" ? "e.g. More $2 coins from HQ" : "e.g. $500 to the bank, slip #123"}
              maxLength={300}
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}

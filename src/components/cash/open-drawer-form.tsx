"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";

/** Count the cash in the drawer and open it (the POS works after this). */
export function OpenDrawerForm({
  currency,
  suggestedOpeningCents,
  lastClosedLabel,
}: {
  currency: string;
  /** What the last close left in the drawer */
  suggestedOpeningCents: number | null;
  lastClosedLabel: string | null;
}) {
  const router = useRouter();
  const [openingCents, setOpeningCents] = useState(suggestedOpeningCents ?? 0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const differs = suggestedOpeningCents !== null && openingCents !== suggestedOpeningCents;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (differs && !note.trim()) {
      setError("The amount is different from what was left in the drawer — write a note (e.g. who took the cash).");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiRequest("/api/cash/open", { body: { openingCents, note: note.trim() || null } });
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error ? <Alert>{error}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Cash in the drawer now (opening balance)"
          hint={
            suggestedOpeningCents !== null
              ? `Last close${lastClosedLabel ? ` (${lastClosedLabel})` : ""} left ${formatMoney(suggestedOpeningCents, currency)} in the drawer.`
              : "Count the notes and coins in the drawer."
          }
        >
          <MoneyInput value={openingCents} onChange={setOpeningCents} ariaLabel="Opening balance" />
        </Field>
        <Field label={differs ? "Note (required — why is it different?)" : "Note (optional)"}>
          <input
            className={inputClass}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={differs ? "e.g. Owner took $100 last night" : ""}
            maxLength={300}
          />
        </Field>
      </div>
      {differs && suggestedOpeningCents !== null ? (
        <Alert tone="amber">
          {openingCents > suggestedOpeningCents ? "More" : "Less"} than last close by{" "}
          {formatMoney(Math.abs(openingCents - suggestedOpeningCents), currency)}. This is recorded on the drawer report.
        </Alert>
      ) : null}
      <Button type="submit" loading={busy}>
        <Icon name="cash" className="h-4 w-4" /> Open drawer with {formatMoney(openingCents, currency)}
      </Button>
    </form>
  );
}

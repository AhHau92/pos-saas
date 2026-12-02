"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ReceiptPhotoPicker, type PickedPhoto } from "@/components/expenses/receipt-photo-picker";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Card } from "@/components/ui/primitives";
import { apiRequest, errorMessage, uploadFile } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";

type Option = { id: string; name: string };

export function ExpenseForm({
  outlets,
  defaultOutletId,
  categories,
  methods,
  openDrawerOutletIds,
  currency,
  today,
  startWithCash,
  returnTo,
}: {
  outlets: { id: string; code: string; name: string }[];
  defaultOutletId: string;
  categories: Option[];
  methods: (Option & { isCash: boolean })[];
  /** Outlets whose cash drawer is open (cash expenses come out of it) */
  openDrawerOutletIds: string[];
  currency: string;
  today: string;
  startWithCash: boolean;
  /** Where to go after saving (default: the expense) */
  returnTo: string | null;
}) {
  const router = useRouter();
  const cashMethod = methods.find((m) => m.isCash);
  const [outletId, setOutletId] = useState(outlets.some((o) => o.id === defaultOutletId) ? defaultOutletId : (outlets[0]?.id ?? ""));
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [description, setDescription] = useState("");
  const [payee, setPayee] = useState("");
  const [amountCents, setAmountCents] = useState(0);
  const [methodId, setMethodId] = useState((startWithCash ? cashMethod : undefined)?.id ?? cashMethod?.id ?? methods[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const method = methods.find((m) => m.id === methodId);
  const isCash = Boolean(method?.isCash);
  const drawerOpen = openDrawerOutletIds.includes(outletId);
  const outlet = outlets.find((o) => o.id === outletId);

  async function save() {
    setError(null);
    if (!description.trim()) return setError("Write what it was for");
    if (amountCents <= 0) return setError("Enter the amount");
    setBusy(true);
    let saved: { id: string; number: string };
    try {
      saved = await apiRequest<{ id: string; number: string }>("/api/expenses", {
        body: {
          outletId,
          categoryId,
          description: description.trim(),
          payee: payee.trim() || null,
          amountCents,
          paymentMethodId: methodId,
          date: isCash ? null : date,
        },
      });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      return;
    }
    // the expense is saved; photos go up one by one (a failed one can be added again on the expense page)
    let failed = 0;
    for (const p of photos) {
      try {
        await uploadFile(`/api/expenses/${saved.id}/receipts`, p.blob);
      } catch {
        failed += 1;
      }
    }
    router.push(failed > 0 ? `/expenses/${saved.id}?photos=failed` : (returnTo ?? `/expenses/${saved.id}?saved=1`));
    router.refresh();
  }

  return (
    <div className="max-w-2xl space-y-4">
      {error ? <Alert>{error}</Alert> : null}
      <Card>
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          {outlets.length > 1 ? (
            <Field label="Outlet">
              <select className={selectClass} value={outletId} onChange={(e) => setOutletId(e.target.value)}>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code} · {o.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label="Category">
            <select className={selectClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="What for" className="sm:col-span-2">
            <input
              className={inputClass}
              value={description}
              maxLength={300}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Lalamove to another outlet, 3 boxes of phones"
            />
          </Field>
          <Field label="Paid to" hint="Optional">
            <input className={inputClass} value={payee} maxLength={100} onChange={(e) => setPayee(e.target.value)} placeholder="e.g. Lalamove" />
          </Field>
          <Field label="Amount">
            <MoneyInput value={amountCents} onChange={setAmountCents} ariaLabel="Amount" />
          </Field>
          <Field label="Paid by">
            <select className={selectClass} value={methodId} onChange={(e) => setMethodId(e.target.value)}>
              {methods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.isCash ? `${m.name} (from the drawer)` : m.name}
                </option>
              ))}
            </select>
          </Field>
          {isCash ? (
            <div className="sm:col-span-2">
              {drawerOpen ? (
                <Alert tone="blue">
                  {formatMoney(amountCents, currency)} comes out of the {outlet?.code ?? ""} cash drawer now — it is on today&apos;s drawer report.
                </Alert>
              ) : (
                <Alert tone="amber">The {outlet?.code ?? ""} cash drawer is closed — open it first, or choose how else it was paid.</Alert>
              )}
            </div>
          ) : (
            <Field label="Date paid">
              <input type="date" className={inputClass} value={date} max={today} onChange={(e) => setDate(e.target.value)} />
            </Field>
          )}
        </div>
      </Card>
      <Card>
        <div className="px-5 py-4">
          <div className="mb-2 text-sm font-medium text-slate-900">Receipt photo</div>
          <ReceiptPhotoPicker photos={photos} onChange={setPhotos} onError={setError} />
          <p className="mt-2 text-xs text-slate-500">Optional — take a photo of the receipt or the Lalamove / PayNow screen.</p>
        </div>
      </Card>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button onClick={save} loading={busy} disabled={busy || (isCash && !drawerOpen)}>
          Save expense {amountCents > 0 ? formatMoney(amountCents, currency) : ""}
        </Button>
      </div>
    </div>
  );
}

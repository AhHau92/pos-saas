"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { checkboxClass, Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";

type Option = { id: string; name: string };

/** Start a stocktake: outlet, what to count (IMEI items / accessories), optional category / brand. */
export function NewStocktakeButton({
  outlets,
  defaultOutletId,
  categories,
  brands,
}: {
  outlets: { id: string; code: string; name: string }[];
  defaultOutletId: string;
  categories: Option[];
  brands: Option[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [outletId, setOutletId] = useState(defaultOutletId);
  const [countSerialized, setCountSerialized] = useState(true);
  const [countQuantity, setCountQuantity] = useState(true);
  const [categoryId, setCategoryId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const created = await apiRequest<{ id: string }>("/api/stocktakes", {
        body: { outletId, countSerialized, countQuantity, categoryId: categoryId || null, brandId: brandId || null, note: note || null },
      });
      router.push(`/inventory/stocktakes/${created.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Icon name="plus" className="h-4 w-4" /> New stocktake
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New stocktake"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={start} loading={busy} disabled={!countSerialized && !countQuantity}>
              Start counting
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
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
          <div>
            <div className="mb-1 text-sm font-medium text-slate-700">What to count</div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className={checkboxClass} checked={countSerialized} onChange={(e) => setCountSerialized(e.target.checked)} />
              Phones and other IMEI / serial items (scan each one)
            </label>
            <label className="mt-1 flex items-center gap-2 text-sm">
              <input type="checkbox" className={checkboxClass} checked={countQuantity} onChange={(e) => setCountQuantity(e.target.checked)} />
              Accessories (count the quantity, or scan each barcode)
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Category" hint="Only this category (optional)">
              <select className={selectClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">All</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Brand" hint="Only this brand (optional)">
              <select className={selectClass} value={brandId} onChange={(e) => setBrandId(e.target.value)}>
                <option value="">All</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Note" hint="Optional, e.g. month-end count">
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </Field>
          <p className="text-xs text-slate-500">
            Selling can go on while you count. Count the accessories when it is quiet: every count remembers the stock at that moment.
          </p>
        </div>
      </Modal>
    </>
  );
}

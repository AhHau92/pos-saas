"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ReceiptPhotoPicker, type PickedPhoto } from "@/components/expenses/receipt-photo-picker";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage, uploadFile } from "@/lib/client-api";

/** Add receipt photos to a saved expense. */
export function AddReceiptPhotos({ expenseId, room }: { expenseId: string; room: number }) {
  const router = useRouter();
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload() {
    setBusy(true);
    setError(null);
    try {
      for (const p of photos) await uploadFile(`/api/expenses/${expenseId}/receipts`, p.blob);
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      setPhotos([]);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {error ? <Alert>{error}</Alert> : null}
      <ReceiptPhotoPicker photos={photos} onChange={setPhotos} max={room} onError={setError} />
      {photos.length > 0 ? (
        <Button onClick={upload} loading={busy}>
          Save {photos.length} photo{photos.length === 1 ? "" : "s"}
        </Button>
      ) : null}
    </div>
  );
}

export function RemovePhotoButton({ expenseId, receiptId }: { expenseId: string; receiptId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="text-xs text-slate-500 hover:text-rose-600"
      onClick={async () => {
        if (!window.confirm("Remove this photo?")) return;
        setBusy(true);
        try {
          await apiRequest(`/api/expenses/${expenseId}/receipts/${receiptId}`, { method: "DELETE" });
          router.refresh();
        } catch (err) {
          window.alert(errorMessage(err));
          setBusy(false);
        }
      }}
    >
      Remove
    </button>
  );
}

/** Manager: fix the details, or void (a cash one only while its drawer is open — the cash goes back in). */
export function ExpenseManageButtons({
  expenseId,
  number,
  categories,
  categoryId,
  description,
  payee,
  voidBlockedReason,
}: {
  expenseId: string;
  number: string;
  categories: { id: string; name: string }[];
  categoryId: string;
  description: string;
  payee: string | null;
  /** Why it cannot be voided now (null = it can) */
  voidBlockedReason: string | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"edit" | "void" | null>(null);
  const [form, setForm] = useState({ categoryId, description, payee: payee ?? "" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (mode === "edit") {
        await apiRequest(`/api/expenses/${expenseId}`, {
          method: "PATCH",
          body: { categoryId: form.categoryId, description: form.description, payee: form.payee || null },
        });
      } else {
        await apiRequest(`/api/expenses/${expenseId}/void`, { body: { reason } });
      }
      setMode(null);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setMode("edit")}>
          Edit details
        </Button>
        <Button
          variant="danger"
          onClick={() => (voidBlockedReason ? window.alert(voidBlockedReason) : setMode("void"))}
          title={voidBlockedReason ?? undefined}
        >
          Void
        </Button>
      </div>
      <Modal
        open={mode !== null}
        onClose={() => setMode(null)}
        title={mode === "edit" ? `Edit ${number}` : `Void ${number}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button variant={mode === "void" ? "danger" : "primary"} onClick={submit} loading={busy}>
              {mode === "void" ? "Void expense" : "Save"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          {mode === "edit" ? (
            <>
              <p className="text-xs text-slate-500">To change the amount, how it was paid or the outlet: void it and record it again.</p>
              <Field label="Category">
                <select className={selectClass} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="What for">
                <input className={inputClass} value={form.description} maxLength={300} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </Field>
              <Field label="Paid to">
                <input className={inputClass} value={form.payee} maxLength={100} onChange={(e) => setForm({ ...form, payee: e.target.value })} />
              </Field>
            </>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                The expense stays on record (struck out) and is left out of the totals. A cash expense puts the money back into the
                drawer.
              </p>
              <Field label="Why">
                <input className={inputClass} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered twice" />
              </Field>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}

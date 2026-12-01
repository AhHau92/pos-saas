"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { Alert, Card, EmptyState, Table, Td, Th } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { CATALOG_LABELS, normalizeCatalogName, sameCatalogName, type CatalogEntry, type CatalogKind } from "@/modules/products/client";

type Dialog = { mode: "rename" | "merge" | "delete"; entry: CatalogEntry } | null;

/** Products → Brands / Categories: add, rename (shows on every product), merge duplicates, delete unused. */
export function CatalogManager({ kind, entries, canManage }: { kind: CatalogKind; entries: CatalogEntry[]; canManage: boolean }) {
  const router = useRouter();
  const labels = CATALOG_LABELS[kind];
  const one = labels.one.toLowerCase();
  const [newName, setNewName] = useState("");
  const [filter, setFilter] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [name, setName] = useState("");
  const [intoId, setIntoId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // similar names (Apple / apple / APPLE  ) are probably duplicates to merge
  const duplicates = new Set(
    entries.filter((e) => entries.some((o) => o.id !== e.id && sameCatalogName(o.name, e.name))).map((e) => e.id),
  );
  const shown = entries.filter((e) => !filter.trim() || e.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const productFilter = kind === "brand" ? "brand" : "category";

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const value = normalizeCatalogName(newName);
    if (!value) return setError(`Enter the ${one} name`);
    setBusy(true);
    try {
      await apiRequest(labels.api, { body: { name: value } });
      setNewName("");
      setMessage(`${labels.one} "${value}" added`);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function open(mode: "rename" | "merge" | "delete", entry: CatalogEntry) {
    setDialog({ mode, entry });
    setName(entry.name);
    setIntoId("");
    setError(null);
    setMessage(null);
  }

  async function save() {
    if (!dialog) return;
    setBusy(true);
    setError(null);
    try {
      const { entry } = dialog;
      if (dialog.mode === "rename") {
        await apiRequest(`${labels.api}/${entry.id}`, { method: "PUT", body: { name: normalizeCatalogName(name) } });
        setMessage(`Renamed to "${normalizeCatalogName(name)}" — ${entry.productCount} product(s) show the new name`);
      } else if (dialog.mode === "merge") {
        if (!intoId) throw new Error(`Choose the ${one} to keep`);
        const result = await apiRequest<{ moved: number; into: { name: string } }>(`${labels.api}/${entry.id}/merge`, { body: { intoId } });
        setMessage(`"${entry.name}" merged into "${result.into.name}" — ${result.moved} product(s) moved`);
      } else {
        await apiRequest(`${labels.api}/${entry.id}`, { method: "DELETE" });
        setMessage(`"${entry.name}" deleted`);
      }
      setDialog(null);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {message ? <Alert tone="green">{message}</Alert> : null}
      {error && !dialog ? <Alert>{error}</Alert> : null}
      {duplicates.size > 0 ? (
        <Alert tone="amber">
          Some names look the same (only capitals / spaces differ). Use <strong>Merge</strong> to put their products under one {one}.
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        {canManage ? (
          <form onSubmit={add} className="flex gap-2">
            <input
              className={`${inputClass} w-64`}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={kind === "brand" ? "New brand, e.g. Apple" : "New category, e.g. Smartphones"}
              maxLength={60}
            />
            <Button type="submit" loading={busy && !dialog}>
              <Icon name="plus" className="h-4 w-4" /> Add {one}
            </Button>
          </form>
        ) : null}
        <input className={`${inputClass} ml-auto w-56`} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find…" aria-label="Find" />
      </div>

      <Card>
        {entries.length === 0 ? (
          <EmptyState title={`No ${labels.many.toLowerCase()} yet`}>Add them here, then choose them on each product.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{labels.one}</Th>
                <Th className="text-right">Products</Th>
                {canManage ? <Th /> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((e) => (
                <tr key={e.id} className={duplicates.has(e.id) ? "bg-amber-50" : undefined}>
                  <Td className="font-medium text-slate-900">{e.name}</Td>
                  <Td className="text-right tabular-nums">
                    {e.productCount > 0 ? (
                      <Link href={`/products?${productFilter}=${e.id}&inactive=1`} className="text-indigo-600 hover:underline">
                        {e.productCount}
                      </Link>
                    ) : (
                      <span className="text-slate-400">0</span>
                    )}
                  </Td>
                  {canManage ? (
                    <Td className="whitespace-nowrap text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => open("rename", e)}>
                          Rename
                        </Button>
                        {entries.length > 1 ? (
                          <Button size="sm" variant="secondary" onClick={() => open("merge", e)}>
                            Merge…
                          </Button>
                        ) : null}
                        {e.productCount === 0 ? (
                          <Button size="sm" variant="danger" onClick={() => open("delete", e)}>
                            Delete
                          </Button>
                        ) : null}
                      </div>
                    </Td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Modal
        open={dialog !== null}
        title={
          dialog?.mode === "rename" ? `Rename ${one}` : dialog?.mode === "merge" ? `Merge "${dialog.entry.name}" into…` : `Delete "${dialog?.entry.name ?? ""}"`
        }
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Close
            </Button>
            <Button variant={dialog?.mode === "delete" ? "danger" : "primary"} loading={busy} onClick={save}>
              {dialog?.mode === "rename" ? "Rename" : dialog?.mode === "merge" ? "Merge" : "Delete"}
            </Button>
          </>
        }
      >
        {dialog ? (
          <div className="space-y-3">
            {error ? <Alert>{error}</Alert> : null}
            {dialog.mode === "rename" ? (
              <>
                <Field label="New name" hint={`${dialog.entry.productCount} product(s) will show the new name. Old receipts are not changed.`}>
                  <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
                </Field>
              </>
            ) : dialog.mode === "merge" ? (
              <>
                <p className="text-sm text-slate-600">
                  The {dialog.entry.productCount} product(s) of <strong>{dialog.entry.name}</strong> move to the {one} you choose, then{" "}
                  <strong>{dialog.entry.name}</strong> is deleted.
                </p>
                <Field label={`Keep this ${one}`}>
                  <select className={selectClass} value={intoId} onChange={(e) => setIntoId(e.target.value)}>
                    <option value="">Choose…</option>
                    {entries
                      .filter((o) => o.id !== dialog.entry.id)
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name} ({o.productCount})
                        </option>
                      ))}
                  </select>
                </Field>
              </>
            ) : (
              <p className="text-sm text-slate-600">No product uses this {one}. It is removed from the list.</p>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

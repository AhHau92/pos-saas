"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/form";
import { Alert, Badge, Card, Table, Td, Th } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import type { ExpenseCategoryDTO } from "@/modules/expenses/client";

export function ExpenseCategoryManager({ categories }: { categories: ExpenseCategoryDTO[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-4">
      {error ? <Alert>{error}</Alert> : null}
      <Card>
        <div className="flex gap-2 px-5 py-4">
          <input className={inputClass} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="New category, e.g. Printing" />
          <Button
            onClick={async () => {
              if (await run(() => apiRequest("/api/expense-categories", { body: { name } }))) setName("");
            }}
            loading={busy}
            disabled={!name.trim()}
          >
            Add
          </Button>
        </div>
      </Card>
      <Card>
        <Table>
          <thead>
            <tr>
              <Th>Category</Th>
              <Th className="text-right">Used</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {categories.map((c) => (
              <tr key={c.id}>
                <Td>
                  {editing?.id === c.id ? (
                    <div className="flex gap-2">
                      <input
                        className={inputClass}
                        value={editing.name}
                        maxLength={60}
                        onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                        aria-label="Category name"
                      />
                      <Button
                        size="sm"
                        onClick={async () => {
                          if (await run(() => apiRequest(`/api/expense-categories/${c.id}`, { method: "PATCH", body: { name: editing.name } }))) {
                            setEditing(null);
                          }
                        }}
                        loading={busy}
                      >
                        Save
                      </Button>
                    </div>
                  ) : (
                    <span className={c.isActive ? "" : "text-slate-400"}>
                      {c.name} {!c.isActive ? <Badge>Hidden</Badge> : null}
                    </span>
                  )}
                </Td>
                <Td className="text-right tabular-nums">{c.usedCount}</Td>
                <Td className="text-right">
                  <div className="flex justify-end gap-3 text-xs">
                    <button type="button" className="text-indigo-600 hover:underline" onClick={() => setEditing({ id: c.id, name: c.name })}>
                      Rename
                    </button>
                    <button
                      type="button"
                      className="text-indigo-600 hover:underline"
                      onClick={() => run(() => apiRequest(`/api/expense-categories/${c.id}`, { method: "PATCH", body: { isActive: !c.isActive } }))}
                    >
                      {c.isActive ? "Hide" : "Show"}
                    </button>
                    {c.usedCount === 0 ? (
                      <button
                        type="button"
                        className="text-rose-600 hover:underline"
                        onClick={() => {
                          if (window.confirm(`Delete "${c.name}"?`)) void run(() => apiRequest(`/api/expense-categories/${c.id}`, { method: "DELETE" }));
                        }}
                      >
                        Delete
                      </button>
                    ) : null}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <p className="text-xs text-slate-500">Hidden categories are not offered for new expenses; old expenses keep them.</p>
    </div>
  );
}

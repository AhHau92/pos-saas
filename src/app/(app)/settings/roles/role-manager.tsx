"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { checkboxClass, Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { Alert, Badge, Card } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { ASSIGNABLE_PERMISSIONS, PERMISSION_DEFS, PERMISSION_GROUPS, type Permission } from "@/lib/auth/permissions";

type Role = { id: string; name: string; description: string | null; isOwner: boolean; permissions: Permission[]; userCount: number };
type Draft = { id: string | null; name: string; description: string; permissions: Permission[] };

const isAssignable = (p: Permission) => ASSIGNABLE_PERMISSIONS.includes(p);

export function RoleManager({ roles }: { roles: Role[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  function toggle(p: Permission, on: boolean) {
    if (!draft) return;
    set({ permissions: on ? [...draft.permissions, p] : draft.permissions.filter((x) => x !== p) });
  }
  function toggleGroup(perms: Permission[], on: boolean) {
    if (!draft) return;
    const assignable = perms.filter(isAssignable);
    const rest = draft.permissions.filter((p) => !assignable.includes(p));
    set({ permissions: on ? [...rest, ...assignable] : rest });
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    const body = { name: draft.name, description: draft.description || null, permissions: draft.permissions };
    try {
      if (draft.id) await apiRequest(`/api/roles/${draft.id}`, { method: "PUT", body });
      else await apiRequest("/api/roles", { body });
      setDraft(null);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(role: Role) {
    if (!window.confirm(`Delete the role "${role.name}"?`)) return;
    setError(null);
    try {
      await apiRequest(`/api/roles/${role.id}`, { method: "DELETE" });
      router.refresh();
    } catch (err) {
      window.alert(errorMessage(err));
    }
  }

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button
          onClick={() => {
            setError(null);
            setDraft({ id: null, name: "", description: "", permissions: [] });
          }}
        >
          <Icon name="plus" className="h-4 w-4" /> New role
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {roles.map((r) => (
          <Card key={r.id}>
            <div className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{r.name}</span>
                    {r.isOwner ? <Badge tone="purple">Everything</Badge> : <Badge tone="indigo">{r.permissions.length} permissions</Badge>}
                  </div>
                  {r.description ? <p className="mt-1 text-sm text-slate-600">{r.description}</p> : null}
                  <p className="mt-1 text-xs text-slate-500">
                    {r.userCount} active user{r.userCount === 1 ? "" : "s"}
                  </p>
                </div>
                {r.isOwner ? (
                  <span className="text-xs text-slate-400">Cannot be changed</span>
                ) : (
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setError(null);
                        setDraft({ id: r.id, name: r.name, description: r.description ?? "", permissions: r.permissions });
                      }}
                    >
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => remove(r)}>
                      Delete
                    </Button>
                  </div>
                )}
              </div>
              {!r.isOwner ? (
                <ul className="mt-3 space-y-1 text-xs text-slate-600">
                  {PERMISSION_GROUPS.map((g) => {
                    const has = g.permissions.filter((p) => r.permissions.includes(p));
                    if (has.length === 0) return null;
                    return (
                      <li key={g.name}>
                        <span className="font-medium text-slate-700">{g.name}:</span> {has.map((p) => PERMISSION_DEFS[p].label).join(" · ")}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </Card>
        ))}
      </div>

      <Modal
        open={draft !== null}
        title={draft?.id ? "Edit role" : "New role"}
        onClose={() => setDraft(null)}
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button onClick={save} loading={busy}>
              Save
            </Button>
          </>
        }
      >
        {draft ? (
          <div className="space-y-4">
            {error ? <Alert>{error}</Alert> : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Role name" hint="e.g. Senior cashier, Technician, Area manager">
                <input className={inputClass} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="Description (optional)">
                <input className={inputClass} value={draft.description} onChange={(e) => set({ description: e.target.value })} />
              </Field>
            </div>
            {!draft.id ? (
              <div className="max-w-xs">
                <Field label="Start from">
                  <select
                    className={selectClass}
                    defaultValue=""
                    onChange={(e) => {
                      const from = roles.find((r) => r.id === e.target.value);
                      set({ permissions: from ? (from.isOwner ? [...ASSIGNABLE_PERMISSIONS] : from.permissions) : [] });
                    }}
                  >
                    <option value="">Nothing ticked</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        Same as {r.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            ) : null}
            <p className="text-xs text-slate-500">
              Changes apply to everyone with this role on their next page. Where they may do it comes from the outlets ticked for each user.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              {PERMISSION_GROUPS.map((g) => {
                const assignable = g.permissions.filter(isAssignable);
                const allOn = assignable.length > 0 && assignable.every((p) => draft.permissions.includes(p));
                return (
                  <div key={g.name} className="rounded-lg border border-slate-200 p-3">
                    <label className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-800">
                      {assignable.length > 0 ? (
                        <input type="checkbox" className={checkboxClass} checked={allOn} onChange={(e) => toggleGroup(g.permissions, e.target.checked)} />
                      ) : null}
                      {g.name}
                    </label>
                    <div className="space-y-1">
                      {g.permissions.map((p) =>
                        isAssignable(p) ? (
                          <label key={p} className="flex items-start gap-2 text-sm text-slate-700">
                            <input
                              type="checkbox"
                              className={`${checkboxClass} mt-0.5`}
                              checked={draft.permissions.includes(p)}
                              onChange={(e) => toggle(p, e.target.checked)}
                            />
                            {PERMISSION_DEFS[p].label}
                          </label>
                        ) : (
                          <div key={p} className="flex items-start gap-2 text-sm text-slate-400">
                            <input type="checkbox" className={`${checkboxClass} mt-0.5`} disabled checked={false} readOnly />
                            {PERMISSION_DEFS[p].label} <span className="text-xs">(owner only)</span>
                          </div>
                        ),
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}

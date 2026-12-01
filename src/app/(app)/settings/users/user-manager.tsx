"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { checkboxClass, Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { Alert, Badge, Card, Table, Td, Th } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatDateTime } from "@/lib/time";

type User = {
  id: string;
  username: string | null;
  email: string | null;
  name: string;
  roleId: string | null;
  roleName: string | null;
  isOwner: boolean;
  allOutlets: boolean;
  outletIds: string[];
  defaultOutletId: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
};

type RoleOption = { id: string; name: string; description: string | null; isOwner: boolean };
type OutletOption = { id: string; code: string; name: string };

type Draft = {
  id: string | null;
  name: string;
  username: string;
  email: string;
  roleId: string;
  allOutlets: boolean;
  outletIds: string[];
  defaultOutletId: string;
  isActive: boolean;
  password: string;
};

export function UserManager({
  users,
  roles,
  outlets,
  currentUserId,
}: {
  users: User[];
  roles: RoleOption[];
  outlets: OutletOption[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const roleOf = (id: string) => roles.find((r) => r.id === id);
  const outletCode = (id: string | null) => outlets.find((o) => o.id === id)?.code ?? "—";
  const draftRole = draft ? roleOf(draft.roleId) : undefined;
  const everywhere = Boolean(draft && (draft.allOutlets || draftRole?.isOwner));
  /** Where the user can start: their outlets (every outlet when "all") */
  const startOptions = draft ? (everywhere ? outlets : outlets.filter((o) => draft.outletIds.includes(o.id))) : [];

  function toggleOutlet(id: string, on: boolean) {
    if (!draft) return;
    const outletIds = on ? [...draft.outletIds, id] : draft.outletIds.filter((x) => x !== id);
    const defaultOutletId = outletIds.includes(draft.defaultOutletId) ? draft.defaultOutletId : (outletIds[0] ?? "");
    set({ outletIds, defaultOutletId });
  }

  function startNew() {
    setError(null);
    const cashier = roles.find((r) => !r.isOwner && /cashier/i.test(r.name)) ?? roles.find((r) => !r.isOwner) ?? roles[0];
    setDraft({
      id: null,
      name: "",
      username: "",
      email: "",
      roleId: cashier?.id ?? "",
      allOutlets: false,
      outletIds: outlets[0] ? [outlets[0].id] : [],
      defaultOutletId: outlets[0]?.id ?? "",
      isActive: true,
      password: "",
    });
  }

  function startEdit(u: User) {
    setError(null);
    setDraft({
      id: u.id,
      name: u.name,
      username: u.username ?? "",
      email: u.email ?? "",
      roleId: u.roleId ?? "",
      allOutlets: u.allOutlets,
      outletIds: u.outletIds,
      defaultOutletId: u.defaultOutletId ?? "",
      isActive: u.isActive,
      password: "",
    });
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    const common = {
      name: draft.name,
      username: draft.username.trim().toLowerCase(),
      email: draft.email.trim() || null,
      roleId: draft.roleId,
      allOutlets: everywhere,
      outletIds: everywhere ? [] : draft.outletIds,
      defaultOutletId: draft.defaultOutletId || null,
    };
    try {
      if (draft.id) {
        await apiRequest(`/api/users/${draft.id}`, {
          method: "PUT",
          body: { ...common, isActive: draft.isActive, password: draft.password || undefined },
        });
      } else {
        await apiRequest("/api/users", { body: { ...common, password: draft.password } });
      }
      setDraft(null);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const editingSelf = draft?.id === currentUserId;

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={startNew}>
          <Icon name="plus" className="h-4 w-4" /> New user
        </Button>
      </div>
      <Card>
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Login ID</Th>
              <Th>Role</Th>
              <Th>Works at</Th>
              <Th>Starts at</Th>
              <Th>Status</Th>
              <Th>Last login</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id}>
                <Td className="font-medium text-slate-900">
                  {u.name}
                  {u.id === currentUserId ? <span className="ml-1 text-xs text-slate-400">(you)</span> : null}
                  {u.email ? <div className="text-xs font-normal text-slate-500">{u.email}</div> : null}
                </Td>
                <Td className="font-mono text-xs">{u.username ?? "—"}</Td>
                <Td>{u.roleName ? <Badge tone={u.isOwner ? "purple" : "indigo"}>{u.roleName}</Badge> : <Badge tone="red">No role</Badge>}</Td>
                <Td>
                  {u.allOutlets ? (
                    <span className="text-slate-700">All outlets</span>
                  ) : u.outletIds.length > 0 ? (
                    <span className="font-mono text-xs">{u.outletIds.map((id) => outletCode(id)).join(", ")}</span>
                  ) : (
                    <Badge tone="red">None</Badge>
                  )}
                </Td>
                <Td className="font-mono text-xs">{outletCode(u.defaultOutletId)}</Td>
                <Td>{u.isActive ? <Badge tone="green">Active</Badge> : <Badge>Disabled</Badge>}</Td>
                <Td className="text-xs text-slate-500">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "Never"}</Td>
                <Td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => startEdit(u)}>
                    Edit
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <Modal
        open={draft !== null}
        title={draft?.id ? "Edit user" : "New user"}
        onClose={() => setDraft(null)}
        size="lg"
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
              <Field label="Name">
                <input className={inputClass} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="Login ID" hint="What they type to sign in, e.g. mandy or mandy.hq">
                <input
                  className={`${inputClass} font-mono`}
                  value={draft.username}
                  onChange={(e) => set({ username: e.target.value.toLowerCase().replace(/\s/g, "") })}
                  autoCapitalize="none"
                  autoCorrect="off"
                />
              </Field>
              <Field label="Email (optional)" hint="They can also sign in with it">
                <input className={inputClass} type="email" value={draft.email} onChange={(e) => set({ email: e.target.value })} />
              </Field>
              <Field label="Role" hint={editingSelf ? "You cannot change your own role" : (draftRole?.description ?? "What they may do — Settings → Roles")}>
                <select className={selectClass} value={draft.roleId} disabled={editingSelf} onChange={(e) => set({ roleId: e.target.value })}>
                  <option value="">Choose…</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="rounded-lg border border-slate-200 p-3">
              <div className="mb-1 text-sm font-medium text-slate-800">Works at</div>
              <p className="mb-2 text-xs text-slate-500">
                They sell, receive stock, adjust stock and see sales and reports only at these outlets. Stock levels of every outlet stay visible.
              </p>
              {draftRole?.isOwner ? (
                <p className="text-sm text-slate-700">Owners work at every outlet.</p>
              ) : (
                <>
                  <label className="mb-2 flex items-center gap-2 text-sm">
                    <input type="checkbox" className={checkboxClass} checked={draft.allOutlets} onChange={(e) => set({ allOutlets: e.target.checked })} />
                    All outlets (also outlets added later) — e.g. an area manager
                  </label>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {outlets.map((o) => (
                      <label key={o.id} className={`flex items-center gap-2 text-sm ${draft.allOutlets ? "text-slate-400" : ""}`}>
                        <input
                          type="checkbox"
                          className={checkboxClass}
                          disabled={draft.allOutlets}
                          checked={draft.allOutlets || draft.outletIds.includes(o.id)}
                          onChange={(e) => toggleOutlet(o.id, e.target.checked)}
                        />
                        {o.code} · {o.name}
                      </label>
                    ))}
                  </div>
                </>
              )}
              {startOptions.length > 1 ? (
                <div className="mt-3 max-w-xs">
                  <Field label="Starts at" hint="The outlet they are in after signing in">
                    <select className={selectClass} value={draft.defaultOutletId} onChange={(e) => set({ defaultOutletId: e.target.value })}>
                      {startOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.code} · {o.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={draft.id ? "New password (leave blank to keep)" : "Password"} hint="At least 8 characters">
                <input className={inputClass} type="password" value={draft.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" />
              </Field>
              {draft.id ? (
                <label className="flex items-center gap-2 self-center text-sm">
                  <input
                    type="checkbox"
                    className={checkboxClass}
                    checked={draft.isActive}
                    disabled={editingSelf}
                    onChange={(e) => set({ isActive: e.target.checked })}
                  />
                  Active (can sign in) — untick when someone leaves; their sales keep their name
                </label>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}

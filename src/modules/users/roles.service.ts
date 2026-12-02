/**
 * Roles (Settings → Roles): what a group of staff may do. Owned by the users module.
 * "Owner" can do everything and cannot be changed; Manager / Cashier start with the old fixed permissions and the
 * owner can tick / untick them or add roles (e.g. "Technician", "Area manager").
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { ASSIGNABLE_PERMISSIONS, DEFAULT_ROLES, isPermission, NEW_PERMISSIONS, PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import { ConflictError, NotFoundError, ValidationError, isPrismaError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { emptyToNull, optionalText, parseInput, requiredText } from "@/lib/validation";

export type RoleDTO = {
  id: string;
  name: string;
  description: string | null;
  isOwner: boolean;
  permissions: Permission[];
  /** Active users with this role */
  userCount: number;
};

const roleSchema = z.object({
  name: requiredText(40),
  description: optionalText(200),
  permissions: z.array(z.string().max(60)).max(200),
});

const cleanName = (name: string) => name.trim().replace(/\s+/g, " ");

function cleanPermissions(keys: string[]): Permission[] {
  const unknown = keys.find((k) => !isPermission(k));
  if (unknown) throw new ValidationError(`Unknown permission ${unknown}`);
  const notAllowed = keys.find((k) => !ASSIGNABLE_PERMISSIONS.includes(k as Permission));
  if (notAllowed) throw new ValidationError(`"${notAllowed}" stays with the Owner role only`);
  return ASSIGNABLE_PERMISSIONS.filter((p) => keys.includes(p));
}

export async function listRoles(db: TenantTx): Promise<RoleDTO[]> {
  const rows = await db.role.findMany({
    orderBy: [{ isOwner: "desc" }, { name: "asc" }],
    include: { _count: { select: { users: { where: { isActive: true } } } } },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    isOwner: r.isOwner,
    permissions: r.permissions.filter(isPermission),
    userCount: r._count.users,
  }));
}

async function assertNameFree(tx: TenantTx, name: string, exceptId: string | null): Promise<void> {
  const clash = await tx.role.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  if (clash) throw new ConflictError(`There is already a role called "${clash.name}"`);
}

export async function createRole(ctx: ServiceContext, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "users.manage");
  const data = parseInput(roleSchema, input);
  const name = cleanName(data.name);
  const permissions = cleanPermissions(data.permissions);
  return ctx.db.$transaction(async (tx) => {
    await assertNameFree(tx, name, null);
    try {
      const role = await tx.role.create({
        data: { name, description: emptyToNull(data.description), permissions, knownPermissions: [...PERMISSIONS] },
      });
      return { id: role.id };
    } catch (error) {
      if (isPrismaError(error, "P2002")) throw new ConflictError(`There is already a role called "${name}"`);
      throw error;
    }
  });
}

/** Rename / change what a role may do. Takes effect for its users on their next page. The Owner role cannot change. */
export async function updateRole(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "users.manage");
  const data = parseInput(roleSchema, input);
  const name = cleanName(data.name);
  const permissions = cleanPermissions(data.permissions);
  return ctx.db.$transaction(async (tx) => {
    const role = await tx.role.findUnique({ where: { id } });
    if (!role) throw new NotFoundError("Role not found");
    if (role.isOwner) throw new ValidationError("The Owner role always has every permission and cannot be changed");
    await assertNameFree(tx, name, id);
    // the owner has now decided on every permission there is
    await tx.role.update({
      where: { id },
      data: { name, description: emptyToNull(data.description), permissions, knownPermissions: [...PERMISSIONS] },
    });
    return { id };
  });
}

/** Only a role nobody has (active or not) can be deleted — move its users to another role first. */
export async function deleteRole(ctx: ServiceContext, id: string): Promise<{ ok: true }> {
  assertCan(ctx, "users.manage");
  return ctx.db.$transaction(async (tx) => {
    const role = await tx.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
    if (!role) throw new NotFoundError("Role not found");
    if (role.isOwner) throw new ValidationError("The Owner role cannot be deleted");
    if (role._count.users > 0) {
      throw new ConflictError(`${role._count.users} user(s) have the role "${role.name}" — give them another role first`);
    }
    await tx.role.delete({ where: { id } });
    return { ok: true as const };
  });
}

/**
 * Makes sure the shop has its roles: the three starting roles when there are none yet, and always an Owner role.
 * Returns the role id for each of the old fixed roles (used when moving users to roles).
 */
export async function ensureDefaultRoles(tx: TenantTx): Promise<Record<"OWNER" | "MANAGER" | "CASHIER", string | null>> {
  if ((await tx.role.count()) === 0) {
    for (const r of DEFAULT_ROLES) {
      await tx.role.create({
        data: { name: r.name, description: r.description, isOwner: r.isOwner, permissions: r.permissions, knownPermissions: [...PERMISSIONS] },
      });
    }
  }
  let owner = await tx.role.findFirst({ where: { isOwner: true }, orderBy: { createdAt: "asc" } });
  if (!owner) {
    const taken = await tx.role.findFirst({ where: { name: { equals: "Owner", mode: "insensitive" } } });
    owner = await tx.role.create({ data: { name: taken ? "Shop owner" : "Owner", description: DEFAULT_ROLES[0].description, isOwner: true, permissions: [] } });
  }
  const byName = async (name: string) => (await tx.role.findFirst({ where: { name: { equals: name, mode: "insensitive" }, isOwner: false } }))?.id ?? null;
  return { OWNER: owner.id, MANAGER: await byName("Manager"), CASHIER: await byName("Cashier") };
}

/**
 * A permission added after the shop started (PERMISSION_DEFS `like`): each existing role gets it once, if it has
 * the similar permission (e.g. "expenses.record" for roles that operate the drawer). Afterwards the key is
 * "known" to the role, so what the owner sets in Settings → Roles is never changed again. Run by tenants:sync.
 */
export async function grantNewPermissions(tx: TenantTx): Promise<number> {
  const roles = await tx.role.findMany({ where: { isOwner: false } });
  let changed = 0;
  for (const role of roles) {
    const fresh = NEW_PERMISSIONS.filter((n) => !role.knownPermissions.includes(n.permission));
    if (fresh.length === 0) continue;
    const granted = fresh.filter((n) => role.permissions.includes(n.like) && !role.permissions.includes(n.permission)).map((n) => n.permission);
    await tx.role.update({
      where: { id: role.id },
      data: {
        permissions: [...role.permissions, ...granted],
        knownPermissions: [...new Set([...role.knownPermissions, ...fresh.map((n) => n.permission)])],
      },
    });
    if (granted.length > 0) changed += 1;
  }
  return changed;
}

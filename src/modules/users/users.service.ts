import { z } from "zod";
import type { TenantDb, TenantTx } from "@/lib/db/tenant";
import { hashPassword, PASSWORD_MIN_LENGTH } from "@/lib/auth/password";
import { accessOf, DEFAULT_ROLES, type Access } from "@/lib/auth/permissions";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError, isPrismaError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { idSchema, optionalEmail, parseInput, requiredText } from "@/lib/validation";
import { ensureDefaultRoles } from "./roles.service";

export type UserDTO = {
  id: string;
  username: string | null;
  email: string | null;
  name: string;
  roleId: string | null;
  roleName: string | null;
  isOwner: boolean;
  /** Works at every outlet (also outlets added later) */
  allOutlets: boolean;
  /** The outlets ticked for this user (empty when allOutlets) */
  outletIds: string[];
  defaultOutletId: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
};

/** Login ID: 3–30 characters, lowercase letters, digits, dot, dash, underscore. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,29}$/;
const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(USERNAME_PATTERN, "Login ID: 3–30 letters or digits (dot, dash and underscore allowed), e.g. mandy or mandy.hq");
const passwordSchema = z.string().min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters`).max(200);

const createSchema = z.object({
  name: requiredText(80),
  username: usernameSchema,
  email: optionalEmail(),
  password: passwordSchema,
  roleId: idSchema,
  allOutlets: z.boolean().optional(),
  outletIds: z.array(idSchema).max(200).optional(),
  defaultOutletId: idSchema.optional().nullable(),
});

const updateSchema = z.object({
  name: requiredText(80).optional(),
  username: usernameSchema.optional(),
  email: optionalEmail(),
  roleId: idSchema.optional(),
  allOutlets: z.boolean().optional(),
  outletIds: z.array(idSchema).max(200).optional(),
  defaultOutletId: idSchema.optional().nullable(),
  isActive: z.boolean().optional(),
  password: passwordSchema.optional(),
});

const userInclude = { role: true, outlets: true } as const;

export async function listUsers(db: TenantTx): Promise<UserDTO[]> {
  const rows = await db.user.findMany({
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    include: { role: true, outlets: true },
  });
  return rows.map((u) => ({
    id: u.id,
    username: u.username,
    email: u.email,
    name: u.name,
    roleId: u.roleId,
    roleName: u.role?.name ?? null,
    isOwner: Boolean(u.role?.isOwner),
    allOutlets: u.allOutlets || Boolean(u.role?.isOwner),
    outletIds: u.outlets.map((o) => o.outletId),
    defaultOutletId: u.defaultOutletId,
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
  }));
}

async function assertUserLimit(ctx: ServiceContext): Promise<void> {
  if (!ctx.limits) return;
  const active = await ctx.db.user.count({ where: { isActive: true } });
  if (active >= ctx.limits.maxUsers) {
    throw new ForbiddenError(`Your plan allows ${ctx.limits.maxUsers} active user(s). Please upgrade your plan.`);
  }
}

/** Checks role + outlets and works out where the user starts. Owners always work at every outlet. */
async function resolvePlacement(
  tx: TenantTx,
  input: { roleId: string; allOutlets: boolean; outletIds: string[]; defaultOutletId: string | null },
): Promise<{ role: { id: string; isOwner: boolean }; allOutlets: boolean; outletIds: string[]; defaultOutletId: string }> {
  const role = await tx.role.findUnique({ where: { id: input.roleId } });
  if (!role) throw new ValidationError("Choose a role");
  const allOutlets = role.isOwner || input.allOutlets;
  const outletIds = allOutlets ? [] : [...new Set(input.outletIds)];
  if (!allOutlets && outletIds.length === 0) throw new ValidationError("Tick the outlet(s) this person works at");
  const active = await tx.outlet.findMany({ where: { isActive: true }, orderBy: { code: "asc" }, select: { id: true } });
  const activeIds = active.map((o) => o.id);
  if (outletIds.some((id) => !activeIds.includes(id))) throw new ValidationError("An outlet was not found or is inactive");
  const usable = allOutlets ? activeIds : outletIds;
  const defaultOutletId = input.defaultOutletId && usable.includes(input.defaultOutletId) ? input.defaultOutletId : usable[0];
  if (!defaultOutletId) throw new ValidationError("There is no active outlet");
  return { role: { id: role.id, isOwner: role.isOwner }, allOutlets, outletIds, defaultOutletId };
}

function conflictMessage(error: unknown, data: { username?: string; email?: string | null }): string | null {
  if (!isPrismaError(error, "P2002")) return null;
  const target = JSON.stringify((error as { meta?: unknown }).meta ?? "");
  if (target.includes("email") && data.email) return `${data.email} is already used by another user`;
  return data.username ? `The login ID "${data.username}" is already taken` : "Login ID or email is already used by another user";
}

export async function createUser(ctx: ServiceContext, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "users.manage");
  const data = parseInput(createSchema, input);
  const email = data.email ? data.email.trim().toLowerCase() : null;
  await assertUserLimit(ctx);
  try {
    return await ctx.db.$transaction(async (tx) => {
      if (await tx.user.findUnique({ where: { username: data.username } })) throw new ConflictError(`The login ID "${data.username}" is already taken`);
      if (email && (await tx.user.findUnique({ where: { email } }))) throw new ConflictError(`${email} is already used by another user`);
      const placement = await resolvePlacement(tx, {
        roleId: data.roleId,
        allOutlets: Boolean(data.allOutlets),
        outletIds: data.outletIds ?? [],
        defaultOutletId: data.defaultOutletId ?? null,
      });
      const user = await tx.user.create({
        data: {
          name: data.name,
          username: data.username,
          email,
          passwordHash: await hashPassword(data.password),
          roleId: placement.role.id,
          legacyRole: placement.role.isOwner ? "OWNER" : "CASHIER",
          allOutlets: placement.allOutlets,
          defaultOutletId: placement.defaultOutletId,
          outlets: { create: placement.outletIds.map((outletId) => ({ outletId })) },
        },
      });
      return { id: user.id };
    });
  } catch (error) {
    const message = conflictMessage(error, { username: data.username, email });
    if (message) throw new ConflictError(message);
    throw error;
  }
}

/** Promote, move to other outlets, rename, reset the password, deactivate (never deleted: documents keep the name). */
export async function updateUser(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "users.manage");
  const data = parseInput(updateSchema, input);
  const email = data.email === undefined ? undefined : data.email ? data.email.trim().toLowerCase() : null;
  try {
    return await ctx.db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, include: userInclude });
      if (!user) throw new NotFoundError("User not found");
      const nextRoleId = data.roleId ?? user.roleId;
      if (!nextRoleId) throw new ValidationError("Choose a role");

      if (id === ctx.userId) {
        if (data.isActive === false) throw new ValidationError("You cannot deactivate your own account");
        if (data.roleId && data.roleId !== user.roleId) throw new ValidationError("You cannot change your own role");
      }
      const placement = await resolvePlacement(tx, {
        roleId: nextRoleId,
        allOutlets: data.allOutlets ?? user.allOutlets,
        outletIds: data.outletIds ?? user.outlets.map((o) => o.outletId),
        defaultOutletId: data.defaultOutletId === undefined ? user.defaultOutletId : data.defaultOutletId,
      });
      const nextActive = data.isActive ?? user.isActive;
      // the shop always keeps an active owner
      if (user.role?.isOwner && user.isActive && (!placement.role.isOwner || !nextActive)) {
        const otherOwners = await tx.user.count({ where: { isActive: true, role: { isOwner: true }, id: { not: id } } });
        if (otherOwners === 0) throw new ValidationError("There must be at least one active owner");
      }
      if (!user.isActive && nextActive) await assertUserLimit(ctx);
      if (data.username && data.username !== user.username && (await tx.user.findUnique({ where: { username: data.username } }))) {
        throw new ConflictError(`The login ID "${data.username}" is already taken`);
      }
      if (email && email !== user.email && (await tx.user.findUnique({ where: { email } }))) {
        throw new ConflictError(`${email} is already used by another user`);
      }

      await tx.user.update({
        where: { id },
        data: {
          name: data.name,
          username: data.username,
          email,
          roleId: placement.role.id,
          allOutlets: placement.allOutlets,
          defaultOutletId: placement.defaultOutletId,
          isActive: data.isActive,
          passwordHash: data.password ? await hashPassword(data.password) : undefined,
        },
      });
      await tx.userOutlet.deleteMany({ where: { userId: id, outletId: { notIn: placement.outletIds } } });
      const have = new Set(user.outlets.map((o) => o.outletId));
      const add = placement.outletIds.filter((outletId) => !have.has(outletId));
      if (add.length > 0) await tx.userOutlet.createMany({ data: add.map((outletId) => ({ userId: id, outletId })), skipDuplicates: true });
      return { id };
    });
  } catch (error) {
    const message = conflictMessage(error, { username: data.username, email });
    if (message) throw new ConflictError(message);
    throw error;
  }
}

// ───────────── signing in / what a user may do ─────────────

export type LoginUser = { id: string; passwordHash: string; isActive: boolean };

/** Login ID or email (both case-insensitive). */
export async function findUserForLogin(db: TenantDb, login: string): Promise<LoginUser | null> {
  const value = login.trim().toLowerCase();
  if (!value) return null;
  const user = value.includes("@") ? await db.user.findUnique({ where: { email: value } }) : await db.user.findUnique({ where: { username: value } });
  return user ? { id: user.id, passwordHash: user.passwordHash, isActive: user.isActive } : null;
}

export async function recordLogin(db: TenantDb, userId: string): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
}

export type OutletOption = { id: string; code: string; name: string };

export type UserAccess = {
  user: { id: string; name: string; username: string | null; email: string | null; isActive: boolean; defaultOutletId: string | null };
  roleName: string | null;
  access: Access;
  /** null = every outlet */
  outletIds: string[] | null;
  /** Active outlets the user can work at, by code */
  outlets: OutletOption[];
};

/** Role + outlets of a user — read fresh on every request, so changes take effect on the next page. */
export type SalespersonOption = { id: string; name: string };

/**
 * Who a sale line can be credited to at this outlet: active staff who work there (assigned, all outlets, or the
 * owner). Used by the POS "Sold by" choice and checked again at checkout.
 */
export async function listSalespeople(db: TenantTx, outletId: string): Promise<SalespersonOption[]> {
  const users = await db.user.findMany({ where: { isActive: true }, include: userInclude, orderBy: { name: "asc" } });
  return users
    .filter((u) => u.allOutlets || Boolean(u.role?.isOwner) || u.outlets.some((o) => o.outletId === outletId))
    .map((u) => ({ id: u.id, name: u.name }));
}

export async function loadUserAccess(db: TenantTx, userId: string): Promise<UserAccess | null> {
  const user = await db.user.findUnique({ where: { id: userId }, include: userInclude });
  if (!user) return null;
  const all = user.allOutlets || Boolean(user.role?.isOwner);
  const assigned = user.outlets.map((o) => o.outletId);
  const outlets = await db.outlet.findMany({
    where: { isActive: true, ...(all ? {} : { id: { in: assigned } }) },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true },
  });
  return {
    user: { id: user.id, name: user.name, username: user.username, email: user.email, isActive: user.isActive, defaultOutletId: user.defaultOutletId },
    roleName: user.role?.name ?? null,
    access: accessOf(user.role),
    outletIds: all ? null : assigned,
    outlets,
  };
}

// ───────────── new shops / upgrades ─────────────

/** A free login ID made from an email or name: "Mandy.Tan@x.com" → "mandy.tan", "mandy.tan2" … */
export async function suggestUsername(tx: TenantTx, from: string, taken: Set<string> = new Set()): Promise<string> {
  let base = from.trim().toLowerCase().split("@")[0].replace(/\s+/g, ".").replace(/[^a-z0-9._-]/g, "").replace(/^[._-]+/, "");
  if (base.length < 3) base = `${base}user`.slice(0, 30);
  base = base.slice(0, 26);
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? base : `${base}${n}`;
    if (taken.has(candidate)) continue;
    if (!(await tx.user.findUnique({ where: { username: candidate } }))) return candidate;
  }
  throw new Error(`No free login ID for ${from}`);
}

/** Creates (or keeps) the owner account of a newly provisioned tenant. */
export async function bootstrapOwner(
  db: TenantDb,
  input: { name: string; email: string; password: string; outletId: string },
): Promise<{ id: string }> {
  const email = input.email.trim().toLowerCase();
  const roles = await ensureDefaultRoles(db);
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) return { id: existing.id };
  const user = await db.user.create({
    data: {
      email,
      username: await suggestUsername(db, email),
      name: input.name,
      passwordHash: await hashPassword(input.password),
      legacyRole: "OWNER",
      roleId: roles.OWNER,
      allOutlets: true,
      defaultOutletId: input.outletId,
    },
  });
  return { id: user.id };
}

/**
 * Upgrade (Dec 2026, roles and outlets per user): gives every user without a role the role matching the old fixed
 * role, their outlets (owner → every outlet; manager / cashier → their default outlet; a manager without one → every
 * outlet) and a login ID. Safe to run again: only users without a role / login ID are touched.
 */
export async function migrateUsersToRoles(db: TenantTx): Promise<{ roles: number; usernames: number }> {
  const roles = await ensureDefaultRoles(db);
  const roleFor = async (legacy: "OWNER" | "MANAGER" | "CASHIER"): Promise<string> => {
    const found = roles[legacy];
    if (found) return found;
    // the starting role was renamed / deleted before this upgrade ran: bring it back under a free name
    const def = DEFAULT_ROLES.find((r) => r.legacy === legacy)!;
    let name = def.name;
    for (let n = 2; await db.role.findFirst({ where: { name: { equals: name, mode: "insensitive" } } }); n++) name = `${def.name} ${n}`;
    const created = await db.role.create({ data: { name, description: def.description, isOwner: def.isOwner, permissions: def.permissions } });
    roles[legacy] = created.id;
    return created.id;
  };
  let roleCount = 0;
  for (const user of await db.user.findMany({ where: { roleId: null }, orderBy: { createdAt: "asc" } })) {
    const roleId = await roleFor(user.legacyRole);
    const everywhere = user.legacyRole === "OWNER" || (user.legacyRole === "MANAGER" && !user.defaultOutletId);
    await db.user.update({ where: { id: user.id }, data: { roleId, allOutlets: everywhere } });
    if (!everywhere && user.defaultOutletId) {
      await db.userOutlet.createMany({ data: [{ userId: user.id, outletId: user.defaultOutletId }], skipDuplicates: true });
    }
    roleCount++;
  }
  let usernames = 0;
  const taken = new Set<string>();
  for (const user of await db.user.findMany({ where: { username: null }, orderBy: { createdAt: "asc" } })) {
    const username = await suggestUsername(db, user.email ?? user.name, taken);
    taken.add(username);
    await db.user.update({ where: { id: user.id }, data: { username } });
    usernames++;
  }
  return { roles: roleCount, usernames };
}

import type { TenantDb } from "@/lib/db/tenant";
import { ForbiddenError } from "@/lib/errors";
import { can, OWNER_ACCESS, type Access, type Permission } from "@/lib/auth/permissions";

/**
 * What every tenant service function receives: who is acting, where, and the tenant database.
 * Built from the session by getTenantContext(); scripts use systemContext().
 */
export type ServiceContext = {
  db: TenantDb;
  userId: string;
  /** What this user may do (from their role) */
  access: Access;
  /** Current outlet — always one of the user's outlets */
  outletId: string;
  /** Outlets the user works at; null = every outlet (owners, "all outlets" staff, scripts) */
  outletIds: readonly string[] | null;
  /** Plan limits from the Control DB; undefined = unlimited (scripts) */
  limits?: { maxOutlets: number; maxUsers: number };
};

export function assertCan(ctx: Pick<ServiceContext, "access">, permission: Permission): void {
  if (!can(ctx.access, permission)) throw new ForbiddenError();
}

/** Does the user work at this outlet? */
export function worksAt(ctx: Pick<ServiceContext, "outletIds">, outletId: string): boolean {
  return ctx.outletIds === null || ctx.outletIds.includes(outletId);
}

/** Staff only change things at the outlets they work at (Settings → Users). */
export function assertWorksAt(ctx: Pick<ServiceContext, "outletIds">, outletId: string, outletLabel?: string): void {
  if (!worksAt(ctx, outletId)) {
    throw new ForbiddenError(`You do not work at ${outletLabel ?? "this outlet"} — ask the owner to add it to your account`);
  }
}

/** For scripts (setup, demo data): acts as an owner at every outlet. */
export function systemContext(db: TenantDb, userId: string, outletId: string): ServiceContext {
  return { db, userId, access: OWNER_ACCESS, outletId, outletIds: null };
}

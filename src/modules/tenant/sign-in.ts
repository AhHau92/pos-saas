import { getTenantDb } from "@/lib/db/tenant";
import { verifyPassword } from "@/lib/auth/password";
import { UnauthorizedError, ValidationError, WrongCredentialsError } from "@/lib/errors";
import { findUserForLogin, loadUserAccess, recordLogin } from "@/modules/users";
import { resolveTenantBySlug, type TenantInfo } from "./tenant.service";

const INVALID = "Invalid shop code, login ID or password";

/** Verifies shop code + login ID (or email) + password. Returns the tenant, user and starting outlet for the cookies. */
export async function signInTenantUser(input: {
  shopCode: string;
  login: string;
  password: string;
}): Promise<{ tenant: TenantInfo; userId: string; defaultOutletId: string | null }> {
  if (!input.shopCode.trim() || !input.login.trim() || !input.password) {
    throw new ValidationError("Shop code, login ID and password are required");
  }
  const tenant = await resolveTenantBySlug(input.shopCode);
  if (!tenant) throw new WrongCredentialsError(INVALID);
  if (tenant.status === "SUSPENDED") throw new UnauthorizedError("This shop account is suspended. Please contact support.");
  if (tenant.status !== "ACTIVE") throw new UnauthorizedError("This shop account is not ready yet.");

  const db = getTenantDb(tenant.dbName);
  const user = await findUserForLogin(db, input.login);
  if (!user || !(await verifyPassword(input.password, user.passwordHash))) throw new WrongCredentialsError(INVALID);
  if (!user.isActive) throw new UnauthorizedError("Your account is disabled. Please ask the shop owner.");

  const found = await loadUserAccess(db, user.id);
  if (!found || found.outlets.length === 0) {
    throw new UnauthorizedError("You are not assigned to an active outlet. Please ask the shop owner.");
  }
  if (!found.roleName) throw new UnauthorizedError("Your account has no role yet. Please ask the shop owner.");
  const start = found.outlets.find((o) => o.id === found.user.defaultOutletId) ?? found.outlets[0];

  await recordLogin(db, user.id);
  return { tenant, userId: user.id, defaultOutletId: start.id };
}

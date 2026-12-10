import { NextResponse } from "next/server";
import { z } from "zod";
import { publicRoute, readJson } from "@/lib/api/handler";
import {
  expiryFromNow,
  OUTLET_COOKIE,
  sessionCookieOptions,
  sessionTtlSeconds,
  signToken,
  TENANT_SESSION_COOKIE,
} from "@/lib/auth/session";
import { clientIp, rateLimit, withLoginLock } from "@/lib/rate-limit";
import { parseInput } from "@/lib/validation";
import { signInTenantUser } from "@/modules/tenant";

const schema = z
  .object({
    shopCode: z.string().trim().min(1, "Shop code is required").max(40),
    /** Login ID or email (older login pages send `email`) */
    login: z.string().trim().max(120).optional(),
    email: z.string().trim().max(120).optional(),
    password: z.string().min(1, "Password is required").max(200),
  })
  .transform((d) => ({ shopCode: d.shopCode, login: d.login || d.email || "", password: d.password }))
  .refine((d) => d.login.length > 0, { message: "Login ID is required", path: ["login"] });

export const POST = publicRoute(async ({ req }) => {
  const data = parseInput(schema, await readJson(req));
  rateLimit(`login:${clientIp(req)}:${data.shopCode.toLowerCase()}:${data.login.toLowerCase()}`, {
    limit: 10,
    windowMs: 5 * 60_000,
  });
  // wrong passwords lock this login ID for a while, whatever IP they come from
  const result = await withLoginLock(`login:${data.shopCode.toLowerCase()}:${data.login.toLowerCase()}`, () => signInTenantUser(data));
  const ttl = sessionTtlSeconds();
  const token = signToken({ k: "t", t: result.tenant.slug, u: result.userId, exp: expiryFromNow(ttl) });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(TENANT_SESSION_COOKIE, token, sessionCookieOptions(ttl));
  if (result.defaultOutletId) response.cookies.set(OUTLET_COOKIE, result.defaultOutletId, sessionCookieOptions(ttl));
  return response;
});

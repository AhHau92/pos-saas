import { readJson, tenantRoute } from "@/lib/api/handler";
import { createRole } from "@/modules/users";

export const POST = tenantRoute(async ({ req, ctx }) => createRole(ctx, await readJson(req)));

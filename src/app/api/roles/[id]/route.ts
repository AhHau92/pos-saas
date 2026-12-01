import { readJson, tenantRoute } from "@/lib/api/handler";
import { deleteRole, updateRole } from "@/modules/users";

export const PUT = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => updateRole(ctx, params.id, await readJson(req)));

export const DELETE = tenantRoute<{ id: string }>(async ({ ctx, params }) => deleteRole(ctx, params.id));

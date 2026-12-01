import { readFileBody, searchParam, tenantRoute } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { IMPORT_SLUGS, MAX_IMPORT_BYTES, runImport } from "@/modules/imports";

/** POST the same file again → checked again and imported in one transaction (all or nothing). */
export const POST = tenantRoute<{ type: string }>(async ({ req, ctx, params }) => {
  const type = IMPORT_SLUGS[params.type];
  if (!type) throw new NotFoundError("Unknown import type");
  return runImport(ctx, type, await readFileBody(req, MAX_IMPORT_BYTES), searchParam(req, "name") ?? "import.xlsx");
});

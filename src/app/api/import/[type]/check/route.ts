import { readFileBody, searchParam, tenantRoute } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { checkImport, IMPORT_SLUGS, MAX_IMPORT_BYTES } from "@/modules/imports";

/** POST the file (raw body) → row-by-row check. Nothing is saved. */
export const POST = tenantRoute<{ type: string }>(async ({ req, ctx, params }) => {
  const type = IMPORT_SLUGS[params.type];
  if (!type) throw new NotFoundError("Unknown import type");
  return checkImport(ctx, type, await readFileBody(req, MAX_IMPORT_BYTES), searchParam(req, "name") ?? "import.xlsx");
});

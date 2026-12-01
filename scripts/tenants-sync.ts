/**
 * Applies prisma/tenant/schema.prisma to EVERY tenant database (prisma db push), then the data fixes in
 * scripts/lib/data-migrations.ts.
 * Run after changing the tenant schema:
 *
 *   npm run tenants:sync
 *   npm run tenants:sync -- --accept-data-loss     (only if you know what you are doing)
 *
 * A change that only adds a unique constraint (e.g. a new login ID column) is confirmed automatically: it can fail on
 * duplicate values but never deletes data. Anything else that Prisma flags as data loss still stops here.
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { getControlDb } from "@/lib/db/control";
import { getTenantDb } from "@/lib/db/tenant";
import { dataLossWarnings, pushTenantSchema } from "@/modules/tenant";
import { requireEnv, runCli } from "./lib/cli";
import { runTenantDataMigrations } from "./lib/data-migrations";
import { assertDatabaseReachable } from "./lib/env";

runCli(async () => {
  const { values } = parseArgs({ options: { "accept-data-loss": { type: "boolean", default: false } } });
  await assertDatabaseReachable(requireEnv("CONTROL_DATABASE_URL"));
  const tenants = await getControlDb().tenant.findMany({
    where: { status: { in: ["ACTIVE", "SUSPENDED"] } },
    orderBy: { createdAt: "asc" },
  });
  if (tenants.length === 0) {
    console.log("No tenants.");
    return;
  }
  let failed = 0;
  for (const tenant of tenants) {
    process.stdout.write(`→ ${tenant.slug} (${tenant.dbName}) … `);
    try {
      await pushTenantSchema(tenant.dbName, { acceptDataLoss: values["accept-data-loss"] });
      const migrated = await runTenantDataMigrations(getTenantDb(tenant.dbName));
      console.log(migrated.length > 0 ? `ok (${migrated.join("; ")})` : "ok");
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      console.log("FAILED");
      console.error(`  ${message}`);
      if (dataLossWarnings(message)) {
        console.error(
          [
            "",
            "  ⚠ Prisma stopped because the change could delete data (see the warnings above). Nothing was changed in this database.",
            "    Read the warnings first. Only if losing that data is OK: npm run tenants:sync -- --accept-data-loss",
            "    Prisma 担心会删掉资料（看上面的警告），这个数据库什么都没改。先看清楚警告，确定没问题才加 --accept-data-loss 再执行。",
          ].join("\n"),
        );
      }
    }
  }
  if (failed > 0) throw new Error(`${failed} tenant(s) failed — the app will not work with these databases until this is fixed`);
  console.log(`✔ ${tenants.length} tenant database(s) in sync`);
});

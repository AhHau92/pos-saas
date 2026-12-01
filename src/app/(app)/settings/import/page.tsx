import type { Metadata } from "next";
import { ImportPanel } from "@/components/import/import-panel";
import { NoAccess } from "@/components/no-access";
import { Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatDateTime } from "@/lib/time";
import { IMPORT_TEMPLATES, IMPORT_TYPES, listImportBatches } from "@/modules/imports";

export const metadata: Metadata = { title: "Import from Excel" };

export default async function ImportPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "data.import")) return <NoAccess />;
  const history = await listImportBatches(ctx.db);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Import from Excel"
        description="Download a template, fill it in, then upload it. Every row is checked first — nothing is saved until the whole file is correct, and existing data is never changed."
      />

      {IMPORT_TYPES.map((type, i) => {
        const t = IMPORT_TEMPLATES[type];
        return (
          <Card key={type}>
            <CardHeader title={`${i + 1}. ${t.label}`} description={t.description} />
            <div className="px-5 py-4">
              <ImportPanel type={type} />
            </div>
          </Card>
        );
      })}

      <Card>
        <CardHeader title="Import history" />
        {history.length === 0 ? (
          <EmptyState title="Nothing imported yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>No.</Th>
                <Th>When</Th>
                <Th>What</Th>
                <Th>File</Th>
                <Th className="text-right">New</Th>
                <Th className="text-right">Skipped</Th>
                <Th>Details</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.map((b) => (
                <tr key={b.id}>
                  <Td className="font-medium">{b.number}</Td>
                  <Td className="whitespace-nowrap">
                    {formatDateTime(b.createdAt)}
                    <div className="text-xs text-slate-500">{b.createdBy}</div>
                  </Td>
                  <Td>{IMPORT_TEMPLATES[b.type].label}</Td>
                  <Td className="max-w-48 truncate text-xs">{b.fileName}</Td>
                  <Td className="text-right tabular-nums">{b.createdCount}</Td>
                  <Td className="text-right tabular-nums">{b.skippedCount}</Td>
                  <Td className="text-xs text-slate-600">{b.summary.join(" · ")}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

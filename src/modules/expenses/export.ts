import { formatDateTime } from "@/lib/time";
import { buildXlsx } from "@/lib/xlsx";
import type { ExpenseList } from "./expenses.queries";

const $ = (cents: number) => Math.round(cents) / 100;

/** Expenses as an Excel workbook for the accountant: every expense, then totals by category / payment / outlet. */
export function expensesWorkbook(list: ExpenseList, title: string): Uint8Array<ArrayBuffer> {
  const totals = (name: string, header: string, rows: { name: string; amountCents: number; count: number }[]) => ({
    name,
    columns: [
      { header, width: 26 },
      { header: "Expenses", type: "number" as const },
      { header: "Amount", type: "money" as const, width: 14 },
    ],
    rows: [...rows.map((r) => [r.name, r.count, $(r.amountCents)]), ["Total", list.count, $(list.totalCents)]],
  });
  return buildXlsx([
    {
      name: "Expenses",
      columns: [
        { header: "Date", width: 18 },
        { header: "No.", width: 16, type: "text" },
        { header: "Outlet", width: 8, type: "text" },
        { header: "Category", width: 22 },
        { header: "Description", width: 36 },
        { header: "Paid to", width: 18 },
        { header: "Paid by", width: 14 },
        { header: "Amount", type: "money", width: 12 },
        { header: "Photos", type: "number" },
        { header: "Recorded by", width: 16 },
        { header: "Voided", width: 8 },
      ],
      rows: list.rows.map((r) => [
        formatDateTime(r.spentAt),
        r.number,
        r.outletCode,
        r.category,
        r.description,
        r.payee ?? "",
        r.methodName,
        $(r.amountCents),
        r.receipts,
        r.createdBy,
        r.voided ? "Voided" : "",
      ]),
      note: [title, "Voided expenses are listed for the record but left out of the totals."],
    },
    totals("By category", "Category", list.byCategory),
    totals("By payment", "Paid by", list.byMethod),
    totals(
      "By outlet",
      "Outlet",
      list.byOutlet.map((o) => ({ name: o.code, amountCents: o.amountCents, count: o.count })),
    ),
  ]);
}

import Link from "next/link";

/** Tabs of the company invoices area */
export function InvoiceNav({ active }: { active: "invoices" | "customers" | "receivables" }) {
  const tabs = [
    { key: "invoices", href: "/invoices", label: "Invoices" },
    { key: "customers", href: "/invoices/customers", label: "Company customers" },
    { key: "receivables", href: "/invoices/receivables", label: "What they owe" },
  ] as const;
  return (
    <div className="mb-4 flex gap-1 border-b border-slate-200">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${
            t.key === active ? "border-indigo-600 font-medium text-indigo-700" : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}

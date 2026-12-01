import Link from "next/link";
import type { Period } from "@/lib/date-range";

/** Quick date range pills (Today, Last 7 days …) that keep the other filters. */
export function PeriodLinks({
  periods,
  fromValue,
  toValue,
  path,
  params = {},
  inactive = false,
}: {
  periods: Period[];
  fromValue: string;
  toValue: string;
  path: string;
  /** Other filters to keep (outlet, type, tab …) */
  params?: Record<string, string | undefined>;
  /** No pill highlighted (e.g. while searching) */
  inactive?: boolean;
}) {
  const href = (p: Period) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    q.set("from", p.from);
    q.set("to", p.to);
    return `${path}?${q.toString()}`;
  };
  return (
    <div className="-mt-1 mb-4 flex flex-wrap items-center gap-1.5 text-sm">
      {periods.map((p) => {
        const active = !inactive && p.from === fromValue && p.to === toValue;
        return (
          <Link
            key={p.label}
            href={href(p)}
            className={`rounded-full border px-3 py-1 ${
              active ? "border-indigo-200 bg-indigo-50 font-medium text-indigo-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {p.label}
          </Link>
        );
      })}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { checkboxClass, Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Stat, StatusBadge, Table, Td, Th } from "@/components/ui/primitives";
import { VariantPicker } from "@/components/variant-picker";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { formatDateTime } from "@/lib/time";
import {
  MISSING_ACTION_LABELS,
  stocktakeScanTone,
  type ExtraAction,
  type MissingAction,
  type StocktakeDetail,
  type StocktakeScanResult,
} from "@/modules/inventory/client";

type Tab = "scanned" | "missing" | "extras" | "accessories";
type Recent = StocktakeScanResult & { key: string };

/** Short beeps so staff can scan without looking at the screen: ok / check this / not recorded. */
function useBeep() {
  const audio = useRef<AudioContext | null>(null);
  return (kind: "ok" | "warn" | "error") => {
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      audio.current ??= new AC();
      const ctx = audio.current;
      const tones = kind === "ok" ? [880] : kind === "warn" ? [560, 560] : [220, 180];
      tones.forEach((frequency, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = frequency;
        osc.connect(gain);
        gain.connect(ctx.destination);
        const at = ctx.currentTime + i * 0.16;
        gain.gain.setValueAtTime(0.12, at);
        osc.start(at);
        osc.stop(at + 0.11);
      });
    } catch {
      // no sound — never mind
    }
  };
}

function toneOf(r: StocktakeScanResult): "green" | "amber" | "red" | "gray" {
  if (!r.ok) return "red";
  if (r.result === null) return "green"; // accessory +1
  if (r.duplicate) return "gray";
  return stocktakeScanTone(r.result);
}

export function StocktakeScreen({
  st,
  currency,
  canCount,
  canManage,
  canCancel,
}: {
  st: StocktakeDetail;
  currency: string;
  canCount: boolean;
  canManage: boolean;
  canCancel: boolean;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const counting = st.status === "COUNTING";
  const [tab, setTab] = useState<Tab>(st.countSerialized ? "scanned" : "accessories");
  const [code, setCode] = useState("");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState("");
  const [recent, setRecent] = useState<Recent[]>([]);
  const [scanError, setScanError] = useState<string | null>(null);
  const [sound, setSound] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const beep = useBeep();
  const refreshTimer = useRef<number | null>(null);
  const input = useRef<HTMLInputElement>(null);

  function refreshSoon() {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => router.refresh(), 600);
  }
  useEffect(() => () => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
  }, []);

  async function submit(text: string) {
    if (!text.trim()) return;
    setScanError(null);
    try {
      const res = await apiRequest<{ results: StocktakeScanResult[] }>(`/api/stocktakes/${st.id}/scan`, { body: { text } });
      const stamp = Date.now();
      setRecent((prev) => [...res.results.map((r, i) => ({ ...r, key: `${stamp}-${i}` })).reverse(), ...prev].slice(0, 12));
      if (sound) {
        const tones = res.results.map(toneOf);
        beep(tones.includes("red") ? "error" : tones.some((t) => t !== "green") ? "warn" : "ok");
      }
      refreshSoon();
    } catch (err) {
      setScanError(errorMessage(err));
      if (sound) beep("error");
    }
  }

  async function post(url: string, body: unknown) {
    setBusy(true);
    setScanError(null);
    try {
      await apiRequest(url, { body });
      router.refresh();
      return true;
    } catch (err) {
      setScanError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    const reason = window.prompt(`Cancel ${st.number}? No stock is changed. Why (optional):`);
    if (reason === null) return;
    await post(`/api/stocktakes/${st.id}/cancel`, { reason: reason || null });
  }

  const extrasNeedingLook = st.extras.length;
  const missingCount = st.missing.length;
  const uncounted = st.quantities.filter((q) => q.countedQty === null).length;

  return (
    <div>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Stocktake {st.number} <StatusBadge status={st.status} />
          </span>
        }
        description={`${st.outletCode} · ${st.outletName} · ${st.scopeLabel} · started ${formatDateTime(st.createdAt)} by ${st.createdBy}${st.note ? ` · ${st.note}` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/inventory/stocktakes" className={buttonClass("secondary")}>
              All stocktakes
            </Link>
            {!counting && canManage ? (
              <a href={`/api/stocktakes/${st.id}/export`} className={buttonClass("secondary")}>
                <Icon name="download" className="h-4 w-4" /> Excel
              </a>
            ) : null}
            {counting && canCancel ? (
              <Button variant="secondary" onClick={cancel} disabled={busy}>
                Cancel count
              </Button>
            ) : null}
            {counting && canManage ? <Button onClick={() => setReviewOpen(true)}>Review &amp; complete</Button> : null}
          </div>
        }
      />

      {scanError ? (
        <div className="mb-4">
          <Alert>{scanError}</Alert>
        </div>
      ) : null}

      {counting ? (
        <>
          {canCount ? (
            <Card className="mb-4 p-4">
              <div className="flex flex-col gap-2 md:flex-row">
                <input
                  ref={input}
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const text = code;
                      setCode("");
                      void submit(text);
                    }
                  }}
                  placeholder={
                    st.countSerialized && st.countQuantity
                      ? "Scan an IMEI / serial number, or an accessory barcode (+1)…"
                      : st.countSerialized
                        ? "Scan an IMEI / serial number…"
                        : "Scan an accessory barcode (+1)…"
                  }
                  className={`${inputClass} text-lg`}
                  aria-label="Scan"
                />
                <div className="flex gap-2">
                  <Button
                    onClick={() => {
                      const text = code;
                      setCode("");
                      void submit(text);
                      input.current?.focus();
                    }}
                  >
                    Add
                  </Button>
                  <Button variant="secondary" onClick={() => setPasteOpen((v) => !v)}>
                    Paste a list
                  </Button>
                </div>
              </div>
              {pasteOpen ? (
                <div className="mt-3">
                  <textarea
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                    rows={4}
                    className={inputClass}
                    placeholder="IMEIs / serial numbers, one per line (or separated by commas / spaces)"
                  />
                  <div className="mt-2 flex justify-end">
                    <Button
                      onClick={() => {
                        const text = pasted;
                        setPasted("");
                        setPasteOpen(false);
                        void submit(text);
                      }}
                      disabled={!pasted.trim()}
                    >
                      Add all
                    </Button>
                  </div>
                </div>
              ) : null}
              <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                <span>A phone counts once, whichever of its IMEIs you scan. Accessory barcode = +1.</span>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" className={checkboxClass} checked={sound} onChange={(e) => setSound(e.target.checked)} />
                  Sound
                </label>
              </div>
              {recent.length > 0 ? (
                <ul className="mt-3 divide-y divide-slate-100 rounded-md border border-slate-200">
                  {recent.map((r) => (
                    <li key={r.key} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                      <Badge tone={toneOf(r)}>{!r.ok ? "Not recorded" : r.result === null ? "+1" : r.duplicate ? "Again" : r.result === "COUNTED" ? "OK" : "Check"}</Badge>
                      <span className="font-mono text-xs text-slate-600">{r.identifier ?? r.input}</span>
                      <span className="truncate text-slate-800">{r.label}</span>
                      <span className="ml-auto text-right text-slate-500">{r.message}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>
          ) : null}

          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {st.countSerialized ? (
              <Stat
                label="IMEI items found"
                value={st.expectedUnits !== null ? `${st.countedUnits} / ${st.expectedUnits}` : st.countedUnits}
                hint={st.expectedUnits !== null ? "found / should be here" : "scanned and expected here"}
              />
            ) : null}
            {st.countSerialized && st.expectedUnits !== null ? <Stat label="Not found yet" value={missingCount} /> : null}
            {st.countSerialized ? <Stat label="Check these" value={extrasNeedingLook} hint="scanned, not expected here" /> : null}
            {st.countQuantity ? (
              <Stat
                label="Accessories counted"
                value={st.quantities.filter((q) => q.countedQty !== null).length}
                hint={canManage ? `${uncounted} with stock not counted yet` : undefined}
              />
            ) : null}
          </div>

          <div className="mb-3 flex flex-wrap gap-1 border-b border-slate-200">
            {(
              [
                st.countSerialized ? ["scanned", `Scanned (${st.scans.length})`] : null,
                st.countSerialized && st.expectedUnits !== null ? ["missing", `Not found (${missingCount})`] : null,
                st.countSerialized ? ["extras", `Check these (${extrasNeedingLook})`] : null,
                st.countQuantity ? ["accessories", "Accessories"] : null,
              ].filter(Boolean) as [Tab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === key ? "border-indigo-600 font-medium text-indigo-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "scanned" ? <ScannedTable st={st} canRemove={canCount} onRemove={(identifier) => post(`/api/stocktakes/${st.id}/unscan`, { identifier })} /> : null}
          {tab === "missing" ? <MissingTable st={st} money={money} /> : null}
          {tab === "extras" ? <ExtrasTable st={st} /> : null}
          {tab === "accessories" ? <AccessoriesTable st={st} canCount={canCount} canManage={canManage} currency={currency} onSaved={() => router.refresh()} onError={setScanError} /> : null}

          {canManage ? <ReviewModal open={reviewOpen} onClose={() => setReviewOpen(false)} st={st} currency={currency} /> : null}
        </>
      ) : (
        <ClosedView st={st} money={money} />
      )}
    </div>
  );
}

function ScannedTable({ st, canRemove, onRemove }: { st: StocktakeDetail; canRemove: boolean; onRemove: (identifier: string) => void }) {
  if (st.scans.length === 0) return <EmptyState title="Nothing scanned yet">Scan the phones on display, in the drawers and in the store room.</EmptyState>;
  return (
    <Card>
      <Table>
        <thead>
          <tr>
            <Th>IMEI / serial</Th>
            <Th>Item</Th>
            <Th>Result</Th>
            <Th>Scanned</Th>
            <Th />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {st.scans.map((s) => (
            <tr key={s.identifier}>
              <Td className="font-mono text-xs">{s.identifier}</Td>
              <Td>{s.label ?? <span className="text-slate-400">—</span>}</Td>
              <Td>
                <Badge tone={stocktakeScanTone(s.result)}>{s.detail}</Badge>
              </Td>
              <Td className="text-xs text-slate-500">
                {formatDateTime(s.at)} · {s.scannedBy}
              </Td>
              <Td className="text-right">
                {canRemove ? (
                  <button
                    type="button"
                    onClick={() => onRemove(s.identifier)}
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    aria-label={`Remove ${s.identifier}`}
                    title="Remove this scan"
                  >
                    <Icon name="x" className="h-4 w-4" />
                  </button>
                ) : null}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function MissingTable({ st, money }: { st: StocktakeDetail; money: (c: number) => string }) {
  if (st.missing.length === 0) return <EmptyState title="Everything expected here has been found" />;
  return (
    <Card>
      <CardHeader title="Should be here, not scanned yet" description="Look for them before you complete the count." />
      <Table>
        <thead>
          <tr>
            <Th>IMEI / serial</Th>
            <Th>Item</Th>
            <Th>In the system</Th>
            <Th className="text-right">Cost</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {st.missing.map((m) => (
            <tr key={m.stockUnitId}>
              <Td className="font-mono text-xs">
                <Link href={`/inventory/units/${m.stockUnitId}`} className="text-indigo-600 hover:underline">
                  {m.identifier}
                </Link>
              </Td>
              <Td>{m.label}</Td>
              <Td>{m.statusText}</Td>
              <Td className="text-right tabular-nums">{money(m.costCents)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function ExtrasTable({ st }: { st: StocktakeDetail }) {
  if (st.extras.length === 0) return <EmptyState title="Nothing to check" />;
  return (
    <Card>
      <CardHeader title="Scanned here, but the system does not expect them here" />
      <Table>
        <thead>
          <tr>
            <Th>IMEI / serial</Th>
            <Th>Item</Th>
            <Th>The system says</Th>
            <Th>What to do</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {st.extras.map((x) => (
            <tr key={x.identifier}>
              <Td className="font-mono text-xs">{x.identifier}</Td>
              <Td>{x.label ?? <span className="text-slate-400">Unknown</span>}</Td>
              <Td>
                <Badge tone="amber">{x.detail}</Badge>
              </Td>
              <Td className="text-sm text-slate-600">{x.hint}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function CountInput({ value, onCommit, disabled }: { value: number | null; onCommit: (v: number | null) => void; disabled?: boolean }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  useEffect(() => setText(value === null ? "" : String(value)), [value]);
  function commit() {
    const trimmed = text.trim();
    const next = trimmed === "" ? null : Math.max(0, Math.floor(Number(trimmed)));
    if (next !== null && !Number.isFinite(next)) return setText(value === null ? "" : String(value));
    if (next !== value) onCommit(next);
  }
  return (
    <input
      type="number"
      min={0}
      value={text}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className={`${inputClass} w-24 text-right`}
      aria-label="Counted"
      placeholder="—"
    />
  );
}

function AccessoriesTable({
  st,
  canCount,
  canManage,
  currency,
  onSaved,
  onError,
}: {
  st: StocktakeDetail;
  canCount: boolean;
  canManage: boolean;
  currency: string;
  onSaved: () => void;
  onError: (message: string | null) => void;
}) {
  const [extra, setExtra] = useState<{ variantId: string; label: string; sku: string }[]>([]);
  const rows = useMemo(() => {
    const known = new Set(st.quantities.map((q) => q.variantId));
    return [
      ...st.quantities,
      ...extra
        .filter((e) => !known.has(e.variantId))
        .map((e) => ({ variantId: e.variantId, label: e.label, sku: e.sku, costCents: null, systemQtyNow: null, countedQty: null, difference: null })),
    ];
  }, [st.quantities, extra]);

  async function save(variantId: string, countedQty: number | null) {
    onError(null);
    try {
      await apiRequest(`/api/stocktakes/${st.id}/count`, { body: { variantId, countedQty } });
      onSaved();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  return (
    <Card>
      <CardHeader
        title="Accessories"
        description={
          canManage
            ? "Type what is on the shelf (or scan each barcode). The difference is counted against the stock at the moment you count."
            : "Type what is on the shelf, or scan each barcode."
        }
      />
      {canCount ? (
        <div className="border-b border-slate-100 p-4">
          <VariantPicker
            types={["NON_SERIALIZED"]}
            outletId={st.outletId}
            currency={currency}
            placeholder="Add an item that is not in the list…"
            onSelect={(v) => setExtra((prev) => (prev.some((p) => p.variantId === v.variantId) ? prev : [...prev, { variantId: v.variantId, label: v.label, sku: v.sku }]))}
          />
        </div>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title="No accessories counted yet" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th>SKU</Th>
              {canManage ? <Th className="text-right">In the system</Th> : null}
              <Th className="text-right">Counted</Th>
              {canManage ? <Th className="text-right">Difference</Th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((q) => (
              <tr key={q.variantId}>
                <Td>{q.label}</Td>
                <Td className="font-mono text-xs">{q.sku}</Td>
                {canManage ? <Td className="text-right tabular-nums">{q.systemQtyNow ?? "—"}</Td> : null}
                <Td className="text-right">
                  <div className="flex justify-end">
                    <CountInput value={q.countedQty} disabled={!canCount} onCommit={(v) => save(q.variantId, v)} />
                  </div>
                </Td>
                {canManage ? (
                  <Td className={`text-right tabular-nums ${q.difference && q.difference < 0 ? "text-rose-700" : q.difference && q.difference > 0 ? "text-emerald-700" : ""}`}>
                    {q.difference === null ? "—" : q.difference > 0 ? `+${q.difference}` : q.difference}
                  </Td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

function ReviewModal({ open, onClose, st, currency }: { open: boolean; onClose: () => void; st: StocktakeDetail; currency: string }) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [missing, setMissing] = useState<Record<string, MissingAction>>({});
  const [extras, setExtras] = useState<Record<string, { action: ExtraAction; variantId?: string; label?: string; costCents?: number }>>({});
  const [uncountedAsZero, setUncountedAsZero] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missingAction = (id: string) => missing[id] ?? "KEEP";
  const writeOffValue = st.missing.filter((m) => missingAction(m.stockUnitId) === "WRITE_OFF").reduce((s, m) => s + m.costCents, 0);
  const addValue = st.extras.reduce((s, x) => {
    const d = extras[x.identifier];
    if (d?.action === "ADD") return s + (d.costCents ?? 0);
    if (d?.action === "ADD_BACK") return s + (x.costCents ?? 0);
    return s;
  }, 0);
  const counted = st.quantities.filter((q) => q.countedQty !== null && q.difference);
  const notCounted = st.quantities.filter((q) => q.countedQty === null && (q.systemQtyNow ?? 0) > 0);
  const qtyValue =
    counted.reduce((s, q) => s + (q.difference ?? 0) * (q.costCents ?? 0), 0) +
    (uncountedAsZero ? notCounted.reduce((s, q) => s - (q.systemQtyNow ?? 0) * (q.costCents ?? 0), 0) : 0);

  function setAllMissing(action: MissingAction) {
    setMissing(Object.fromEntries(st.missing.map((m) => [m.stockUnitId, m.actions.includes(action) ? action : "KEEP"])));
  }

  async function complete() {
    const addMissingInfo = st.extras.find((x) => extras[x.identifier]?.action === "ADD" && (!extras[x.identifier]?.variantId || extras[x.identifier]?.costCents === undefined));
    if (addMissingInfo) {
      setError(`${addMissingInfo.identifier}: choose its model and enter its cost, or don't add it`);
      return;
    }
    if (!window.confirm(`Complete ${st.number}? The stock will be changed as shown. This cannot be undone.`)) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/stocktakes/${st.id}/complete`, {
        body: {
          missing: Object.entries(missing)
            .filter(([, a]) => a !== "KEEP")
            .map(([stockUnitId, action]) => ({ stockUnitId, action })),
          extras: Object.entries(extras)
            .filter(([, d]) => d.action !== "NONE")
            .map(([identifier, d]) => ({ identifier, action: d.action, variantId: d.variantId ?? null, costCents: d.costCents ?? null })),
          uncountedAsZero,
          note: note || null,
        },
      });
      onClose();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={`Complete ${st.number}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Back to counting
          </Button>
          <Button onClick={complete} loading={busy}>
            Complete stocktake
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {error ? <Alert>{error}</Alert> : null}

        {st.countSerialized ? (
          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Not found ({st.missing.length}){st.expectedUnits !== null ? ` · ${st.countedUnits} of ${st.expectedUnits} found` : ""}
              </h3>
              {st.missing.length > 0 ? (
                <div className="flex gap-1">
                  {(["KEEP", "HOLD", "WRITE_OFF"] as MissingAction[]).map((a) => (
                    <Button key={a} size="sm" variant="secondary" onClick={() => setAllMissing(a)}>
                      All: {MISSING_ACTION_LABELS[a]}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
            {st.missing.length === 0 ? (
              <p className="text-sm text-slate-500">Every IMEI item that should be here was scanned.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto rounded-md border border-slate-200">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-slate-100">
                    {st.missing.map((m) => (
                      <tr key={m.stockUnitId}>
                        <td className="px-3 py-1.5 font-mono text-xs">{m.identifier}</td>
                        <td className="px-3 py-1.5">
                          {m.label}
                          <div className="text-xs text-slate-500">
                            {m.statusText} · {money(m.costCents)}
                          </div>
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <select
                            className={`${selectClass} w-48`}
                            value={missingAction(m.stockUnitId)}
                            onChange={(e) => setMissing((prev) => ({ ...prev, [m.stockUnitId]: e.target.value as MissingAction }))}
                          >
                            {m.actions.map((a) => (
                              <option key={a} value={a}>
                                {MISSING_ACTION_LABELS[a]}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-1 text-xs text-slate-500">
              On hold = off sale with the note &quot;Missing · {st.number}&quot; until someone finds it. Write off = lost (stock value goes down).
            </p>
          </section>
        ) : null}

        {st.extras.length > 0 ? (
          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-900">Scanned, not expected here ({st.extras.length})</h3>
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {st.extras.map((x) => {
                const d = extras[x.identifier] ?? { action: "NONE" as ExtraAction };
                const set = (patch: Partial<typeof d>) => setExtras((prev) => ({ ...prev, [x.identifier]: { ...d, ...patch } }));
                return (
                  <div key={x.identifier} className="rounded-md border border-slate-200 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs">{x.identifier}</span> · {x.label ?? "Unknown"}
                        <div className="text-xs text-slate-500">{x.detail}</div>
                      </div>
                      {x.actions.includes("ADD") ? (
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" className={checkboxClass} checked={d.action === "ADD"} onChange={(e) => set({ action: e.target.checked ? "ADD" : "NONE" })} />
                          Add to stock here
                        </label>
                      ) : x.actions.includes("ADD_BACK") ? (
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" className={checkboxClass} checked={d.action === "ADD_BACK"} onChange={(e) => set({ action: e.target.checked ? "ADD_BACK" : "NONE" })} />
                          Back in stock here{x.costCents !== null ? ` (${money(x.costCents)})` : ""}
                        </label>
                      ) : (
                        <span className="text-xs text-slate-500">{x.hint}</span>
                      )}
                    </div>
                    {d.action === "ADD" ? (
                      <div className="mt-2 grid gap-2 md:grid-cols-[1fr_9rem]">
                        <div>
                          {d.variantId ? (
                            <div className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2">
                              <span>{d.label}</span>
                              <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => set({ variantId: undefined, label: undefined })}>
                                Change
                              </button>
                            </div>
                          ) : (
                            <VariantPicker
                              types={["SERIALIZED"]}
                              currency={currency}
                              showCost
                              placeholder="Which model / condition is it?"
                              onSelect={(v) => set({ variantId: v.variantId, label: v.label, costCents: d.costCents ?? v.costCents })}
                            />
                          )}
                        </div>
                        <Field label="Cost">
                          <MoneyInput value={d.costCents ?? 0} onChange={(c) => set({ costCents: c })} ariaLabel="Cost" />
                        </Field>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {st.countQuantity ? (
          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-900">Accessories</h3>
            {counted.length === 0 ? (
              <p className="text-sm text-slate-500">The counted accessories match the system.</p>
            ) : (
              <ul className="space-y-0.5 text-sm">
                {counted.map((q) => (
                  <li key={q.variantId} className="flex justify-between">
                    <span>{q.label}</span>
                    <span className={`tabular-nums ${(q.difference ?? 0) < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                      {(q.difference ?? 0) > 0 ? `+${q.difference}` : q.difference}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {notCounted.length > 0 ? (
              <label className="mt-2 flex items-start gap-2 text-sm">
                <input type="checkbox" className={`${checkboxClass} mt-0.5`} checked={uncountedAsZero} onChange={(e) => setUncountedAsZero(e.target.checked)} />
                <span>
                  {notCounted.length} accessor{notCounted.length === 1 ? "y has" : "ies have"} stock but {notCounted.length === 1 ? "was" : "were"} not counted —
                  count {notCounted.length === 1 ? "it" : "them"} as 0 (remove from stock). Leave unticked if you did not count {notCounted.length === 1 ? "it" : "them"}.
                </span>
              </label>
            ) : null}
          </section>
        ) : null}

        <section className="rounded-md bg-slate-50 p-3 text-sm">
          <div className="flex justify-between">
            <span>Stock value written off / removed</span>
            <span className="tabular-nums text-rose-700">{money(writeOffValue + Math.max(0, -qtyValue))}</span>
          </div>
          <div className="flex justify-between">
            <span>Stock value added</span>
            <span className="tabular-nums text-emerald-700">{money(addValue + Math.max(0, qtyValue))}</span>
          </div>
        </section>

        <Field label="Note" hint="Optional">
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
      </div>
    </Modal>
  );
}

function ClosedView({ st, money }: { st: StocktakeDetail; money: (c: number) => string }) {
  const s = st.summary;
  const kindLabel = { MISSING: "Not found", EXTRA: "Not expected here", QUANTITY: "Accessory" } as const;
  return (
    <div className="space-y-4">
      <Card className="p-4 text-sm">
        {st.status === "CANCELLED" ? (
          <p>
            Cancelled {st.closedAt ? formatDateTime(st.closedAt) : ""} by {st.closedBy}
            {st.closingNote ? ` · ${st.closingNote}` : ""}. No stock was changed.
          </p>
        ) : (
          <p>
            Completed {st.closedAt ? formatDateTime(st.closedAt) : ""} by {st.closedBy}
            {st.closingNote ? ` · ${st.closingNote}` : ""}.{" "}
            {st.adjustmentNumber ? (
              <>
                Stock changes:{" "}
                <Link href={`/inventory/movements?q=${encodeURIComponent(st.adjustmentNumber)}&outlet=all&from=2000-01-01`} className="text-indigo-600 hover:underline">
                  {st.adjustmentNumber}
                </Link>
              </>
            ) : (
              "Nothing had to be changed."
            )}
          </p>
        )}
      </Card>
      {s ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {st.countSerialized ? <Stat label="IMEI items found" value={`${s.countedUnits} / ${s.expectedUnits}`} hint={`${s.missingUnits} not found · ${s.extraUnits} not expected`} /> : null}
          {st.countSerialized ? <Stat label="Written off / on hold" value={`${s.writtenOff} / ${s.putOnHold}`} hint={`${s.addedUnits} added to stock`} /> : null}
          {st.countQuantity ? <Stat label="Accessories" value={`${s.quantityAdjusted} changed`} hint={`${s.quantityCounted} counted`} /> : null}
          <Stat label="Stock value" value={money(s.valueInCents - s.valueOutCents)} hint={`−${money(s.valueOutCents)} · +${money(s.valueInCents)}`} />
        </div>
      ) : null}
      {st.lines.length > 0 ? (
        <Card>
          <CardHeader title="Differences" />
          <Table>
            <thead>
              <tr>
                <Th>What</Th>
                <Th>IMEI / serial</Th>
                <Th>Item</Th>
                <Th>The system said</Th>
                <Th className="text-right">System / counted</Th>
                <Th>Done</Th>
                <Th className="text-right">Value</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {st.lines.map((l, i) => (
                <tr key={`${l.kind}-${l.identifier ?? l.description}-${i}`}>
                  <Td>{kindLabel[l.kind]}</Td>
                  <Td className="font-mono text-xs">{l.identifier ?? "—"}</Td>
                  <Td>{l.description}</Td>
                  <Td className="text-slate-600">{l.detail ?? "—"}</Td>
                  <Td className="text-right tabular-nums">{l.kind === "QUANTITY" ? `${l.systemQty} / ${l.countedQty}` : "—"}</Td>
                  <Td>{l.actionLabel}</Td>
                  <Td className={`text-right tabular-nums ${l.valueCents < 0 ? "text-rose-700" : l.valueCents > 0 ? "text-emerald-700" : ""}`}>
                    {l.valueCents === 0 ? "—" : money(l.valueCents)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
      {st.scans.length > 0 ? (
        <details className="rounded-lg border border-slate-200 bg-white">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">All scans ({st.scans.length})</summary>
          <ScannedTable st={st} canRemove={false} onRemove={() => undefined} />
        </details>
      ) : null}
    </div>
  );
}

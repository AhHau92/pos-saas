"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  draftTotal,
  emptyTradeInDraft,
  TradeInEditor,
  tradeInPayload,
  tradeInProblem,
  type TradeInDraft,
  type TradeInRules,
} from "@/components/tradein/tradein-editor";
import { Button, buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { isValidEmail } from "@/lib/contact";
import { centsToInput, formatMoney, parseMoneyToCents } from "@/lib/money";
import { formatDate } from "@/lib/time";
import type { AvailableUnit } from "@/modules/inventory/client";
import type { ProductTypeValue, VariantSearchResult } from "@/modules/products/client";
import {
  priceLines,
  type CheckoutResult,
  type CustomerDTO,
  type LastSoldPrice,
  type PosLookupResult,
  type PosOrder,
  type PosRepair,
  type PosUnit,
  type ReceiptShare,
} from "@/modules/sales/client";
import { ExchangeDialog, type PosExchange } from "./exchange-dialog";

type PaymentMethodOption = { id: string; name: string; isCash: boolean };

type Props = {
  currency: string;
  taxName: string;
  taxRateBps: number;
  taxInclusive: boolean;
  outletLabel: string;
  paymentMethods: PaymentMethodOption[];
  /** SMTP is set up: e-receipts are emailed automatically after checkout */
  mailEnabled: boolean;
  /** The user may take the customer's old device(s) as part payment */
  canTradeIn: boolean;
  tradeInRules: TradeInRules;
  /** Open cash drawer at this outlet, e.g. "CS-2026-00001 · since 1 Dec 2026, 12:32 pm" */
  drawerLabel: string | null;
  /** Collecting a customer order (deposit): its item goes in the cart and the deposit is applied */
  order: PosOrder | null;
  /** Collecting a repair job: one "Repair service" line at the job's charge */
  repair: PosRepair | null;
  /** Staff of this outlet a line can be credited to ("Sold by"); the first is the signed-in user (default) */
  salespeople: { id: string; name: string }[];
  /** The user may exchange an item the customer brings back (needs the refund permission) */
  canExchange: boolean;
  /** Start an exchange for this receipt / IMEI ("Exchange at the POS" on a sale) */
  initialExchangeQuery: string | null;
};

type CartLine = {
  key: string;
  variantId: string;
  stockUnitId: string | null;
  identifier: string | null;
  label: string;
  sku: string;
  productType: ProductTypeValue;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  /** on-hand limit for quantity items */
  maxQuantity: number | null;
  /** The item of the order being collected: price agreed, cannot be removed */
  orderLine?: boolean;
  /** The repair job being collected: price from the job, cannot be changed */
  repairLine?: boolean;
  /** Who gets the credit for this line */
  salespersonId: string;
  /** No fixed price (product setting): the cashier types it — the line cannot be sold at 0 */
  needsPrice?: boolean;
  /** The product's price as a guide when there is no fixed price (0 = none) */
  guidePriceCents?: number;
};

type PaymentLine = {
  key: string;
  paymentMethodId: string;
  name: string;
  isCash: boolean;
  amount: string;
  reference: string;
};

type CustomerState = { id: string | null; name: string; phone: string; email: string };
type Notice = { tone: "red" | "amber" | "green"; text: string } | null;
type EmailStatus = { state: "sending" | "sent" | "failed"; to: string; error?: string } | null;
type CompletedSale = {
  id: string;
  number: string;
  changeCents: number;
  tradeIn: { id: string; number: string } | null;
  exchange: CheckoutResult["exchange"];
};

let keySeq = 0;
const nextKey = () => `line-${++keySeq}`;

export function PosTerminal({
  currency,
  taxName,
  taxRateBps,
  taxInclusive,
  outletLabel,
  paymentMethods,
  mailEnabled,
  canTradeIn,
  tradeInRules,
  drawerLabel,
  order: initialOrder,
  repair: initialRepair,
  salespeople,
  canExchange,
  initialExchangeQuery,
}: Props) {
  const money = (cents: number) => formatMoney(cents, currency);
  const me = salespeople[0]?.id ?? "";
  const chooseSeller = salespeople.length > 1;
  /** "Sold by" for new lines (and all lines when changed at the top) */
  const [soldBy, setSoldBy] = useState(me);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const latestQuery = useRef("");

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<VariantSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [order, setOrder] = useState<PosOrder | null>(initialOrder);
  const [repair, setRepair] = useState<PosRepair | null>(initialRepair);
  const [cart, setCart] = useState<CartLine[]>(() => {
    const lines: CartLine[] = [];
    if (initialOrder) {
      for (const line of initialOrder.lines) {
        lines.push({
          key: `order-${line.itemId}`,
          variantId: line.variantId,
          stockUnitId: line.stockUnitId,
          identifier: line.identifier,
          label: line.label,
          sku: line.sku,
          productType: line.productType,
          quantity: line.quantity,
          unitPriceCents: line.priceCents,
          discountCents: 0,
          maxQuantity: line.quantity,
          orderLine: true,
          salespersonId: me,
        });
      }
    }
    if (initialRepair) {
      lines.push({
        key: `repair-${initialRepair.id}`,
        variantId: initialRepair.line.variantId,
        stockUnitId: null,
        identifier: null,
        label: initialRepair.line.label,
        sku: initialRepair.line.sku,
        productType: "SERVICE",
        quantity: 1,
        unitPriceCents: initialRepair.line.priceCents,
        discountCents: 0,
        maxQuantity: 1,
        repairLine: true,
        salespersonId: me,
      });
    }
    return lines;
  });
  const [payments, setPayments] = useState<PaymentLine[]>([]);
  const [customer, setCustomer] = useState<CustomerState>(() => {
    const c = initialOrder?.customer ?? initialRepair?.customer;
    return c ? { id: c.id, name: c.name, phone: c.phone ?? "", email: c.email ?? "" } : { id: null, name: "", phone: "", email: "" };
  });
  const [customerMatches, setCustomerMatches] = useState<CustomerDTO[]>([]);
  const [notes, setNotes] = useState("");
  const [picker, setPicker] = useState<{ variant: VariantSearchResult; units: AvailableUnit[]; loading: boolean; filter: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState<CompletedSale | null>(null);
  /** Trade-in applied to this sale (part payment) */
  const [tradeIn, setTradeIn] = useState<TradeInDraft | null>(null);
  /** Copy being edited in the trade-in dialog (kept if the dialog is closed by accident) */
  const [tradeInWork, setTradeInWork] = useState<TradeInDraft | null>(null);
  const [tradeInOpen, setTradeInOpen] = useState(false);
  const [tradeInError, setTradeInError] = useState<string | null>(null);
  /** Exchange: what the customer brings back pays for this sale */
  const [exchange, setExchange] = useState<PosExchange | null>(null);
  const [exchangeOpen, setExchangeOpen] = useState(Boolean(canExchange && initialExchangeQuery?.trim()));
  /** Receipt no. / IMEI from the link, looked up once when the dialog first opens */
  const [startExchangeQuery, setStartExchangeQuery] = useState(canExchange ? initialExchangeQuery : null);
  /** How the difference is paid back when the replacement costs less */
  const [payBackMethodId, setPayBackMethodId] = useState(() => paymentMethods.find((m) => m.isCash)?.id ?? paymentMethods[0]?.id ?? "");
  /** What the latest one sold for (products without a fixed price), by variant */
  const [lastPrices, setLastPrices] = useState<Record<string, LastSoldPrice | null>>({});
  const askedLastPrice = useRef(new Set<string>());
  const [share, setShare] = useState<ReceiptShare | null>(null);
  const [emailStatus, setEmailStatus] = useState<EmailStatus>(null);
  const [emailDraft, setEmailDraft] = useState("");
  /** The sale shown in the "completed" dialog — late answers for an older sale are ignored */
  const currentSale = useRef<string | null>(null);

  const focusSearch = () => window.setTimeout(() => searchRef.current?.focus(), 0);

  // ── live search while typing (names / SKUs) ──
  useEffect(() => {
    latestQuery.current = query;
    const text = query.trim();
    if (text.length < 2) {
      setResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const found = await apiRequest<VariantSearchResult[]>(`/api/variants/search?q=${encodeURIComponent(text)}&take=12`);
        if (latestQuery.current.trim() === text) setResults(found);
      } catch {
        // ignore typeahead errors
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  // ── customer lookup by phone / name ──
  useEffect(() => {
    const text = (customer.phone || customer.name).trim();
    if (customer.id || text.length < 3) {
      setCustomerMatches([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        setCustomerMatches(await apiRequest<CustomerDTO[]>(`/api/customers?q=${encodeURIComponent(text)}`));
      } catch {
        setCustomerMatches([]);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [customer.phone, customer.name, customer.id]);

  // ── totals (same pricing code as the server) ──
  const pricing = useMemo(() => {
    try {
      return {
        totals: priceLines(
          cart.map((l) => ({ quantity: l.quantity, unitPriceCents: l.unitPriceCents, discountCents: l.discountCents })),
          taxRateBps,
          taxInclusive,
        ),
        error: null as string | null,
      };
    } catch (error) {
      return { totals: null, error: errorMessage(error) };
    }
  }, [cart, taxRateBps, taxInclusive]);

  const totalCents = pricing.totals?.totalCents ?? 0;
  // A trade-in is a part payment: GST stays on the full sale total (IRAS), the customer pays the rest.
  const tradeInCreditCents = tradeIn ? draftTotal(tradeIn) : 0;
  const depositCreditCents = order?.depositCents ?? 0;
  const tradeInTooHigh = tradeInCreditCents + depositCreditCents > totalCents;
  // Exchange: what is brought back pays for the sale; a cheaper replacement → the rest is paid back to the customer
  const exchangeCreditCents = exchange?.creditCents ?? 0;
  const beforeExchangeCents = Math.max(0, totalCents - tradeInCreditCents - depositCreditCents);
  const payBackCents = exchange ? Math.max(0, exchangeCreditCents - beforeExchangeCents) : 0;
  const dueCents = Math.max(0, beforeExchangeCents - exchangeCreditCents);
  const missingPrice = cart.some((l) => l.needsPrice && l.unitPriceCents <= 0);
  const exchangeClash = exchange ? cart.some((l) => l.stockUnitId && exchange.stockUnitIds.includes(l.stockUnitId)) : false;
  const paymentCents = payments.map((p) => parseMoneyToCents(p.amount));
  const paidCents = paymentCents.reduce<number>((s, c) => s + (c ?? 0), 0);
  const nonCashCents = payments.reduce((s, p, i) => s + (p.isCash ? 0 : (paymentCents[i] ?? 0)), 0);
  const cashCents = paidCents - nonCashCents;
  const remainingCents = Math.max(0, dueCents - paidCents);
  const changeCents = Math.max(0, paidCents - dueCents);

  let paymentError: string | null = null;
  if (paymentCents.some((c) => c === null || c <= 0)) paymentError = "Enter a valid amount for every payment";
  else if (nonCashCents > dueCents) paymentError = "Card / e-wallet payments are more than the amount due";
  else if (changeCents > 0 && changeCents >= cashCents) paymentError = "Remove the extra cash payment";

  const canComplete =
    cart.length > 0 &&
    !pricing.error &&
    !paymentError &&
    !tradeInTooHigh &&
    !missingPrice &&
    !exchangeClash &&
    (payBackCents === 0 || Boolean(payBackMethodId)) &&
    paidCents >= dueCents &&
    !submitting &&
    (dueCents > 0 || payments.length === 0);

  /** Guide for products without a fixed price: what the latest one sold for */
  function loadLastPrice(variantId: string) {
    if (askedLastPrice.current.has(variantId)) return;
    askedLastPrice.current.add(variantId);
    apiRequest<{ last: LastSoldPrice | null }>(`/api/pos/last-price?variantId=${encodeURIComponent(variantId)}`)
      .then((r) => setLastPrices((m) => ({ ...m, [variantId]: r.last })))
      .catch(() => askedLastPrice.current.delete(variantId));
  }

  // ── adding items ──
  function addUnit(unit: Pick<PosUnit, "stockUnitId" | "variantId" | "sku" | "label" | "imei" | "serialNumber" | "priceCents" | "priceAtSale">) {
    if (cart.some((l) => l.stockUnitId === unit.stockUnitId)) {
      setNotice({ tone: "amber", text: `${unit.imei ?? unit.serialNumber} is already in the cart` });
      return;
    }
    if (unit.priceAtSale) loadLastPrice(unit.variantId);
    setCart((c) => [
      ...c,
      {
        key: nextKey(),
        variantId: unit.variantId,
        stockUnitId: unit.stockUnitId,
        identifier: unit.imei ?? unit.serialNumber,
        label: unit.label,
        sku: unit.sku,
        productType: "SERIALIZED",
        quantity: 1,
        // no fixed price: the box starts empty and must be filled
        unitPriceCents: unit.priceAtSale ? 0 : unit.priceCents,
        discountCents: 0,
        maxQuantity: 1,
        salespersonId: soldBy,
        needsPrice: unit.priceAtSale,
        guidePriceCents: unit.priceAtSale ? unit.priceCents : 0,
      },
    ]);
    setNotice(null);
  }

  async function openPicker(variant: VariantSearchResult) {
    setPicker({ variant, units: [], loading: true, filter: "" });
    try {
      const units = await apiRequest<AvailableUnit[]>(`/api/inventory/units/available?variantId=${encodeURIComponent(variant.variantId)}`);
      const inCart = new Set(cart.map((l) => l.stockUnitId));
      setPicker({ variant, units: units.filter((u) => !inCart.has(u.id)), loading: false, filter: "" });
    } catch (error) {
      setPicker(null);
      setNotice({ tone: "red", text: errorMessage(error) });
    }
  }

  async function addVariant(variant: VariantSearchResult) {
    if (variant.productType === "SERIALIZED") {
      await openPicker(variant);
      return;
    }
    const existing = cart.find((l) => l.variantId === variant.variantId && !l.stockUnitId);
    const limit = variant.productType === "NON_SERIALIZED" ? (variant.onHand ?? 0) : null;
    if (limit !== null && (existing ? existing.quantity : 0) >= limit) {
      setNotice({ tone: "red", text: `${variant.label}: only ${limit} in stock at this outlet` });
      return;
    }
    if (existing) {
      setCart((c) => c.map((l) => (l.key === existing.key ? { ...l, quantity: l.quantity + 1 } : l)));
    } else {
      if (variant.priceAtSale) loadLastPrice(variant.variantId);
      setCart((c) => [
        ...c,
        {
          key: nextKey(),
          variantId: variant.variantId,
          stockUnitId: null,
          identifier: null,
          label: variant.label,
          sku: variant.sku,
          productType: variant.productType,
          quantity: 1,
          unitPriceCents: variant.priceAtSale ? 0 : variant.priceCents,
          discountCents: 0,
          maxQuantity: limit,
          salespersonId: soldBy,
          needsPrice: variant.priceAtSale,
          guidePriceCents: variant.priceAtSale ? variant.priceCents : 0,
        },
      ]);
    }
    setNotice(null);
  }

  async function onSearchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = query.trim();
    if (!text) return;
    setSearching(true);
    setNotice(null);
    try {
      const result = await apiRequest<PosLookupResult>(`/api/pos/lookup?q=${encodeURIComponent(text)}`);
      if (result.kind === "unit") {
        if (result.unit.available) {
          addUnit(result.unit);
          setQuery("");
          setResults([]);
        } else {
          setNotice({ tone: "red", text: `${result.unit.imei ?? result.unit.serialNumber}: ${result.unit.message}` });
        }
      } else if (result.kind === "variants") {
        const exact = result.variants.find((v) => v.sku.toUpperCase() === text.toUpperCase() || v.barcode === text);
        if (exact) {
          await addVariant(exact);
          setQuery("");
          setResults([]);
        } else {
          setResults(result.variants);
        }
      } else {
        setResults([]);
        setNotice({ tone: "amber", text: result.message });
      }
    } catch (error) {
      setNotice({ tone: "red", text: errorMessage(error) });
    } finally {
      setSearching(false);
      focusSearch();
    }
  }

  function updateLine(key: string, patch: Partial<CartLine>) {
    setCart((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function addPayment(method: PaymentMethodOption) {
    const due = Math.max(0, dueCents - paidCents);
    setPayments((p) => [
      ...p,
      { key: nextKey(), paymentMethodId: method.id, name: method.name, isCash: method.isCash, amount: centsToInput(due), reference: "" },
    ]);
  }

  // ── trade-in (customer's old device as part payment) ──
  function openTradeIn() {
    setTradeInError(null);
    setTradeInWork((work) => work ?? tradeIn ?? emptyTradeInDraft({ name: customer.name.trim(), phone: customer.phone.trim() }));
    setTradeInOpen(true);
  }

  function applyTradeIn() {
    if (!tradeInWork) return;
    const problem = tradeInProblem(tradeInWork, tradeInRules);
    if (problem) {
      setTradeInError(problem);
      return;
    }
    setTradeIn(tradeInWork);
    // The seller is usually the buyer: fill the customer if the cashier has not entered one
    if (!customer.id) {
      setCustomer((c) => ({
        ...c,
        name: c.name.trim() ? c.name : tradeInWork.seller.name.trim(),
        phone: c.phone.trim() ? c.phone : tradeInWork.seller.phone.trim(),
      }));
    }
    setTradeInOpen(false);
  }

  function removeTradeIn() {
    setTradeIn(null);
    setTradeInWork(null);
    setTradeInError(null);
    setTradeInOpen(false);
  }

  // ── exchange (what the customer brings back pays for this sale) ──
  function applyExchange(value: PosExchange) {
    setExchange(value);
    setExchangeOpen(false);
    setStartExchangeQuery(null);
    // the replacement goes to the same customer unless the cashier entered someone else
    const buyer = value.sale.customer;
    if (buyer && !customer.id && !customer.name.trim() && !customer.phone.trim()) {
      setCustomer({ id: buyer.id, name: buyer.name, phone: buyer.phone ?? "", email: customer.email.trim() || (buyer.email ?? "") });
    }
    setNotice(null);
    focusSearch();
  }

  function removeExchange() {
    setExchange(null);
    setExchangeOpen(false);
    setStartExchangeQuery(null);
    if (typeof window !== "undefined" && window.location.search.includes("exchange=")) window.history.replaceState(null, "", "/pos");
  }

  async function sendEmailReceipt(saleId: string, to: string, explicit: boolean) {
    setEmailStatus({ state: "sending", to });
    try {
      // explicit = typed in the "completed" dialog; otherwise the server uses the address saved with the sale
      await apiRequest(`/api/sales/${saleId}/receipt/email`, { body: explicit ? { email: to } : {} });
      if (currentSale.current === saleId) setEmailStatus({ state: "sent", to });
    } catch (error) {
      if (currentSale.current === saleId) setEmailStatus({ state: "failed", to, error: errorMessage(error) });
    }
  }

  async function loadShare(saleId: string) {
    try {
      const result = await apiRequest<ReceiptShare>(`/api/sales/${saleId}/receipt/share`);
      if (currentSale.current === saleId) setShare(result);
    } catch {
      // WhatsApp button just stays hidden
    }
  }

  async function completeSale() {
    if (!canComplete) return;
    const receiptEmail = customer.email.trim();
    if (receiptEmail && !isValidEmail(receiptEmail)) {
      setNotice({ tone: "red", text: "The customer's email address does not look right" });
      return;
    }
    if (tradeIn) {
      const problem = tradeInProblem(tradeIn, tradeInRules);
      if (problem) {
        setNotice({ tone: "red", text: `Trade-in: ${problem}` });
        return;
      }
    }
    if (payBackCents > 0) {
      const method = paymentMethods.find((m) => m.id === payBackMethodId);
      if (!window.confirm(`Pay ${money(payBackCents)} back to the customer${method ? ` by ${method.name}` : ""}?`)) return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const hasCustomer = Boolean(customer.id || customer.phone.trim() || customer.name.trim());
      const sale = await apiRequest<CheckoutResult>("/api/sales", {
        body: {
          lines: cart.map((l) => ({
            variantId: l.variantId,
            stockUnitId: l.stockUnitId,
            quantity: l.quantity,
            unitPriceCents: l.unitPriceCents,
            discountCents: l.discountCents,
            salespersonId: l.salespersonId,
          })),
          payments: payments.map((p, i) => ({
            paymentMethodId: p.paymentMethodId,
            amountCents: paymentCents[i] ?? 0,
            reference: p.reference.trim() || null,
          })),
          customer: hasCustomer
            ? { id: customer.id, name: customer.name.trim() || null, phone: customer.phone.trim() || null }
            : null,
          receiptEmail: receiptEmail || null,
          notes: notes.trim() || null,
          tradeIn: tradeIn ? tradeInPayload(tradeIn) : null,
          orderId: order?.id ?? null,
          repairId: repair?.id ?? null,
          exchange: exchange
            ? {
                saleId: exchange.sale.saleId,
                items: exchange.items,
                reason: exchange.reason || null,
                refundMethodId: payBackCents > 0 ? payBackMethodId : null,
              }
            : null,
        },
      });
      currentSale.current = sale.id;
      setShare(null);
      setEmailStatus(null);
      setEmailDraft(receiptEmail);
      setCompleted({ id: sale.id, number: sale.number, changeCents, tradeIn: sale.tradeIn, exchange: sale.exchange });
      void loadShare(sale.id);
      if (receiptEmail && mailEnabled) void sendEmailReceipt(sale.id, receiptEmail, false);
    } catch (error) {
      setNotice({ tone: "red", text: errorMessage(error) });
    } finally {
      setSubmitting(false);
    }
  }

  /** Stop collecting the order (the order stays open). */
  function dropOrder() {
    setOrder(null);
    setCart((c) => c.filter((l) => !l.orderLine));
    if (typeof window !== "undefined" && window.location.search.includes("order=")) window.history.replaceState(null, "", "/pos");
  }

  /** Stop collecting the repair (the job stays ready for pickup). */
  function dropRepair() {
    setRepair(null);
    setCart((c) => c.filter((l) => !l.repairLine));
    if (typeof window !== "undefined" && window.location.search.includes("repair=")) window.history.replaceState(null, "", "/pos");
  }

  function newSale() {
    if (order) dropOrder();
    if (repair) dropRepair();
    if (exchange || exchangeOpen) removeExchange();
    currentSale.current = null;
    setShare(null);
    setEmailStatus(null);
    setEmailDraft("");
    setCart([]);
    setSoldBy(me);
    setPayments([]);
    setCustomer({ id: null, name: "", phone: "", email: "" });
    setTradeIn(null);
    setTradeInWork(null);
    setTradeInError(null);
    setNotes("");
    setResults([]);
    setQuery("");
    setNotice(null);
    setCompleted(null);
    focusSearch();
  }

  const filteredUnits =
    picker?.units.filter((u) => {
      const f = picker.filter.trim().toUpperCase();
      return !f || (u.imei ?? "").includes(f) || (u.serialNumber ?? "").includes(f);
    }) ?? [];

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
      {/* ───────── left: search + cart ───────── */}
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <form onSubmit={onSearchSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">
                <Icon name="search" className="h-4 w-4" />
              </span>
              <input
                ref={searchRef}
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Scan IMEI / barcode, or search product name / SKU…"
                className={`${inputClass} py-3 pl-9 text-base`}
              />
            </div>
            <Button type="submit" size="lg" loading={searching}>
              Add
            </Button>
          </form>
          {notice ? (
            <div className="mt-3">
              <Alert tone={notice.tone}>{notice.text}</Alert>
            </div>
          ) : null}
          {results.length > 0 ? (
            <ul className="mt-3 max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {results.map((v) => (
                <li key={v.variantId}>
                  <button
                    type="button"
                    onClick={async () => {
                      await addVariant(v);
                      setQuery("");
                      setResults([]);
                      focusSearch();
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-indigo-50"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-900">{v.label}</div>
                      <div className="text-xs text-slate-500">
                        {v.sku}
                        {v.productType === "SERIALIZED" ? " · IMEI" : v.productType === "SERVICE" ? " · Service" : ""}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      {v.priceAtSale ? (
                        <div className="text-xs font-medium text-amber-700">Price at sale</div>
                      ) : (
                        <div className="text-sm font-semibold tabular-nums">{money(v.priceCents)}</div>
                      )}
                      {v.onHand !== null ? (
                        <div className={`text-xs ${v.onHand > 0 ? "text-emerald-600" : "text-rose-600"}`}>{v.onHand} in stock</div>
                      ) : null}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {order ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
            <span>
              Collecting {order.kind === "PREORDER" ? "pre-order" : "reservation"} <strong>{order.number}</strong> for {order.customer.name} — deposit{" "}
              {money(order.depositCents)} is taken off the total.
            </span>
            <button type="button" className="text-xs text-indigo-700 underline" onClick={dropOrder}>
              Not now
            </button>
          </div>
        ) : null}
        {repair ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <span>
              Collecting repair <strong>{repair.number}</strong> for {repair.customer.name} — give back the device after payment.
            </span>
            <button type="button" className="text-xs text-emerald-700 underline" onClick={dropRepair}>
              Not now
            </button>
          </div>
        ) : null}
        {exchange ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-900">
            <span>
              Exchange · brought back from <strong>{exchange.sale.number}</strong>: {exchange.summary} — {money(exchange.creditCents)} goes to
              the new item. {cart.length === 0 ? "Now scan the replacement." : ""}
            </span>
            <span className="flex gap-3">
              <button type="button" className="text-xs text-violet-700 underline" onClick={() => setExchangeOpen(true)}>
                Change
              </button>
              <button type="button" className="text-xs text-violet-700 underline" onClick={removeExchange}>
                Not now
              </button>
            </span>
          </div>
        ) : null}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold">Cart · {outletLabel}</h2>
            <div className="flex items-center gap-4">
              {chooseSeller ? (
                <label className="flex items-center gap-1.5 text-xs text-slate-500">
                  Sold by
                  <select
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                    value={soldBy}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSoldBy(id);
                      // one salesperson per sale is the usual case: move every line to them
                      setCart((c) => c.map((l) => ({ ...l, salespersonId: id })));
                    }}
                  >
                    {salespeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {drawerLabel ? (
                <Link href="/cash" className="flex items-center gap-1 text-xs text-slate-500 hover:text-indigo-600" title="Cash in / out, close drawer">
                  <Icon name="cash" className="h-4 w-4" /> Drawer {drawerLabel}
                </Link>
              ) : null}
              {cart.length > 0 ? (
                <button
                  type="button"
                  className="text-xs text-rose-600 hover:underline"
                  onClick={() => {
                    setCart([]);
                    if (order) dropOrder();
                    if (repair) dropRepair();
                  }}
                >
                  Clear
                </button>
              ) : null}
            </div>
          </div>
          {cart.length === 0 ? (
            <div className="px-4 py-14 text-center text-sm text-slate-500">Scan an IMEI or search for a product to start.</div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {cart.map((line, index) => {
                const priced = pricing.totals?.lines[index];
                return (
                  <li key={line.key} className="grid grid-cols-12 items-center gap-3 px-4 py-3">
                    <div className="col-span-12 min-w-0 md:col-span-5">
                      <div className="truncate text-sm font-medium text-slate-900">{line.label}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <span>{line.sku}</span>
                        {line.identifier ? <Badge tone="indigo">{line.identifier}</Badge> : null}
                      </div>
                    </div>
                    <div className="col-span-3 md:col-span-2">
                      {line.stockUnitId || line.repairLine || line.orderLine ? (
                        <div className="text-center text-sm text-slate-500">{line.quantity}</div>
                      ) : (
                        <input
                          type="number"
                          min={1}
                          max={line.maxQuantity ?? undefined}
                          value={line.quantity}
                          onChange={(e) => {
                            const n = Math.max(1, Math.floor(Number(e.target.value) || 1));
                            updateLine(line.key, { quantity: line.maxQuantity !== null ? Math.min(n, line.maxQuantity) : n });
                          }}
                          className={`${inputClass} text-center`}
                          aria-label="Quantity"
                        />
                      )}
                    </div>
                    <div className="col-span-4 md:col-span-2">
                      <MoneyInput
                        value={line.unitPriceCents}
                        onChange={(c) => updateLine(line.key, { unitPriceCents: c })}
                        ariaLabel="Unit price"
                        disabled={line.orderLine || line.repairLine}
                        blankZero={line.needsPrice}
                        placeholder={line.needsPrice ? "Enter price" : undefined}
                        invalid={Boolean(line.needsPrice && line.unitPriceCents <= 0)}
                      />
                    </div>
                    <div className="col-span-3 md:col-span-2">
                      <MoneyInput value={line.discountCents} onChange={(c) => updateLine(line.key, { discountCents: c })} ariaLabel="Discount" />
                    </div>
                    <div className="col-span-2 flex items-center justify-end gap-2 md:col-span-1">
                      <button
                        type="button"
                        onClick={() =>
                          line.orderLine ? dropOrder() : line.repairLine ? dropRepair() : setCart((c) => c.filter((l) => l.key !== line.key))
                        }
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        aria-label="Remove"
                      >
                        <Icon name="trash" className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="col-span-12 -mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        {chooseSeller && cart.length > 1 ? (
                          <label className="flex items-center gap-1">
                            by
                            <select
                              className="rounded border border-slate-200 bg-white px-1 py-0.5 text-xs text-slate-700"
                              value={line.salespersonId}
                              onChange={(e) => updateLine(line.key, { salespersonId: e.target.value })}
                              aria-label="Sold by"
                            >
                              {salespeople.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}
                        {line.needsPrice ? (
                          <PriceGuide
                            last={lastPrices[line.variantId]}
                            guideCents={line.guidePriceCents ?? 0}
                            missing={line.unitPriceCents <= 0}
                            money={money}
                            onUse={(cents) => updateLine(line.key, { unitPriceCents: cents })}
                          />
                        ) : null}
                      </div>
                      <span>
                        Line total: <span className="font-medium text-slate-800">{priced ? money(priced.totalCents) : "—"}</span>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {cart.length > 0 ? (
            <div className="border-t border-slate-100 px-4 py-2 text-[11px] uppercase tracking-wide text-slate-400">
              Columns: qty · unit price · discount
            </div>
          ) : null}
        </div>
      </div>

      {/* ───────── right: customer, totals, payment ───────── */}
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="mb-2 text-sm font-semibold">Customer (optional)</h2>
          <div className="grid grid-cols-2 gap-2">
            <input
              className={inputClass}
              placeholder="Phone"
              value={customer.phone}
              onChange={(e) => setCustomer({ ...customer, id: null, phone: e.target.value })}
            />
            <input
              className={inputClass}
              placeholder="Name"
              value={customer.name}
              onChange={(e) => setCustomer({ ...customer, id: null, name: e.target.value })}
            />
          </div>
          <input
            type="email"
            className={`${inputClass} mt-2`}
            placeholder={mailEnabled ? "Email for e-receipt (optional)" : "Email (optional)"}
            value={customer.email}
            onChange={(e) => setCustomer({ ...customer, email: e.target.value })}
            aria-label="Customer email"
          />
          {customer.id ? <p className="mt-1 text-xs text-emerald-600">Existing customer selected</p> : null}
          {customer.email.trim() && !mailEnabled ? (
            <p className="mt-1 text-xs text-amber-700">Email sending is not set up yet — the address is saved with the sale.</p>
          ) : null}
          {customerMatches.length > 0 ? (
            <ul className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
              {customerMatches.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="flex w-full justify-between px-3 py-1.5 text-left hover:bg-slate-50"
                    onClick={() => {
                      setCustomer({ id: c.id, name: c.name, phone: c.phone ?? "", email: customer.email.trim() || (c.email ?? "") });
                      setCustomerMatches([]);
                    }}
                  >
                    <span>{c.name}</span>
                    <span className="text-slate-500">{c.phone}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <dt>Subtotal</dt>
              <dd className="tabular-nums">{money(pricing.totals?.subtotalCents ?? 0)}</dd>
            </div>
            {pricing.totals && pricing.totals.discountCents > 0 ? (
              <div className="flex justify-between text-slate-600">
                <dt>Discount</dt>
                <dd className="tabular-nums">−{money(pricing.totals.discountCents)}</dd>
              </div>
            ) : null}
            {taxRateBps > 0 ? (
              <div className="flex justify-between text-slate-600">
                <dt>
                  {taxInclusive ? "Incl. " : ""}
                  {taxName} {(taxRateBps / 100).toFixed(taxRateBps % 100 === 0 ? 0 : 2)}%
                </dt>
                <dd className="tabular-nums">{money(pricing.totals?.taxCents ?? 0)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-slate-100 pt-2 text-lg font-semibold text-slate-900">
              <dt>Total</dt>
              <dd className="tabular-nums">{money(totalCents)}</dd>
            </div>
            {order && depositCreditCents > 0 ? (
              <div className="flex justify-between text-slate-600">
                <dt>Deposit · {order.number}</dt>
                <dd className="tabular-nums">−{money(depositCreditCents)}</dd>
              </div>
            ) : null}
            {tradeIn ? (
              <div className="flex justify-between text-slate-600">
                <dt>
                  Trade-in · {tradeIn.devices.length} device{tradeIn.devices.length === 1 ? "" : "s"}
                </dt>
                <dd className="tabular-nums">−{money(tradeInCreditCents)}</dd>
              </div>
            ) : null}
            {exchange ? (
              <div className="flex justify-between gap-2 text-slate-600">
                <dt className="min-w-0 truncate">
                  Exchange · {exchange.summary} ({exchange.sale.number})
                </dt>
                <dd className="tabular-nums">−{money(exchangeCreditCents)}</dd>
              </div>
            ) : null}
            {tradeIn || exchange || (order && depositCreditCents > 0) ? (
              <div className="flex justify-between text-base font-semibold text-slate-900">
                <dt>Amount due</dt>
                <dd className="tabular-nums">{money(dueCents)}</dd>
              </div>
            ) : null}
            {payBackCents > 0 ? (
              <div className="flex justify-between text-base font-semibold text-emerald-700">
                <dt>Pay back to customer</dt>
                <dd className="tabular-nums">{money(payBackCents)}</dd>
              </div>
            ) : null}
          </dl>
          {canTradeIn || canExchange ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {canTradeIn ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={cart.length === 0 || Boolean(exchange)}
                    onClick={openTradeIn}
                    title={exchange ? "Not together with an exchange — do the trade-in on its own sale" : undefined}
                  >
                    <Icon name="phone" className="h-4 w-4" /> {tradeIn ? "Edit trade-in" : "Trade-in"}
                  </Button>
                  {tradeIn ? (
                    <button type="button" className="text-xs text-rose-600 hover:underline" onClick={removeTradeIn}>
                      Remove trade-in
                    </button>
                  ) : null}
                </>
              ) : null}
              {canExchange ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={Boolean(tradeIn || order || repair)}
                  onClick={() => setExchangeOpen(true)}
                  title={
                    tradeIn || order || repair
                      ? "An exchange is done on its own sale (without a trade-in, order or repair)"
                      : "The customer brings back an item (warranty / change of mind) and takes another"
                  }
                >
                  <Icon name="transfer" className="h-4 w-4" /> {exchange ? "Edit exchange" : "Exchange"}
                </Button>
              ) : null}
            </div>
          ) : null}
          {exchangeClash ? (
            <div className="mt-2">
              <Alert tone="amber">A phone the customer brings back cannot be the replacement — remove it from the cart.</Alert>
            </div>
          ) : null}
          {tradeInTooHigh && cart.length > 0 ? (
            <div className="mt-2">
              <Alert tone="amber">
                {order && !tradeIn
                  ? "The deposit is more than this sale. Check the prices, or cancel the order and refund the difference."
                  : "The trade-in (and deposit) are worth more than this sale. Lower the trade-in price, or record it under Trade-ins → Buy a device."}
              </Alert>
            </div>
          ) : null}
          {pricing.error ? (
            <div className="mt-2">
              <Alert>{pricing.error}</Alert>
            </div>
          ) : null}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="mb-2 text-sm font-semibold">Payment</h2>
          {payBackCents > 0 ? (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <p>
                The new item costs less than what is brought back: pay <strong className="tabular-nums">{money(payBackCents)}</strong> back to
                the customer.
              </p>
              <label className="mt-2 block text-xs font-medium">
                Paid back by
                <select className={`${selectClass} mt-1`} value={payBackMethodId} onChange={(e) => setPayBackMethodId(e.target.value)}>
                  {paymentMethods.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {paymentMethods.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => addPayment(m)}
                  className="rounded-md border border-slate-200 px-2 py-2 text-sm font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-40"
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}
          {payments.length > 0 ? (
            <ul className="mt-3 space-y-2">
              {payments.map((p) => (
                <li key={p.key} className="rounded-md bg-slate-50 p-2">
                  <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600">
                    <span>{p.name}</span>
                    <button
                      type="button"
                      onClick={() => setPayments((list) => list.filter((x) => x.key !== p.key))}
                      className="text-slate-400 hover:text-rose-600"
                      aria-label="Remove payment"
                    >
                      <Icon name="x" className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      inputMode="decimal"
                      className={`${inputClass} text-right tabular-nums`}
                      value={p.amount}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) =>
                        setPayments((list) => list.map((x) => (x.key === p.key ? { ...x, amount: e.target.value } : x)))
                      }
                      aria-label={`${p.name} amount`}
                    />
                    {!p.isCash ? (
                      <input
                        className={inputClass}
                        placeholder="Ref / approval"
                        value={p.reference}
                        onChange={(e) =>
                          setPayments((list) => list.map((x) => (x.key === p.key ? { ...x, reference: e.target.value } : x)))
                        }
                      />
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}

          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between text-slate-600">
              <dt>Paid</dt>
              <dd className="tabular-nums">{money(paidCents)}</dd>
            </div>
            {remainingCents > 0 ? (
              <div className="flex justify-between font-medium text-rose-600">
                <dt>Remaining</dt>
                <dd className="tabular-nums">{money(remainingCents)}</dd>
              </div>
            ) : null}
            {changeCents > 0 ? (
              <div className="flex justify-between text-base font-semibold text-emerald-700">
                <dt>Change</dt>
                <dd className="tabular-nums">{money(changeCents)}</dd>
              </div>
            ) : null}
          </dl>
          {paymentError && payments.length > 0 ? (
            <div className="mt-2">
              <Alert tone="amber">{paymentError}</Alert>
            </div>
          ) : null}
          {payBackCents > 0 && payments.length > 0 ? (
            <div className="mt-2">
              <Alert tone="amber">Nothing is due — remove the payments above.</Alert>
            </div>
          ) : null}
          {missingPrice ? (
            <div className="mt-2">
              <Alert tone="amber">Type the price of every item marked “Enter price”.</Alert>
            </div>
          ) : null}

          <textarea
            className={`${inputClass} mt-3`}
            rows={2}
            placeholder="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <Button size="lg" variant="success" className="mt-3 w-full" disabled={!canComplete} loading={submitting} onClick={completeSale}>
            <Icon name="check" className="h-5 w-5" />{" "}
            {exchange
              ? payBackCents > 0
                ? `Complete exchange · pay back ${money(payBackCents)}`
                : `Complete exchange · ${money(dueCents)}`
              : `Complete sale · ${money(dueCents)}`}
          </Button>
        </div>
      </div>

      {/* IMEI picker */}
      <Modal open={picker !== null} title={picker ? `Choose unit · ${picker.variant.label}` : ""} onClose={() => setPicker(null)} size="lg">
        {picker?.loading ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading…</p>
        ) : picker && picker.units.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No units in stock at this outlet.</p>
        ) : picker ? (
          <div className="space-y-3">
            <input
              autoFocus
              className={inputClass}
              placeholder="Filter by IMEI / serial…"
              value={picker.filter}
              onChange={(e) => setPicker({ ...picker, filter: e.target.value })}
            />
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {filteredUnits.map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-indigo-50"
                    onClick={() => {
                      addUnit({
                        stockUnitId: u.id,
                        variantId: picker.variant.variantId,
                        sku: picker.variant.sku,
                        label: picker.variant.label,
                        imei: u.imei,
                        serialNumber: u.serialNumber,
                        priceCents: u.priceCents,
                        priceAtSale: picker.variant.priceAtSale && !u.ownPrice,
                      });
                      setPicker(null);
                      focusSearch();
                    }}
                  >
                    <div>
                      <div className="font-mono text-sm">{u.imei ?? u.serialNumber}</div>
                      <div className="text-xs text-slate-500">
                        {[u.grade ? `Grade ${u.grade}` : null, u.batteryHealth !== null ? `Battery ${u.batteryHealth}%` : null]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </div>
                    </div>
                    {picker.variant.priceAtSale && !u.ownPrice ? (
                      <div className="text-xs font-medium text-amber-700">Price at sale</div>
                    ) : (
                      <div className="text-sm font-semibold tabular-nums">{money(u.priceCents)}</div>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Modal>

      {/* Trade-in (part payment) */}
      <Modal
        open={tradeInOpen}
        title="Trade-in · customer's old device"
        onClose={() => setTradeInOpen(false)}
        size="xl"
        footer={
          <>
            {tradeIn ? (
              <Button variant="secondary" onClick={removeTradeIn}>
                Remove trade-in
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setTradeInOpen(false)}>
              Cancel
            </Button>
            <Button onClick={applyTradeIn}>
              <Icon name="check" className="h-4 w-4" /> Apply {tradeInWork ? money(draftTotal(tradeInWork)) : ""}
            </Button>
          </>
        }
      >
        {tradeInWork ? (
          <div className="space-y-3">
            {tradeInError ? <Alert>{tradeInError}</Alert> : null}
            <p className="text-xs text-slate-500">
              The trade-in value is taken off what the customer pays. {taxRateBps > 0 ? `${taxName} is still charged on the full sale price.` : ""} The
              device goes into stock at this outlet when the sale is completed.
            </p>
            <TradeInEditor value={tradeInWork} onChange={setTradeInWork} currency={currency} rules={tradeInRules} />
          </div>
        ) : null}
      </Modal>

      {/* Exchange (what the customer brings back) */}
      {exchangeOpen ? (
        <ExchangeDialog
          currency={currency}
          initialQuery={exchange ? null : startExchangeQuery}
          value={exchange}
          onApply={applyExchange}
          onRemove={removeExchange}
          onClose={() => {
            setExchangeOpen(false);
            setStartExchangeQuery(null);
          }}
        />
      ) : null}

      {/* Sale completed */}
      <Modal
        open={completed !== null}
        title={completed?.exchange ? "Exchange completed" : "Sale completed"}
        onClose={newSale}
        footer={
          <>
            <Button variant="secondary" onClick={() => completed && window.open(`/receipt/${completed.id}?print=1`, "_blank")}>
              <Icon name="printer" className="h-4 w-4" /> Print
            </Button>
            {completed?.tradeIn ? (
              <Button
                variant="secondary"
                onClick={() => completed.tradeIn && window.open(`/trade-in-slip/${completed.tradeIn.id}?print=1`, "_blank")}
              >
                <Icon name="printer" className="h-4 w-4" /> Trade-in slip
              </Button>
            ) : null}
            {share ? (
              <a href={share.whatsappUrl} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
                <Icon name="chat" className="h-4 w-4" /> WhatsApp
              </a>
            ) : null}
            <Button onClick={newSale}>New sale</Button>
          </>
        }
      >
        {completed ? (
          <div className="py-4 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <Icon name="check" className="h-6 w-6" />
            </div>
            <p className="text-sm text-slate-500">Receipt</p>
            <p className="text-lg font-semibold">{completed.number}</p>
            {completed.changeCents > 0 ? (
              <p className="mt-3 text-2xl font-bold text-emerald-700">Change {money(completed.changeCents)}</p>
            ) : null}
            {completed.tradeIn ? (
              <p className="mt-3 text-sm text-slate-600">
                Trade-in <span className="font-medium">{completed.tradeIn.number}</span> recorded — print the slip for the customer to sign.
              </p>
            ) : null}
            {completed.exchange ? (
              <>
                {completed.exchange.paidBackCents > 0 ? (
                  <p className="mt-3 text-2xl font-bold text-emerald-700">
                    Pay back {money(completed.exchange.paidBackCents)}
                    {completed.exchange.paidBackMethod ? ` · ${completed.exchange.paidBackMethod}` : ""}
                  </p>
                ) : null}
                <p className="mt-3 text-sm text-slate-600">
                  Exchange recorded: refund <span className="font-medium">{completed.exchange.refundNumber}</span> of{" "}
                  {money(completed.exchange.creditCents)} for what was brought back.
                </p>
              </>
            ) : null}

            <div className="mt-5 border-t border-slate-100 pt-4 text-left">
              {emailStatus?.state === "sending" ? (
                <p className="text-sm text-slate-600">Sending e-receipt to {emailStatus.to}…</p>
              ) : emailStatus?.state === "sent" ? (
                <p className="text-sm text-emerald-700">✓ E-receipt sent to {emailStatus.to}</p>
              ) : (
                <>
                  {emailStatus?.state === "failed" ? (
                    <p className="mb-2 text-sm text-rose-600">E-receipt not sent: {emailStatus.error}</p>
                  ) : null}
                  {mailEnabled ? (
                    <div className="flex gap-2">
                      <input
                        type="email"
                        className={inputClass}
                        placeholder="Email the receipt (optional)"
                        value={emailDraft}
                        onChange={(e) => setEmailDraft(e.target.value)}
                        aria-label="Email receipt to"
                      />
                      <Button
                        variant="secondary"
                        disabled={!isValidEmail(emailDraft.trim())}
                        onClick={() => completed && void sendEmailReceipt(completed.id, emailDraft.trim(), true)}
                      >
                        <Icon name="mail" className="h-4 w-4" /> {emailStatus?.state === "failed" ? "Retry" : "Send"}
                      </Button>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">E-receipt email is not set up yet (Settings).</p>
                  )}
                </>
              )}
              {share && !share.whatsappTo ? (
                <p className="mt-2 text-xs text-slate-500">No phone number given — WhatsApp will ask who to send the receipt to.</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

/** Products without a fixed price: what the latest one sold for (and the product's guide price). */
function PriceGuide({
  last,
  guideCents,
  missing,
  money,
  onUse,
}: {
  /** undefined = still loading */
  last: LastSoldPrice | null | undefined;
  guideCents: number;
  missing: boolean;
  money: (cents: number) => string;
  onUse: (cents: number) => void;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      {missing ? <span className="font-medium text-rose-600">Enter price</span> : null}
      {last ? (
        <span>
          Last sold {money(last.unitPriceCents)} · {formatDate(last.soldAt)} ({last.outletCode}){" "}
          <button type="button" className="text-indigo-600 hover:underline" onClick={() => onUse(last.unitPriceCents)}>
            use
          </button>
        </span>
      ) : last === null ? (
        <span>Not sold before</span>
      ) : null}
      {guideCents > 0 ? <span>· Guide {money(guideCents)}</span> : null}
    </span>
  );
}

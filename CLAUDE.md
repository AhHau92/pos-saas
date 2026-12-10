# CLAUDE.md — rules for working on this repository

Multi-tenant POS SaaS for mobile phone shops (Singapore defaults: SGD, GST 9% inclusive).
Read `docs/01-architecture.md` and `docs/03-inventory-states.md` before changing business logic.

## Stack

Next.js 16 (App Router, Turbopack) · React 19 · TypeScript strict · Tailwind CSS 4 · PostgreSQL · Prisma 7 · Zod 4.

## Commands

- `npm run dev` — dev server (needs `docker compose up -d db` and `.env`)
- `npm run typecheck` and `npm test` — run both before every commit
- `npm run setup` — first-time DB setup + demo tenant (shop code `demo`, owner@example.com / demo1234)
- `npm run prisma:generate` — after any schema change
- `npm run tenants:sync` / `npm run db:push:control` — apply schema changes (v1 uses `prisma db push`)
- `npm run inventory:check -- --tenant demo` — verify inventory invariants after touching stock code
- `npm run demo:activity` — demo shop only: ~30 days of made-up activity through the services, then backdated
  (`scripts/lib/demo-activity.ts`). When a service's input or rules change, keep this script working.

## Architecture rules (modular monolith)

1. Business logic lives in `src/modules/<module>/`. Each module exposes its API through `index.ts`.
   Other modules and server code import **only** `@/modules/<module>` (never internal files).
2. **Client components** (`"use client"`) import only `@/modules/<module>/client` (pure helpers + types).
   Never import a module's `index.ts` from client code — it pulls in Prisma.
3. Table ownership: only the owning module writes its tables (see `docs/01-architecture.md` §2.2).
   **Only `inventory` writes** `StockLevel`, `StockUnit`, `StockUnitEvent`, `InventoryMovement`, `StockAdjustment`.
   Other modules call `receiveStock` / `issueStock` / `returnStock` / `receiveTransferredStock` **inside their own
   `$transaction`**, passing `tx`, so the document and the stock change commit together.
4. Never `update` a `StockUnit.status` directly — all transitions go through `transitionUnit` (state machine in
   `src/modules/inventory/unit-state.ts`, with compare-and-set). Keep the invariants in `docs/03-inventory-states.md` §3.
5. Services receive a `ServiceContext` (`db`, `userId`, `access`, `outletId`, `outletIds`, `limits`), validate input with
   Zod (`parseInput`) and check permissions with `assertCan(ctx, "<permission>")`. Permission keys live in
   `src/lib/auth/permissions.ts` (`PERMISSION_DEFS`); roles are rows (`Role`, editable in Settings → Roles).
   Anything that changes a document of an outlet checks `assertWorksAt(ctx, outletId)` (staff work only at their
   outlets); scripts use `systemContext()`.
6. API routes (`src/app/api/**/route.ts`) are thin: `tenantRoute(async ({ req, ctx, params }) => service(ctx, await readJson(req)))`.
   Throw `AppError` subclasses from `src/lib/errors.ts`; the wrapper maps them to HTTP status codes.
7. Every page calls `requireTenantContext()` (or `requirePlatformAdmin()`) itself — layouts are not enough because
   they do not re-run on client navigation. Hide UI with `can(ctx.access, permission)`, but enforcement is in services.
   Detail pages of an outlet's document return `<NoAccess />` unless `worksAt(ctx, doc.outletId)`; lists / reports
   filter with `outletScope(ctx, param)` + `OutletFilter` (`src/lib/outlet-filter.ts`). Stock levels stay visible for all outlets.
8. `reports` is read-only and may query across tables.

## Multi-tenancy

- Control DB (`getControlDb()`, `@/generated/control/client`) is used only by `src/modules/tenant` and `src/lib/auth`.
- Tenant data is always accessed through `ctx.db` (the tenant's own database). There is no `tenantId` column —
  isolation is per database. Never cache tenant data across requests without keying by tenant.
- New tenant = `provisionTenant()` (creates DB, `prisma db push`, seeds HQ outlet, owner, payment methods).

## Conventions

- Money is **integer cents** in fields ending in `Cents`. Format with `formatMoney(cents, currency)`; parse user input
  with `parseMoneyToCents`. Never use floats for money.
- Tax: `BusinessProfile.taxRateBps` (900 = 9%) + `taxInclusive`. Pricing logic is shared by POS and server:
  `src/modules/sales/pricing.ts` (unit tested). Sale lines store snapshots (description, SKU, IMEI, price, cost).
- Dates: business timezone from `TZ` (default Asia/Singapore). Use helpers in `src/lib/time.ts`
  (`startOfDay`, `parseDateInput`, `toDateInputValue`, `formatDateTime`).
- Document numbers via `nextDocumentNumber` / `nextSaleNumber` (`src/lib/doc-number.ts`) inside the transaction.
- Receipts are documents: render them only from the sale's snapshot (`getReceiptData` / `ReceiptData` in
  `src/modules/sales/receipt.ts`; header in `Sale.receiptHeader`, plus `currency`, `taxName`). Never read live settings
  for an issued receipt. `Sale.printCount` > 0 → print "REPRINT". The header snapshot includes `outlets` (all active
  outlets when `BusinessProfile.receiptListOutlets` and 2+ outlets — `receiptOutlets`); old snapshots have none.
  A4 PDF: `receiptPdf` (`src/modules/sales/receipt-pdf.ts`) on `src/lib/pdf.ts` (own writer, no dependency, standard
  Helvetica — WinAnsi only); served at `/api/sales/[id]/receipt/pdf` (staff) and `/r/<shop>/<token>/pdf` (customer),
  attached to the e-receipt email. Customer phone masked in every PDF.
- Login lock (`src/lib/rate-limit.ts`): sign-ins run inside `withLoginLock(key, …)` — 5 wrong passwords (`WrongCredentialsError`)
  in 15 minutes lock that login (shop + login ID / platform email) for 15 minutes from any IP; plus the per-IP `rateLimit`.
  In memory per process. Throw `WrongCredentialsError` only for wrong shop / login / password, never for other refusals.
- Email: `src/lib/mail.ts` (nodemailer, SMTP from `SMTP_*` env). Never commit or log SMTP passwords. Public e-receipt page
  `/r/<shop>/<token>` is the only business page without login — keep it read-only and mask phone numbers.
- Transfers can be received in parts (`receivedQuantity`); items that never arrive are settled by a manager
  (`resolveTransfer`: LOST → write-off, RETURN → back to the sender). `IN_TRANSIT` units are changed only by the
  transfers module, never by adjustments.
- IMEI input: `parseIdentifierInput` (newline / comma / space separated). Grades come from `UNIT_GRADES` only.
- Tax is per outlet: `getOutletTax(db, outletId, profile)` / `effectiveTax` (`src/modules/outlets/tax.ts`). An outlet may
  belong to a `Company` (GST-registered or not); without one it uses `BusinessProfile`. Never read `profile.taxRateBps`
  directly for a sale.
- Trade-ins (`src/modules/sales/tradein*.ts`): one `TradeIn` document for both buy-backs (`PAYOUT`) and trade-in credit
  in a sale (`SALE_CREDIT`). In a sale the credit is a `Payment` with the system `isTradeIn` method — never a discount
  (GST stays on the full price). Devices go into stock with `receiveStock(movementType: "TRADE_IN")`. Full seller ID
  numbers are shown only with `tradeins.viewIdentity`; otherwise use `maskIdNumber`.
- Cash drawer (`src/modules/sales/cash*.ts`, owned by sales): `CashSession` per outlet (open → close, one open per
  outlet via `openOutletId` unique). Anything that moves cash at an outlet (sale, cash refund, cash buy-back, cash
  in/out) gets its session with `cashSessionFor(tx, outletId, …)` / `lockOpenCashSession` inside its own transaction
  (FOR SHARE lock) and stores `cashSessionId`. Expected cash = `expectedCash(totals)`. Closed sessions are snapshots —
  never recompute or edit them. Blind count: hide expected cash of an OPEN drawer unless `cash.viewExpected` or the
  setting is off.
  Closing = end-of-day settlement: every non-cash method (`settleAtClose`, or used today) gets the terminal / bank total
  (`settlementLinesFor` = sales + deposits − refunds in the session), stored as `CashSettlementLine` snapshots. Shop
  expenses are not a plain Cash out: they go through Expenses.
- Expenses (`src/modules/expenses`, EXP-): category + method; cash ones come out of the outlet's open drawer in the same
  transaction (`takeCashForExpenseTx`), void puts it back only while that drawer is open (`putBackExpenseCashTx`).
  Receipt photos are resized in the browser, uploaded as octet-stream, checked by their bytes (JPEG / PNG / WebP only),
  stored in `ExpenseReceipt.data` and served only to staff of the expense's outlet.
- Company invoices / B2B (`src/modules/sales/invoices*.ts`, INV- / PR-): an invoice is a `Sale` with `kind: INVOICE` for a
  `Customer` with `isBusiness` (company details snapshot in `billTo`, `dueDate`, `zeroRated` for exports). What is not paid
  at once is a `Payment` with the system `isCredit` method ("On account"): `creditCents` = `balanceCents`. Payments
  received later are `CustomerPayment`s spread over invoices with `PaymentAllocation`s (`allocateCustomerPayment`, lock the
  `Customer` row); cash ones go into the drawer (`cashInvoicePaymentsCents`). Credit notes are refunds of the invoice paid
  with the `isCredit` method (only up to `balanceCents`). Invariant (inventory:check): balance = credit − allocations −
  credit notes. The `isCredit` method is never a tender at the POS / trade-ins / expenses. Permissions `invoices.view` /
  `invoices.manage`; due date = last day to pay (overdue from the next day).
- Inter-company invoices (`src/modules/transfers/intercompany*.ts`, ICI-): after a transfer between outlets of different
  companies is RECEIVED / CLOSED, the sender's company invoices the receiver for the TRANSFER_IN movements at cost; GST is
  chosen per invoice (only if the seller is GST-registered); one live invoice per transfer (void → reissue). Documents
  only — no payment tracking.
- New permissions for shops that already exist: give the `PERMISSION_DEFS` entry a `like` (similar old permission);
  `grantNewPermissions` (tenants:sync) adds it once per role and records it in `Role.knownPermissions`.
- Excel import (`src/modules/imports`): check first (nothing saved), then the same file is checked again inside ONE
  transaction and saved all-or-nothing; existing rows are skipped, never updated. Writes go through the owning modules'
  tx functions (`createProductTx`, `addVariantsTx`, `createAdjustmentDocument` + `receiveStock`, `insertCustomerTx`).
  Spreadsheets: `src/lib/xlsx.ts` (no dependency) — `buildXlsx` for downloads, `readSpreadsheet` for uploads.
- Reports (`src/modules/reports`): revenue excl. GST − `SaleItem.unitCostCents`; refunds count on their own day/outlet.
- Unit statuses: only `IN_STOCK` sells / transfers. `RESERVED` (customer order), `IN_REPAIR`, `ON_HOLD` are off sale with
  `statusNote`; change them only with `setUnitStatus` (writes HOLD/RELEASE movements). `RESERVED` is changed only by orders.
- Customer orders (`src/modules/sales/orders*.ts`) are two separate things with their own pages, numbers and menu counts:
  `kind` RESERVE (/reservations, RSV-: items in stock — reserved units, quantity products held with `holdStock`) and
  PREORDER (/pre-orders, PRE-: models not in stock — `assignOrderItem` reserves / holds them when they arrive). Never mix
  them in one order. Each has one or more `CustomerOrderItem`s; `holdStock` / `releaseStock` = HOLD / RELEASE. Deposits are
  `OrderPayment`s with their GST share (`depositTax`), in the cash drawer when cash; collecting at the POS passes `orderId`
  to checkout, which releases every item and adds a payment with the system `isDeposit` method. Cancel = manager decides
  the refund; the rest is `forfeitedCents`. `changeOrder` adds / removes / re-prices items with the deposits kept and
  logs an `OrderChange`. Don't label prices "incl. GST" — show tax only where the outlet charges it.
- Supplier returns (`src/modules/purchasing/supplier-returns*.ts`, SR-): goods leave stock with `returnToSupplier` (IMEI →
  `RETURNED`, only IN_STOCK lowers the level; quantity items unless `fromStock` false). An IMEI goes back only to the supplier
  of its goods receipt. Settle per line: CREDIT (stays out), REPLACEMENT (`receiveStock(movementType: "SUPPLIER_REPLACEMENT")`
  at the returned item's cost), REJECTED / cancel (`undoReturnToSupplier`: back to the status + note it had). `RETURNED` is
  changed only by supplier returns; a credited unit can be re-acquired later.
- "Sold by": `SaleItem.salespersonId` (default the cashier); checkout accepts only active staff of the outlet
  (`listSalespeople`). Reports → By staff count per line salesperson (refunds come off that person).
- Model / condition change: adjustment kind `CHANGE_SKU` → `changeUnitVariant` (IMEI units only, same outlet, not RESERVED /
  SOLD / IN_TRANSIT / RETURNED); SKU_CHANGE movements −1 / +1 at the unit's cost when IN_STOCK; history stays with the unit.
- Schema changes that need data fixes: add an idempotent step to `scripts/lib/data-migrations.ts` (run by tenants:sync).
- Repair jobs (`src/modules/sales/repairs*.ts`): the customer's device is NOT stock. Charges are `RepairLine`s; a
  `PART_STOCK` line is deducted with `issueStock(movementType: "REPAIR_PART")` when added and returned with
  `returnStock(movementType: "REPAIR_PART_RETURN")` when removed. Paid at the POS with `repairId`: one line of the system
  product `SVC-REPAIR` (`Product.isSystem`, never sold otherwise) whose cost = parts + outside repairer cost.
- Brands / categories (`src/modules/products/catalog*.ts`): one list each (Products → Brands / Categories). Products point
  to them by id — never copy the name onto a product. Names are unique ignoring case / extra spaces; rename, merge
  (moves products, deletes the duplicate) and delete-if-unused go through `catalog.service`; imports use
  `findOrCreateCatalogEntry`.
- Users (`src/modules/users`, owner only): login ID `username` (or email), a `Role` (Owner = everything, cannot change;
  owner-only permissions are never given to other roles), outlets via `UserOutlet` or `allOutlets`. Role and outlets are
  read on every request (`loadUserAccess`), so changes apply on the next page.
- Stocktake (`src/modules/inventory/stocktake*.ts`, ST-, owned by inventory): one COUNTING per outlet (`countingOutletId`
  unique). Counters (`inventory.count`) scan blind (no expected / missing / system qty); `completeStocktake`
  (`inventory.adjust`) applies every decision in ONE transaction as one ADJ document (reason STOCK_COUNT) and stores
  `StocktakeLine` snapshots. Accessory difference = counted − system qty at the moment of counting (`systemQty`).
- Warranty (`src/modules/sales/warranty.ts`): days from `BusinessProfile.warranty*Days` by condition, overridden by
  `Product.warrantyDays` (0 = none, services none); snapshot on `SaleItem.warrantyDays` / `warrantyUntil` at checkout /
  invoice — never recompute an issued sale's warranty from settings.
- Exchange (`src/modules/sales/exchange*.ts`): done in checkout (`exchange` input) — the old sale gets a `Refund` with
  `exchangeCents` (part used) and `exchangeSaleId`; the new sale gets a `Payment` with the system `isExchange` method
  (never a tender at the POS / trade-ins / expenses / settlement). Only `total − exchangeCents` is real money back
  (cash drawer, reports). Needs `sales.refund`; not with trade-in / order / repair; RETAIL sales only.
- Price at sale: `Product.priceAtSale` → the POS / orders / invoices start with an empty price and refuse 0
  (a unit with its own `priceCents` keeps it). `lastSoldPrice` is only a guide.
- Change cost (IMEI page → `changePhoneCost` in `src/modules/costs`, `inventory.adjust` + `reports.view`): FROM_NOW = inventory's
  `changeUnitCost` (only `COST_CHANGEABLE` units; `setUnitCost` writes a same-status `StockUnitEvent` without amounts and a
  `COST_CHANGE` movement, quantity 0); FROM_START = "typed wrong" for any status (also sold) through the costs engine.
- Costs in searches / lookups (`/api/variants/search`, IMEI lookup, units list / available, invoice lookup) go only to
  `canSeeCosts` (reports, purchasing, adjustments, repair costs — `src/lib/auth/permissions.ts`); everyone else gets 0
  (`withoutCosts`). Any new endpoint that returns costs does the same; screens still decide what they show.
- Product page costs (only with `reports.view`; the form gets no costs otherwise): Purchase history = goods receipt lines
  (`listPurchaseHistory`, purchasing; corrected cost + "came in at") + stock-in adjustments (`listStockInHistory`, costs).
  A quantity item that has had stock: its average cost changes only via `changeAverageCost` (costs; `inventory.adjust` +
  `reports.view`; ADJ COST_CHANGE + `setAverageCost` ledger line with the reason) — `updateProduct` refuses it. Phones: the
  variant's cost is only the usual cost (PO pre-fill); each IMEI has its own.
- Costs module (`src/modules/costs`, owns `CostCorrection`): the correction engine (`planUnits` / `applyUnits`,
  `planQuantity` / `applyQuantity`) used by invoice costs, `changePhoneCost` and `correctAdjustmentCosts` (lines of a
  stock-in ADJ = variant + the cost it came in with, `stockInLines`). It writes only through inventory / sales / transfers tx
  functions. Never rewrite ledger history: the ADJ / GRN / sale / transfer lines carry the corrected costs.
- Invoice costs (`src/modules/purchasing/invoice-costs.service.ts`, `purchasing.manage` + `reports.view`): goods often come
  before the supplier's invoice (received at cost 0 — the receive / PO forms warn). `enterInvoiceCosts` (with `check` first)
  corrects everything that still carries the GRN line's old cost: IMEI units in any status (`correctDeliveryUnitCosts`), sale
  lines of sold ones (`correctSoldUnitCosts`, sales), transfer lines (`correctTransferredUnitCosts`, transfers — inter-company
  invoices use the transfer line cost for IMEI units; live ones are listed to void and reissue); quantity items: only the
  part estimated still in stock (`deliveryInStock`, FIFO) re-values the average (`setAverageCost`). One ADJ document +
  `GoodsReceiptCostChange` history rows.
- This is a SaaS for many phone shops: shop-specific rules are settings with sensible Singapore defaults, not code.
- Prisma 7: import the client and types from `@/generated/tenant/client`, enums from `@/generated/tenant/enums`.
  Clients use the `@prisma/adapter-pg` driver adapter. Generated code is in `src/generated/` (git-ignored).
- Next.js 16: `params` and `searchParams` are Promises (`await` them); type page `searchParams` as `SearchParams`
  from `src/lib/page.ts`. No middleware/proxy is used.
- Tailwind v4: always give borders an explicit colour (`border border-slate-200`); buttons get `cursor: pointer`
  from `globals.css`. Reuse components in `src/components/ui`.
- UI text is English (Singapore retail staff); docs are Chinese.

## When changing the schema

Edit `prisma/tenant/schema.prisma` (business) or `prisma/control/schema.prisma` (SaaS), run `npm run prisma:generate`,
then `npm run tenants:sync` / `npm run db:push:control`. Update `docs/02-database-erd.md` when tables change.
`tenants:sync` confirms a push whose only Prisma warning is "a unique constraint will be added" (cannot delete data);
any other data-loss warning stops it — never tell the user to add `--accept-data-loss` without reading the warnings.
Before production, switch to `prisma migrate` (see `docs/05-roadmap.md`).

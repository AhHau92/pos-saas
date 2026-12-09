export { checkout, backfillSalespeople } from "./checkout.service";
export { refundSale } from "./refund.service";
export { soldUnitCostLines, correctSoldUnitCosts } from "./cost-corrections";
export { findExchangeSale, getUnitWarranty, type ExchangeSaleView, type ExchangeLine, type UnitWarranty } from "./exchange.queries";
export type { CheckoutResult } from "./checkout.service";
export * from "./warranty";
export {
  listPaymentMethods,
  createPaymentMethod,
  updatePaymentMethod,
  seedDefaultPaymentMethods,
  DEFAULT_PAYMENT_METHODS,
  type PaymentMethodDTO,
} from "./payment-methods.service";
export { searchCustomers, createCustomer, updateCustomer, normalizePhone, insertCustomerTx, type CustomerDTO } from "./customers.service";
export { listCustomers, getCustomerDetail, type CustomerListItem, type CustomerDetail } from "./customers.queries";
export { posLookup, type PosLookupResult, type PosUnit } from "./pos-lookup";
export {
  listSales,
  getSaleDetail,
  getSaleOutletId,
  type SaleListItem,
  type SaleDetail,
  type SaleStatusValue, lastSoldPrice, type LastSoldPrice } from "./sales.queries";
export {
  priceLines,
  allocatePayments,
  refundAmountForLine,
  lineTax,
  type PricingLine,
  type PricedLine,
  type SaleTotals,
} from "./pricing";
// Receipts (printed, e-receipt page, email, WhatsApp)
export {
  buildReceiptHeader,
  parseReceiptHeader,
  receiptOutlets,
  addressOneLine,
  receiptTitle,
  receiptText,
  formatTaxRate,
  maskPhone,
  maskEmail,
  type ReceiptHeader,
  type ReceiptOutlet,
  type ReceiptData,
} from "./receipt";
export { getReceiptData, getReceiptDataByToken } from "./receipt.queries";
export { receiptPdf, receiptPdfFileName } from "./receipt-pdf";
export {
  ensureReceiptToken,
  recordReceiptPrint,
  getReceiptShare,
  getReceiptPdf,
  emailReceipt,
  type ReceiptShare,
} from "./receipt.service";
export { receiptEmailHtml, receiptEmailText, receiptEmailSubject } from "./receipt-email";
// Trade-ins (buy-back and trade-in towards a sale)
export { createBuyBack, lookupTradeInDevice, recordTradeIn, tradeInInputSchema, type TradeInDeviceLookup } from "./tradein.service";
export { listTradeIns, getTradeInDetail, type TradeInListItem, type TradeInListOptions, type TradeInDetail } from "./tradein.queries";
export {
  SELLER_ID_TYPES,
  SELLER_ID_LABELS,
  TRADE_IN_CHECKS,
  maskIdNumber,
  sellerDeclaration,
  tradeInTotal,
  type SellerIdType,
  type TradeInChecklist,
} from "./tradein";
export { ensureTradeInPaymentMethod } from "./payment-methods.service";
// Cash drawer (open → cash in / out → blind close)
export {
  openCashDrawer,
  recordCashMovement,
  closeCashDrawer,
  cashSessionFor,
  settlementLinesFor,
  takeCashForExpenseTx,
  putBackExpenseCashTx,
  type CashCloseResult,
} from "./cash.service";
export {
  getCashDrawer,
  listCashSessions,
  getCashSessionDetail,
  listDrawerStatus,
  getEndOfDay,
  type EndOfDayOutlet,
  type CashDrawerState,
  type OpenCashSession,
  type CashMovementView,
  type CashSessionListItem,
  type CashSessionDetail,
  type DrawerStatus,
} from "./cash.queries";
export {
  CASH_IN_CATEGORIES,
  CASH_OUT_CATEGORIES,
  CASH_CATEGORY_LABELS,
  denominationsFor,
  denominationLabel,
  denominationTotal,
  expectedCash,
  differenceLabel,
  settlementDifference,
  type SettlementLine,
  type CashTotals,
  type CashMovementType,
} from "./cash";
// Customer orders: deposits / reservations
export { createOrder, addOrderDeposit, assignOrderItem, changeOrder, cancelOrder, backfillOrderItems, classifyOrderKinds } from "./orders.service";
export {
  listOrders,
  getOrderDetail,
  getOrderForPos,
  getOpenOrderSummary,
  getOpenOrderCounts,
  findOrderKind,
  type OrderListItem,
  type OrderDetail,
  type OrderItemView,
  type PosOrder,
  type PosOrderLine,
  type OpenOrderSummary,
} from "./orders.queries";
export {
  ORDER_STATUS_LABELS,
  ORDER_KIND_LABELS,
  ORDER_KIND_PLURAL,
  ORDER_KIND_PATHS,
  orderHref,
  depositTax,
  netDeposit,
  overdueDays,
  orderTotal,
  orderSummary,
  orderItemReady,
  type OrderStatusValue,
  type OrderKindValue,
  type OrderItemValue,
} from "./orders";
// Repair jobs (intake → quote → repair in-house / outside → ready → collect at the POS)
export {
  createRepairJob,
  updateRepairDetails,
  changeRepairStatus,
  addRepairNote,
  addRepairLine,
  removeRepairLine,
  handBackRepair,
  cancelRepair,
  REPAIR_SERVICE_SKU,
} from "./repairs.service";
export {
  listRepairs,
  getRepairDetail,
  getRepairForPos,
  getRepairSummary,
  type RepairListFilter,
  type RepairListItem,
  type RepairDetail,
  type RepairLineView,
  type PosRepair,
  type RepairSummary,
} from "./repairs.queries";
export {
  REPAIR_STATUS_LABELS,
  REPAIR_ACTIVE,
  REPAIR_TRANSITIONS,
  REPAIR_CONDITION_CHECKS,
  REPAIR_CONDITION_VALUE_LABELS,
  REPAIR_LINE_KIND_LABELS,
  DEFAULT_REPAIR_TERMS,
  canMoveRepair,
  readRepairCondition,
  repairTotals,
  repairMessage,
  repairLineDescription,
  daysSince,
  type RepairStatusValue,
  type RepairCondition,
  type RepairConditionKey,
  type RepairConditionValue,
  type RepairLineKindValue,
} from "./repairs";
// B2B invoices (company customers, on account, payments received)
export {
  saveCompanyCustomer,
  createInvoice,
  receiveCustomerPayment,
  voidCustomerPayment,
  lookupInvoiceUnits,
} from "./invoices.service";
export {
  listCompanyCustomers,
  getCompanyCustomer,
  listInvoices,
  getReceivables,
  getCustomerStatement,
  getInvoiceInfo,
  getCustomerPaymentDetail,
  lastInvoiceOutletId,
  findCreditPaymentMethod,
  getInvoiceDocument,
  getCreditNoteDocument,
  type InvoiceDocument,
  type CreditNoteDocument,
  type CompanyCustomer,
  type InvoiceListItem,
  type InvoiceFilter,
  type ReceivablesRow,
  type StatementEntry,
  type InvoiceInfo,
  type CustomerPaymentDetail,
} from "./invoices.queries";
export * from "./invoices";
export { ensureCreditPaymentMethod, ensureExchangePaymentMethod, EXCHANGE_METHOD_NAME } from "./payment-methods.service";

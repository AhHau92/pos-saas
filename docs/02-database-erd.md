# 02 · 数据库 ERD（实体关系图）

> 真正的定义以 `prisma/control/schema.prisma` 和 `prisma/tenant/schema.prisma` 为准，本文件是给人看的说明。
> GitHub 会自动把下面的 Mermaid 代码渲染成图。

## 1. Control DB（SaaS 平台库）

```mermaid
erDiagram
    PLAN ||--o{ SUBSCRIPTION : "used by"
    TENANT ||--o{ SUBSCRIPTION : "has"

    PLAN {
        string id PK
        string code UK "STARTER / GROWTH / ENTERPRISE"
        string name
        int priceCents
        int maxOutlets
        int maxUsers
    }
    TENANT {
        string id PK
        string slug UK "店铺代码, 登录用"
        string name
        enum status "PROVISIONING / ACTIVE / SUSPENDED / FAILED"
        string dbName UK "pos_t_slug"
        string ownerEmail
    }
    SUBSCRIPTION {
        string id PK
        string tenantId FK
        string planId FK
        enum status "TRIALING / ACTIVE / PAST_DUE / CANCELLED"
        datetime currentPeriodEnd
    }
    PLATFORM_ADMIN {
        string id PK
        string email UK
        string passwordHash
    }
```

## 2. Tenant DB（每家客户一个）

### 2.1 总览

```mermaid
erDiagram
    COMPANY |o--o{ OUTLET : "legal entity / GST"
    OUTLET ||--o{ USER : "default outlet"
    OUTLET ||--o{ STOCK_LEVEL : ""
    OUTLET ||--o{ STOCK_UNIT : "located at"
    PRODUCT ||--|{ PRODUCT_VARIANT : "has SKUs"
    PRODUCT_VARIANT ||--o{ STOCK_LEVEL : ""
    PRODUCT_VARIANT ||--o{ STOCK_UNIT : "IMEI units"
    PRODUCT_VARIANT ||--o{ INVENTORY_MOVEMENT : "ledger"
    STOCK_UNIT ||--o{ STOCK_UNIT_EVENT : "history"
    SUPPLIER ||--o{ PURCHASE_ORDER : ""
    PURCHASE_ORDER ||--|{ PURCHASE_ORDER_ITEM : ""
    PURCHASE_ORDER ||--o{ GOODS_RECEIPT : "received by"
    GOODS_RECEIPT ||--|{ GOODS_RECEIPT_ITEM : ""
    GOODS_RECEIPT_ITEM ||--o{ STOCK_UNIT : "creates"
    STOCK_TRANSFER ||--|{ STOCK_TRANSFER_ITEM : ""
    STOCK_TRANSFER_ITEM }o--o| STOCK_UNIT : "IMEI"
    SALE ||--|{ SALE_ITEM : ""
    SALE ||--|{ PAYMENT : ""
    SALE ||--o{ REFUND : ""
    REFUND ||--|{ REFUND_ITEM : ""
    SALE_ITEM }o--o| STOCK_UNIT : "IMEI sold"
    SALE ||--o{ RECEIPT_EMAIL : "e-receipt log"
    CUSTOMER ||--o{ SALE : ""
    PAYMENT_METHOD ||--o{ PAYMENT : ""
    TRADE_IN ||--|{ TRADE_IN_ITEM : ""
    TRADE_IN_ITEM }o--|| STOCK_UNIT : "IMEI bought in"
    TRADE_IN |o--o| SALE : "trade-in credit"
    CUSTOMER ||--o{ CUSTOMER_PAYMENT : "company pays invoices"
    CUSTOMER_PAYMENT ||--|{ PAYMENT_ALLOCATION : ""
    PAYMENT_ALLOCATION }o--|| SALE : "invoice"
    STOCK_TRANSFER ||--o{ INTERCOMPANY_INVOICE : "between companies"
    STOCKTAKE ||--o{ STOCKTAKE_SCAN : "scanned"
    STOCKTAKE ||--o| STOCK_ADJUSTMENT : "differences"
    REFUND |o--o| SALE : "exchange: new sale"
```

### 2.2 ① 商品 Product Management

一个 **Product** = 一个型号（例：iPhone 16 Pro）；一个 **ProductVariant** = 一个 SKU（型号 + 颜色 + 容量 + 成色）。

```mermaid
erDiagram
    BRAND ||--o{ PRODUCT : "商品用 id 指向（改名全部跟着变）"
    CATEGORY ||--o{ PRODUCT : "商品用 id 指向"
    PRODUCT ||--|{ PRODUCT_VARIANT : ""

    PRODUCT {
        string id PK
        string name "iPhone 16 Pro"
        enum type "SERIALIZED / NON_SERIALIZED / SERVICE"
        string brandId FK
        string categoryId FK
        int warrantyDays "保修天数（空 = 店的预设，0 = 不保修）"
        bool priceAtSale "卖的时候才定价（价钱只是参考）"
        bool isActive
    }
    PRODUCT_VARIANT {
        string id PK
        string productId FK
        string sku UK "APPLE-IPHONE16PRO-256-BLK-NEW"
        string barcode UK
        string color "Black Titanium"
        string storage "256GB"
        string ram "8GB (Android)"
        enum condition "NEW / USED / REFURBISHED"
        int priceCents "零售价"
        int costCents "平均成本"
        int minStock "低库存提醒"
    }
```

| Product.type | 例子 | 库存方式 |
| --- | --- | --- |
| `SERIALIZED` | 手机、平板、手表、笔电 | 每台一条 `StockUnit`（IMEI / 序列号） |
| `NON_SERIALIZED` | 手机壳、保护贴、充电器 | 只记数量（`StockLevel`） |
| `SERVICE` | 贴膜服务费、维修工钱 | 不管库存 |

### 2.3 ② 库存 Inventory Management

```mermaid
erDiagram
    OUTLET ||--o{ STOCK_LEVEL : ""
    PRODUCT_VARIANT ||--o{ STOCK_LEVEL : ""
    STOCK_UNIT ||--o{ STOCK_UNIT_EVENT : ""
    STOCK_UNIT ||--o{ INVENTORY_MOVEMENT : ""
    STOCK_ADJUSTMENT ||..o{ INVENTORY_MOVEMENT : "refType=ADJUSTMENT"

    STOCK_LEVEL {
        string outletId FK "UK(outletId, variantId)"
        string variantId FK
        int quantity "可售在库数量"
    }
    STOCK_UNIT {
        string id PK
        string variantId FK
        string outletId FK "当前所在门店"
        enum status "IN_STOCK / IN_TRANSIT / SOLD / DEFECTIVE / WRITTEN_OFF / RESERVED / IN_REPAIR / ON_HOLD / RETURNED"
        string imei UK
        string imei2
        string serialNumber UK
        int costCents "这一台的进货成本"
        int priceCents "单台售价(二手机可选)"
        string grade "二手成色 A/B/C"
        int batteryHealth "电池健康 %"
    }
    STOCK_UNIT_EVENT {
        string stockUnitId FK
        enum fromStatus
        enum toStatus
        string outletId
        enum refType "GOODS_RECEIPT / SALE / REFUND / TRANSFER / ADJUSTMENT"
        string refNo
        string userId
        datetime createdAt
    }
    INVENTORY_MOVEMENT {
        string outletId FK
        string variantId FK
        string stockUnitId FK "IMEI 商品才有"
        enum type "见 03 文件"
        int quantity "+入 / -出"
        int balanceAfter "该门店结存"
        int unitCostCents
        enum refType
        string refNo
        datetime createdAt
    }
    STOCK_ADJUSTMENT {
        string id PK
        string number UK "ADJ-2026-00001"
        string outletId FK
        enum reason "OPENING_STOCK / STOCK_COUNT / DAMAGED / LOST / FOUND / REPAIRED / REPAIR / HOLD / SKU_CHANGE / COST_CHANGE / OTHER"
    }
```

**盘点（Stocktake，见 04 §22）**——只有 inventory 模块写这几张表。

```mermaid
erDiagram
    STOCKTAKE ||--o{ STOCKTAKE_SCAN : "扫到的 IMEI"
    STOCKTAKE ||--o{ STOCKTAKE_COUNT : "配件数量"
    STOCKTAKE ||--o{ STOCKTAKE_LINE : "完成时的结果"
    STOCKTAKE |o--o| STOCK_ADJUSTMENT : "差异 = 一张调整单"

    STOCKTAKE {
        string number UK "ST-2026-00001"
        string outletId FK
        string countingOutletId UK "进行中 = outletId（一间店同时一个），完成 / 取消 = null"
        enum status "COUNTING / COMPLETED / CANCELLED"
        bool countSerialized "点 IMEI 商品"
        bool countQuantity "点配件"
        string categoryId "范围（可选）"
        string brandId "范围（可选）"
        string scopeLabel "Everything · Apple …"
        string adjustmentId UK "完成时的调整单"
        json summary "完成时的统计（快照）"
    }
    STOCKTAKE_SCAN {
        string stocktakeId FK "UK(stocktakeId, identifier) / UK(stocktakeId, stockUnitId)"
        string identifier "扫到的 IMEI / 序号"
        string stockUnitId FK "系统里有这台才有"
        string result "COUNTED / NOT_IN_SYSTEM / OTHER_OUTLET / SOLD / WRITTEN_OFF …（扫的那一刻）"
        string scannedById FK
    }
    STOCKTAKE_COUNT {
        string stocktakeId FK "UK(stocktakeId, variantId)"
        string variantId FK
        int countedQty "点到的数量"
        int systemQty "输入那一刻的系统数量"
    }
    STOCKTAKE_LINE {
        enum kind "MISSING / EXTRA / QUANTITY"
        string stockUnitId
        string identifier
        string variantId
        string description "快照"
        int systemQty
        int countedQty
        string action "WRITTEN_OFF / ON_HOLD / KEPT / ADDED / ADDED_BACK / ADJUSTED / NONE"
        int valueCents "成本金额（− 少 / + 多）"
    }
```

- **StockLevel**：每个门店 × 每个 SKU 一行，是"各门店库存"的快速查询表。
- **StockUnit**：一台手机一行（IMEI 唯一）。卖掉后**不删除**，状态变 `SOLD`，以后可查完整生命周期（保修、回收都用得到）。
- **InventoryMovement**：库存流水（只增不改），任何数量变化都有一条记录。
- **StockUnitEvent**：IMEI 状态变化记录（包括不影响数量的变化，例如"退款故障机 SOLD → DEFECTIVE"）。

### 2.4 ③ 采购 Purchase Management

```mermaid
erDiagram
    SUPPLIER ||--o{ PURCHASE_ORDER : ""
    PURCHASE_ORDER ||--|{ PURCHASE_ORDER_ITEM : ""
    PURCHASE_ORDER ||--o{ GOODS_RECEIPT : ""
    GOODS_RECEIPT ||--|{ GOODS_RECEIPT_ITEM : ""
    PURCHASE_ORDER_ITEM ||--o{ GOODS_RECEIPT_ITEM : ""
    GOODS_RECEIPT_ITEM ||--o{ STOCK_UNIT : "IMEI 入库"
    GOODS_RECEIPT ||--o{ GOODS_RECEIPT_COST_CHANGE : "补发票成本"
    GOODS_RECEIPT_ITEM ||--o{ GOODS_RECEIPT_COST_CHANGE : ""

    PURCHASE_ORDER {
        string number UK "PO-2026-00001"
        string supplierId FK
        string outletId FK "收货门店"
        enum status "DRAFT / ORDERED / PARTIALLY_RECEIVED / RECEIVED / CANCELLED"
        int totalCents
    }
    PURCHASE_ORDER_ITEM {
        string variantId FK
        int quantity
        int receivedQuantity
        int unitCostCents
    }
    GOODS_RECEIPT {
        string number UK "GRN-2026-00001"
        string purchaseOrderId FK
        string outletId FK
        datetime receivedAt
        string supplierInvoiceNo "供应商发票号码（补发票成本时填）"
    }
    GOODS_RECEIPT_ITEM {
        string purchaseOrderItemId FK
        string variantId FK
        int quantity
        int unitCostCents "补发票成本后 = 发票成本"
    }
    GOODS_RECEIPT_COST_CHANGE {
        string goodsReceiptItemId FK
        int fromCents "旧成本"
        int toCents "发票成本"
        int unitsChanged "改了几台手机"
        int salesChanged "更正了几行销售（毛利）"
        int transfersChanged "更正了几行调货"
        int unitsSkipped "另外改过成本、没动的手机"
        int quantityInStock "配件：估算还在库存的数量"
        int averageFromCents "配件：平均成本 旧"
        int averageToCents "配件：平均成本 新"
        string invoiceNo
        string adjustmentNo "库存那边的调整单 ADJ-"
    }
```

一张采购单可以分多次收货（每次一张 GRN），支持"部分到货"。货先到、发票后到：先用成本 0 收货，之后在收货单补发票成本
（04 §26）——还是旧成本的手机、已卖出那几行销售的成本、调货单那一行都改成发票成本，配件只重算还在库存那部分的平均成本。

**成本更正**（costs 模块，04 §25、§27）：一台手机（IMEI 页「打错了」）或调整单的一行（期初库存、Found、盘点补入库）成本打错了，
更正后留一条 `CostCorrection`：

```mermaid
erDiagram
    STOCK_UNIT ||--o{ COST_CORRECTION : "UNIT"
    STOCK_ADJUSTMENT ||--o{ COST_CORRECTION : "ADJUSTMENT_LINE"
    PRODUCT_VARIANT ||--o{ COST_CORRECTION : ""

    COST_CORRECTION {
        enum kind "UNIT / ADJUSTMENT_LINE"
        string stockUnitId FK "UNIT：哪一台"
        string adjustmentId FK "ADJUSTMENT_LINE：哪一张调整单"
        string variantId FK
        int lineCostCents "调整单那一行入库时的成本（= 哪一行）"
        int fromCents
        int toCents
        int unitsChanged
        int unitsSkipped "另外改过成本、没动的手机"
        int salesChanged "更正了几行销售（毛利）"
        string_array saleNumbers
        int transfersChanged
        int quantityInStock "配件：估算还在库存的数量"
        int averageFromCents
        int averageToCents
        string reason
        string correctionNo "库存那边的调整单 ADJ-"
    }
```

**退货给供应商**（`SR-2026-00001`，流程见 04 §16）：

```mermaid
erDiagram
    SUPPLIER ||--o{ SUPPLIER_RETURN : ""
    SUPPLIER_RETURN ||--|{ SUPPLIER_RETURN_ITEM : ""
    SUPPLIER_RETURN_ITEM }o--o| STOCK_UNIT : "退回的 IMEI"

    SUPPLIER_RETURN {
        string number UK "SR-2026-00001"
        string supplierId FK
        string outletId FK "寄出门店（换来的货也进这里）"
        enum status "SENT / SETTLED / CANCELLED"
        enum reason "DEFECTIVE / DOA / WRONG_ITEM / EXCESS / OTHER"
        string reference "供应商 RMA 号"
        int costCents "寄出的库存成本"
        int expectedCreditCents "预计退款"
        int creditedCents "实际退款（CREDIT 的行）"
        string creditNoteNo
        datetime settledAt
    }
    SUPPLIER_RETURN_ITEM {
        string variantId FK
        string stockUnitId FK "IMEI 商品"
        string description "快照"
        string imei "快照"
        int quantity
        int unitCostCents "每件成本"
        int creditCents "每件预计退款"
        bool fromStock "配件：是否从可售库存扣"
        enum unitStatusBefore "拒收时恢复"
        string statusNoteBefore "拒收时恢复"
        enum outcome "CREDIT / REPLACEMENT / REJECTED"
    }
```

### 2.5 ④ 调货 Stock Transfer

```mermaid
erDiagram
    OUTLET ||--o{ STOCK_TRANSFER : "from"
    OUTLET ||--o{ STOCK_TRANSFER : "to"
    STOCK_TRANSFER ||--|{ STOCK_TRANSFER_ITEM : ""
    STOCK_TRANSFER_ITEM }o--o| STOCK_UNIT : ""

    STOCK_TRANSFER {
        string number UK "TR-2026-00001"
        string fromOutletId FK
        string toOutletId FK
        enum status "DRAFT / IN_TRANSIT / PARTIALLY_RECEIVED / RECEIVED / CLOSED / CANCELLED"
        datetime dispatchedAt
        datetime receivedAt "最后一次收货"
        string resolvedById FK "处理没到的货的经理"
        datetime resolvedAt
        string resolutionNote
    }
    STOCK_TRANSFER_ITEM {
        string variantId FK
        string stockUnitId FK "IMEI 商品: 每台一行"
        int quantity "发出数量"
        int unitCostCents
        int receivedQuantity "已收"
        int lostQuantity "途中遗失（报损）"
        int returnedQuantity "退回发出门店"
    }
```

在途数量 = `quantity − receivedQuantity − lostQuantity − returnedQuantity`。

**公司之间的调货发票（Inter-company invoices，见 04 §21）**

```mermaid
erDiagram
    STOCK_TRANSFER ||--o{ INTERCOMPANY_INVOICE : "作废后可以重开"
    INTERCOMPANY_INVOICE ||--|{ INTERCOMPANY_INVOICE_LINE : ""

    INTERCOMPANY_INVOICE {
        string number UK "ICI-2026-00001"
        string transferId FK
        json seller "快照：发出门店的公司（名称 / UEN / GST 号 / 地址 / 门店）"
        json buyer "快照：收货门店的公司"
        bool addGst "开的时候自己选"
        int taxRateBps "0 = 没加 GST"
        int subtotalCents "成本"
        int taxCents
        int totalCents
        string currency "快照"
        string taxName "快照"
        string createdById FK
        datetime voidedAt "作废（写原因）"
    }
    INTERCOMPANY_INVOICE_LINE {
        string variantId "SKU（只存 id，不是外键）"
        string description "快照"
        string sku "快照"
        string_array imeis "这一行的 IMEI"
        int quantity "真正收到的"
        int unitCostCents "调货时的成本"
        int amountCents
    }
```

- 只是文件，不记录公司之间的付款。一张调货同时只有一张没作废的发票（service 检查，锁住调货单）。

### 2.6 ⑤ POS 销售 Sales

```mermaid
erDiagram
    CUSTOMER ||--o{ SALE : ""
    SALE ||--|{ SALE_ITEM : ""
    SALE ||--|{ PAYMENT : ""
    SALE ||--o{ REFUND : ""
    REFUND ||--|{ REFUND_ITEM : ""
    SALE_ITEM ||--o{ REFUND_ITEM : ""
    PAYMENT_METHOD ||--o{ PAYMENT : ""

    SALE {
        string number UK "HQ-2026-000123（公司发票 INV-2026-00001）"
        enum kind "RETAIL（POS）/ INVOICE（公司发票）"
        string outletId FK
        string cashierId FK
        string customerId FK
        enum status "COMPLETED / PARTIALLY_REFUNDED / REFUNDED"
        int subtotalCents
        int taxCents
        int totalCents
        int paidCents
        int changeCents
        int refundedCents
        string currency "快照"
        string taxName "快照"
        json receiptHeader "快照: 店名 / UEN / GST 号 / 门店地址 / 页脚 / 收银员 / 所有门店"
        string receiptToken UK "顾客电子收据链接"
        string receiptEmail "最后寄送的 email"
        int printCount "打印次数（>0 再印 = REPRINT）"
        json billTo "公司发票：公司资料快照"
        string deliverTo "公司发票：送货地址"
        string customerRef "公司发票：对方 PO 号码"
        datetime dueDate "公司发票：最后付款日"
        bool zeroRated "公司发票：出口 GST 0%"
        int creditCents "公司发票：On account 的金额"
        int balanceCents "公司发票：还欠多少"
    }
    RECEIPT_EMAIL {
        string saleId FK
        string toEmail
        enum status "SENT / FAILED"
        string error "失败原因"
        string sentById FK
    }
    SALE_ITEM {
        string variantId FK
        string stockUnitId FK
        string description "快照"
        string imei "快照"
        int quantity
        int unitPriceCents
        int discountCents
        int taxCents
        int totalCents
        int unitCostCents "毛利计算"
        string salespersonId FK "Sold by：业绩算给谁（预设收银员）"
        int refundedQuantity
        int warrantyDays "保修天数快照（null = 不保修）"
        datetime warrantyUntil "保修最后一天（销售那天 + 天数）"
    }
    PAYMENT {
        string paymentMethodId FK
        string methodName "快照"
        int amountCents "实际抵扣金额"
        int tenderedCents "现金实收"
        string reference "刷卡授权码等"
    }
    PAYMENT_METHOD {
        string name UK "Cash / NETS / Card / PayNow ..."
        bool isCash "现金才可以找零"
        bool isTradeIn "系统的 Trade-in 付款方式（不显示在付款按钮）"
        bool settleAtClose "非现金：关钱箱时对刷卡机 / 银行总数"
        bool isCredit "系统的「On account」（公司发票没付的部分）"
        bool isExchange "系统的「Exchange」（换机：旧单退回的价值付新单）"
    }
    REFUND {
        string number UK "RF-2026-00001"
        string saleId FK
        int totalCents "拿回的东西值多少"
        int exchangeCents "换机：用来付新单的部分（退给顾客 = total − exchange）"
        string exchangeSaleId FK "换机：新的销售单（UK）"
        string reason
    }
    REFUND_ITEM {
        string saleItemId FK
        int quantity
        int amountCents
        enum disposition "RESTOCK / DEFECTIVE"
    }
```

**快照原则**：销售明细保存当时的商品名、SKU、IMEI、价格、成本；销售单保存当时的收据抬头（店名、门店所属公司名、UEN、GST 号、门店地址 / 电话、页脚、收银员）、货币、税名和税率——之后改商品资料、设置、公司、门店或员工，都不会影响历史单据和收据。

**二手机收购（Trade-in，见 04 §6）**

```mermaid
erDiagram
    TRADE_IN ||--|{ TRADE_IN_ITEM : ""
    TRADE_IN |o--o| SALE : "换购时抵扣"
    CUSTOMER ||--o{ TRADE_IN : ""
    PAYMENT_METHOD ||--o{ TRADE_IN : "纯回收时付款"
    TRADE_IN_ITEM }o--|| STOCK_UNIT : "入库的 IMEI"
    TRADE_IN_ITEM }o--|| PRODUCT_VARIANT : ""

    TRADE_IN {
        string number UK "TI-2026-00001"
        string outletId FK
        string createdById FK
        string customerId FK
        string sellerName "卖方姓名（必填）"
        enum sellerIdType "NRIC / FIN / PASSPORT / OTHER"
        string sellerIdNumber "只有店主 / 经理看得到完整号码"
        string sellerPhone
        string sellerAddress
        bool policeScreened "已在警方系统查询"
        string policeReference
        string bookingRef
        int totalCents "收购总额"
        enum settlement "PAYOUT（付钱）/ SALE_CREDIT（抵扣销售）"
        string paymentMethodId FK "PAYOUT 时"
        string paymentMethodName "快照"
        string payoutReference
        string saleId FK "SALE_CREDIT 时（唯一）"
    }
    TRADE_IN_ITEM {
        string variantId FK
        string stockUnitId FK
        string description "快照"
        string identifier "IMEI / 序号"
        string grade
        int batteryHealth
        json checklist "检查清单 true / false"
        int priceCents "收购价 = 入库成本"
    }
```

- 换购时，销售单多一笔 `Payment`（`Trade-in` 付款方式，`reference` = TI 单号），`Sale.paidCents` 包含抵扣金额；GST 仍按销售全价计算。

**公司发票（Company invoices / B2B，见 04 §20）**

```mermaid
erDiagram
    CUSTOMER ||--o{ SALE : "kind = INVOICE"
    CUSTOMER ||--o{ CUSTOMER_PAYMENT : ""
    CUSTOMER_PAYMENT ||--|{ PAYMENT_ALLOCATION : "付哪几张"
    SALE ||--o{ PAYMENT_ALLOCATION : ""
    PAYMENT_METHOD ||--o{ CUSTOMER_PAYMENT : ""
    CASH_SESSION ||--o{ CUSTOMER_PAYMENT : "现金付款"

    CUSTOMER {
        bool isBusiness "公司客户"
        string contactName
        string uen
        string gstRegNo
        string address
        string country "外国公司"
        int creditTermDays "几天付款（预设 0）"
        int creditLimitCents "信用额度（超过只提醒）"
    }
    CUSTOMER_PAYMENT {
        string number UK "PR-2026-00001"
        string customerId FK
        string outletId FK "收款的门店"
        int amountCents
        string paymentMethodId FK
        string methodName "快照"
        string reference "银行 / PayNow 参考号、支票号"
        datetime receivedAt "哪一天收到"
        string cashSessionId FK "现金"
        string createdById FK
        datetime voidedAt "作废（写原因）"
    }
    PAYMENT_ALLOCATION {
        string paymentId FK
        string saleId FK "发票"
        int amountCents
    }
```

- 发票当场没付的部分 = 一笔 `Payment`（系统付款方式「On account」，`isCredit`），`Sale.creditCents` = `balanceCents` = 这个金额。
- `balanceCents` = `creditCents` − 没作废的 `PaymentAllocation` − 用「On account」方式的退款（Credit note）。`npm run inventory:check` 检查。
- `BusinessProfile.invoicePaymentInfo`：发票下面的付款方式（银行户口、PayNow UEN），开发票时存进 `receiptHeader.receiptFooter` 快照。

**钱箱（Cash drawer，见 04 §7）**

```mermaid
erDiagram
    OUTLET ||--o{ CASH_SESSION : ""
    CASH_SESSION ||--o{ CASH_MOVEMENT : "cash in / out"
    CASH_SESSION ||--o{ SALE : "开着时的销售"
    CASH_SESSION ||--o{ REFUND : "现金退款"
    CASH_SESSION ||--o{ TRADE_IN : "现金回收"
    CASH_SESSION ||--o{ CASH_SETTLEMENT_LINE : "每日结算"
    CASH_MOVEMENT |o--o| EXPENSE : "现金支出"

    CASH_SESSION {
        string number UK "CS-2026-00001"
        string outletId FK
        enum status "OPEN / CLOSED"
        string openOutletId UK "开着时 = outletId（一间店只能开一个）"
        string openedById FK
        int openingCents "开钱箱点到的钱"
        int expectedOpeningCents "上次关钱箱留下的钱"
        string openingNote "金额不一样时必填"
        string closedById FK
        int cashSalesCents "快照"
        int cashRefundsCents "快照"
        int cashPayoutsCents "快照：现金回收"
        int cashInvoicePaymentsCents "快照：公司客户付的现金"
        int cashInCents "快照"
        int cashOutCents "快照"
        int expectedCents "应有现金"
        int countedCents "点到的钱"
        int differenceCents "点到 − 应有（负数 = 少了）"
        json denominations "面额 → 张数"
        int leftInDrawerCents "留给下次开钱箱"
        string closingNote
    }
    CASH_MOVEMENT {
        string sessionId FK
        enum type "CASH_IN / CASH_OUT"
        string category "EXPENSE（支出）/ EXPENSE_VOIDED / BANK_DEPOSIT / OWNER_DRAWING ..."
        int amountCents
        string reason "必填"
        string createdById FK
    }
    CASH_SETTLEMENT_LINE {
        string sessionId FK
        string paymentMethodId FK
        string methodName "快照"
        int expectedCents "系统：销售 + 订金 + 公司付款 − 退款"
        int count
        int reportedCents "刷卡机 / 银行 app"
        int differenceCents "刷卡机 − 系统"
    }
```

**支出（Expenses，见 04 §19）**

```mermaid
erDiagram
    EXPENSE_CATEGORY ||--o{ EXPENSE : ""
    OUTLET ||--o{ EXPENSE : ""
    PAYMENT_METHOD ||--o{ EXPENSE : "怎么付"
    EXPENSE ||--o{ EXPENSE_RECEIPT : "收据照片"

    EXPENSE_CATEGORY {
        string name UK "Delivery / Lalamove ..."
        bool isActive "隐藏 = 不再给新支出用"
        int sortOrder
    }
    EXPENSE {
        string number UK "EXP-2026-00001"
        string outletId FK
        string categoryId FK
        string description
        string payee "付给谁"
        int amountCents
        string paymentMethodId FK
        string methodName "快照"
        string cashMovementId FK "现金：钱箱的 Cash out"
        datetime spentAt "付钱的日期"
        datetime voidedAt "作废（不算总数）"
        string voidReason
    }
    EXPENSE_RECEIPT {
        string expenseId FK
        string mimeType "image/jpeg / png / webp"
        int sizeBytes
        bytes data "照片（手机先缩小）"
    }
```

**预留 / 预购（Reservations / Pre-orders，见 04 §12）**

```mermaid
erDiagram
    CUSTOMER ||--o{ CUSTOMER_ORDER : ""
    CUSTOMER_ORDER ||--|{ ORDER_PAYMENT : "订金 / 退订金"
    CUSTOMER_ORDER ||--o{ ORDER_CHANGE : "修改记录"
    CUSTOMER_ORDER ||--|{ CUSTOMER_ORDER_ITEM : "商品（一件或多件）"
    CUSTOMER_ORDER_ITEM }o--o| STOCK_UNIT : "预留的手机"
    CUSTOMER_ORDER_ITEM }o--|| PRODUCT_VARIANT : ""
    CUSTOMER_ORDER |o--o| SALE : "取货"
    CASH_SESSION ||--o{ ORDER_PAYMENT : "现金"

    CUSTOMER_ORDER {
        string number UK "RSV-2026-00001 / PRE-2026-00001（旧 ORD-）"
        enum kind "RESERVE（预留）/ PREORDER（预购）"
        string outletId FK
        string customerId FK
        enum status "OPEN / COMPLETED / CANCELLED"
        string description "商品摘要（列表用）"
        int priceCents "总价 = 商品总和"
        datetime holdUntil
        string saleId FK "取货的销售单（唯一）"
        int forfeitedCents "取消时没收"
        string cancelReason
    }
    CUSTOMER_ORDER_ITEM {
        string orderId FK
        string variantId FK
        string stockUnitId FK "手机：预留的那台；空 = 还没到货"
        int quantity "手机永远 1"
        int reservedQuantity "配件：从库存扣出来留着的数量；0 = 要订货"
        string description "快照"
        int unitPriceCents "约定单价"
    }
    ORDER_CHANGE {
        string orderId FK
        string summary "换商品 / 价格 / 留到哪天 / 备注"
        string userId FK
        datetime createdAt
    }
    ORDER_PAYMENT {
        string orderId FK
        enum kind "DEPOSIT / REFUND"
        string paymentMethodId FK
        int amountCents
        int taxCents "包含的 GST（收到时报）"
        string cashSessionId FK
    }
```

- `CustomerOrder.variantId` / `stockUnitId`：只有旧的单件订单才有，`npm run tenants:sync` 会复制到 `CustomerOrderItem`（以后改用 prisma migrate 时删除）。
- `PaymentMethod.isDeposit`：系统的「Deposit」付款方式（取货时订金当作付款），不显示在收银按钮。
- `CashSession.cashDepositsCents` / `cashDepositRefundsCents`：关钱箱时的现金订金快照。

**维修单（Repairs，见 04 §13）**

```mermaid
erDiagram
    CUSTOMER ||--o{ REPAIR_JOB : ""
    REPAIR_JOB ||--o{ REPAIR_LINE : "工钱 / 零件"
    REPAIR_JOB ||--|{ REPAIR_UPDATE : "Timeline"
    REPAIR_LINE }o--o| PRODUCT_VARIANT : "库存零件"
    REPAIR_JOB |o--o| SALE : "取机付款"

    REPAIR_JOB {
        string number UK "RJ-2026-00001"
        string outletId FK "接单门店（取机也在这里）"
        string customerId FK
        enum status "RECEIVED / QUOTED / IN_PROGRESS / WAITING_PARTS / SENT_OUT / READY / COLLECTED / CANCELLED"
        string device "顾客的设备（不进库存）"
        string identifier "IMEI / 序号（可选）"
        string problem
        json condition "收机状况 YES / NO / NA"
        string accessories
        int estimateCents
        enum repairBy "IN_HOUSE / OUTSIDE"
        string vendorName "外送师傅"
        int vendorCostCents "外送成本"
        enum outcome "REPAIRED / NOT_REPAIRED"
        int warrantyDays
        string saleId FK "取机的销售单（唯一）"
    }
    REPAIR_LINE {
        string jobId FK
        enum kind "LABOUR / PART_STOCK / PART_OTHER"
        string description
        string variantId FK "库存零件"
        string outletId FK "零件从哪间店扣"
        int quantity
        int priceCents "顾客付，含 GST"
        int costCents "我们的成本"
    }
    REPAIR_UPDATE {
        string jobId FK
        enum status
        string note
        string userId FK
    }
```

- `Product.isSystem`：系统建立的商品（例如 Repair service，SKU `SVC-REPAIR`）：POS 搜不到、不能编辑，只能通过维修单卖出。
- `BusinessProfile.repairWarrantyDays`（默认 90）/ `repairTerms`（维修单条款，空白 = 系统默认）。
- 销售的保修预设（04 §23）：`BusinessProfile.warrantyNewDays`（365）/ `warrantyUsedDays`（30）/ `warrantyRefurbishedDays`（90）/
  `warrantyAccessoryDays`（0 = 不保修）；商品可以用 `Product.warrantyDays` 覆盖。卖出时存到 `SaleItem.warrantyDays` / `warrantyUntil`。
- 换机（04 §23）：旧单一张 `Refund`（`exchangeCents`、`exchangeSaleId`），新单一笔 `Payment`（系统付款方式 `isExchange`「Exchange」）。

- `Sale.cashSessionId`、`Refund.cashSessionId`、`TradeIn.cashSessionId`：交易当时这间店开着的钱箱（可为空：旧资料，或关掉「必须先开钱箱」时没开）。

### 2.7 组织与设置

| 表 | 说明 |
| --- | --- |
| `BusinessProfile` | 只有一行（id=1）：品牌名、UEN、GST 注册号（门店没有公司时用）、email（顾客回复电子收据）、货币、税率、是否含税、收据页脚、收据要不要列出所有门店（`receiptListOutlets`，默认开）、电话国家码（WhatsApp 用，默认 65）、Trade-in 规则（必须填卖方证件 / 必须警方查询，预设开启）、钱箱规则（必须先开钱箱 / 盲点，预设开启）、公司发票的付款方式说明（`invoicePaymentInfo`） |
| `Company` | 法律实体：公司名、UEN、是否 GST 登记、GST 号、地址（见 04 §8） |
| `Outlet` | 门店，`code` 唯一（例：HQ、TPY、JUR），用于销售单号前缀；`companyId` 可选（没有 = 用 BusinessProfile 的资料） |
| `User` | 员工：登录 ID `username`（唯一，小写）、email（可选，唯一）、角色 `roleId`、`allOutlets`（所有门店，含以后新开的）、登录后所在门店 `defaultOutletId`、是否启用。`role` 字段（旧的固定角色 OWNER / MANAGER / CASHIER，代码里叫 `legacyRole`）只给升级用，之后不用 |
| `Role` | 角色：名称（唯一，不分大小写）、说明、`isOwner`（全部权限，不能改 / 删）、`permissions`（权限代码列表，见 `src/lib/auth/permissions.ts`）、`knownPermissions`（已经决定过的权限：以后新加的权限只按 `like` 给一次，见 04 §19） |
| `UserOutlet` | 员工 ↔ 所属门店（`allOutlets` 时不用）。只能在这些门店卖、收货、调整…，也只看到这些门店的单据和报表 |
| `ImportBatch` | Excel 导入记录：`IMP-` 单号、类型（PRODUCTS / STOCK / CUSTOMERS）、档名、行数、新增 / 跳过笔数、摘要（含库存调整单号）、导入的人和时间 |
| `DocumentSequence` | 单号流水：`key` → 当前值 |

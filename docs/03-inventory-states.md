# 03 · 库存状态设计 (Inventory State Design)

手机店库存有两种：

1. **IMEI / 序列号商品**（`SERIALIZED`）：每台独立追踪，用 `StockUnit` 的**状态机**管理。
2. **数量商品**（`NON_SERIALIZED`，配件）：只追踪各门店数量，用 `StockLevel` + `InventoryMovement`。

两种商品的数量变化都会写进同一本**库存流水**（`InventoryMovement`）。

## 1. IMEI 状态机（StockUnit.status）

```mermaid
stateDiagram-v2
    [*] --> IN_STOCK : 采购收货 / 期初入库
    IN_STOCK --> IN_TRANSIT : 调货发出
    IN_TRANSIT --> IN_STOCK : 目的门店收货 / 退回发出门店
    IN_TRANSIT --> WRITTEN_OFF : 运送途中遗失（经理在调货单上确认）
    IN_STOCK --> SOLD : POS 销售
    SOLD --> IN_STOCK : 退款可再售 / 回收再入库
    SOLD --> DEFECTIVE : 退款且故障
    IN_STOCK --> DEFECTIVE : 标记故障
    DEFECTIVE --> IN_STOCK : 维修完成
    IN_STOCK --> WRITTEN_OFF : 报损 / 遗失
    DEFECTIVE --> WRITTEN_OFF : 报废
    WRITTEN_OFF --> IN_STOCK : 找回 / 回收再入库
    IN_STOCK --> RESERVED : 收订金预留
    RESERVED --> IN_STOCK : 订单取消 / 结账前释放
    IN_STOCK --> IN_REPAIR : 送修（店里或外面）
    DEFECTIVE --> IN_REPAIR : 故障机送修
    IN_REPAIR --> IN_STOCK : 修好
    IN_REPAIR --> DEFECTIVE : 修不好
    IN_STOCK --> ON_HOLD : 暂扣（待检查 / 清资料 / 展示机 / 警方 / 纠纷）
    ON_HOLD --> IN_STOCK : 解除
    ON_HOLD --> DEFECTIVE : 检查发现故障
    ON_HOLD --> WRITTEN_OFF : 被扣押 / 遗失
    IN_STOCK --> RETURNED : 退货给供应商
    ON_HOLD --> RETURNED : 退货给供应商
    DEFECTIVE --> RETURNED : 退货给供应商
    RETURNED --> IN_STOCK : 供应商拒收 / 取消退货（回到原来的状态）
    RETURNED --> ON_HOLD : 供应商拒收（原来是暂扣）
    RETURNED --> DEFECTIVE : 供应商拒收（原来是故障）
```

| 状态 | 意思 | 算不算"可售库存" | `outletId` 指的是 |
| --- | --- | --- | --- |
| `IN_STOCK` | 在门店，可以卖 | ✅ 是 | 所在门店 |
| `IN_TRANSIT` | 调货途中 | ❌（算"在途"） | 发出门店（收货后改为目的门店；退回则留在发出门店） |
| `SOLD` | 已卖出 | ❌ | 卖出的门店 |
| `DEFECTIVE` | 故障 / 待维修 | ❌ | 所在门店 |
| `WRITTEN_OFF` | 已报损 / 遗失 / 报废 | ❌ | 最后所在门店 |
| `RESERVED` | 顾客付了订金，留给他 | ❌（只能由那张订单卖出） | 所在门店 |
| `IN_REPAIR` | 我们自己的库存机送修中（顾客的机用「维修单」，不进库存） | ❌ | 所属门店 |
| `ON_HOLD` | 暂扣：待检查、待清资料、展示机、警方要求、纠纷… | ❌ | 所在门店 |
| `RETURNED` | 已退给供应商（等回复，或已换货 / 退款） | ❌（不在店里） | 寄出的门店 |

- **只有 `IN_STOCK` 卖得出去**：POS 扫到其他状态的 IMEI 会显示「This unit is in repair (Ah Seng Repair) — it cannot be sold」。调货也只能调 `IN_STOCK`。
- `StockUnit.statusNote`：为什么不能卖（送去哪里修、暂扣原因、留给哪张订单），回到库存时自动清空，IMEI 列表和 IMEI 页面都会显示。
- 手动改状态：IMEI 页面按 **Change status**（或 Inventory → Adjustments → IMEI status）：送修、暂扣、回到库存、标记故障、报损。会建立一张库存调整单（原因 Repair / Hold），谁改的、什么时候都有记录。经理以上才可以操作。
- `RESERVED` 不能手动改，只由订金 / 订单功能（订单取消 → 回到库存；顾客取货 → 先释放再卖出）改变。
- `RETURNED` 也不能手动改，只由「退货给供应商」单（Purchasing → Supplier returns，SR-…）改变：寄出时变 `RETURNED`
  （`statusNote` = 供应商 · 单号）；供应商拒收或取消退货 → 回到寄出前的状态（暂扣 / 故障的原因也一起恢复）。
- **改成本**（IMEI 页面 → Change cost，04 §25）：`IN_STOCK` / `RESERVED` / `IN_REPAIR` / `ON_HOLD` / `DEFECTIVE`（`COST_CHANGEABLE`）
  可以改；状态不变，写一条 `StockUnitEvent`（不写金额）和一条 `COST_CHANGE` 流水（数量 0）。
- **成本打错了**（IMEI 页「打错了」04 §25、调整单 Correct costs 04 §27，costs 模块）：跟补发票成本同一个做法。
- **补发票成本**（收货单 → Enter invoice costs，04 §26，`correctDeliveryUnitCosts`）：这批货里成本还是旧成本的 IMEI，**任何状态**
  （包括已卖出、在途、报损）都改成发票成本（compare-and-set），一样写事件 + `COST_CHANGE` 流水；销售单 / 调货单那一行由
  sales / transfers 自己更正。配件：`deliveryInStock` 估算这批还剩多少（先进先出），`setAverageCost` 重算平均成本。
- **改型号 / 成色**（Inventory → Adjustments → Change model / condition，或 IMEI 页面的按钮）：`IN_STOCK` / `ON_HOLD` /
  `DEFECTIVE` / `IN_REPAIR` 的 IMEI 可以改到另一个 IMEI SKU（例：新机被激活 → 二手 SKU；收错颜色 / 容量）。状态不变，
  成本和历史跟着这台机；`IN_STOCK` 的会写两条 `SKU_CHANGE` 流水（旧 SKU −1、新 SKU +1）。`RESERVED`、`SOLD`、在途、已退的不能改。

**允许的状态转换**写在 `src/modules/inventory/unit-state.ts`（有单元测试）。代码里任何状态变化都必须经过 `inventory` 模块，不允许直接 `update` StockUnit。

> 在途的手机**不能**用库存调整报损：必须在调货单上处理（"Lost"），这样调货单的数量和 IMEI 状态才会一致。

> **同一个 IMEI 可以再回来**：如果顾客把以前买的手机卖回给店里（回收），收货时系统发现该 IMEI 已存在且是 `SOLD` / `WRITTEN_OFF` / `RETURNED`，会**重新启用同一条记录**（可以改成二手 SKU、新的成本），所以一个 IMEI 的完整历史（第一次进货 → 卖出 → 回收 → 再卖）都在同一页。

## 2. 库存流水类型（InventoryMovement.type）

| 类型 | 数量 | 触发 | 单据 refType |
| --- | --- | --- | --- |
| `PURCHASE_RECEIPT` | + | 采购收货 | `GOODS_RECEIPT` |
| `SALE` | − | POS 销售 | `SALE` |
| `SALE_RETURN` | + | 退款并回库（可再售） | `REFUND` |
| `TRANSFER_OUT` | − | 调货发出（发出门店） | `TRANSFER` |
| `TRANSFER_IN` | + | 调货收货（目的门店，可以分几次收） | `TRANSFER` |
| `TRANSFER_RETURN` | + | 没送到 / 没寄出的货退回发出门店 | `TRANSFER` |
| `ADJUSTMENT_IN` | + | 期初入库、盘盈、找回、维修完成 | `ADJUSTMENT` |
| `TRADE_IN` | + | 向顾客收购旧机（换购 / 纯回收），成本 = 收购价 | `TRADE_IN` |
| `ADJUSTMENT_OUT` | − | 盘亏、损坏、遗失、标记故障 | `ADJUSTMENT` |
| `HOLD` | − | 暂停销售：IMEI 预留 / 送修 / 暂扣；配件为订单扣出来留着（`holdStock`） | `ADJUSTMENT` / `RESERVATION` / `REPAIR` |
| `RELEASE` | + | 回到可售库存（IMEI 或留着的配件，`releaseStock`） | `ADJUSTMENT` / `RESERVATION` / `REPAIR` |
| `REPAIR_PART` | − | 零件用在顾客的维修单（按数量的商品，从技师所在门店扣） | `REPAIR` |
| `REPAIR_PART_RETURN` | + | 维修单删掉零件（没用到），退回原门店 | `REPAIR` |
| `SUPPLIER_RETURN` | − | 退货给供应商（可售的 IMEI / 配件离开库存；暂扣、故障的 IMEI 本来就不算可售，不写） | `SUPPLIER_RETURN` |
| `SUPPLIER_RETURN_CANCEL` | + | 供应商拒收 / 取消退货，货回到库存 | `SUPPLIER_RETURN` |
| `SUPPLIER_REPLACEMENT` | + | 供应商换货：新货入库，成本 = 退回那件的成本 | `SUPPLIER_RETURN` |
| `SKU_CHANGE` | −/+ | 改型号 / 成色：旧 SKU −1、新 SKU +1（同一台机，成本不变） | `ADJUSTMENT` |
| `COST_CHANGE` | 0 | 改成本（04 §25）/ 补发票成本（04 §26）：数量 0，`unitCostCents` = 新成本，备注「旧 → 新 · 原因」；状态和数量都不变。配件的补发票成本是一条没有 IMEI 的流水（`unitCostCents` = 新的平均成本） | `ADJUSTMENT` |

- IMEI 商品：**每台一条**流水（`stockUnitId` 有值，数量 ±1）。
- 配件：每张单据每个 SKU 一条流水（数量 ±N）。
- `balanceAfter` = 这条流水之后，该门店该 SKU 的结存数量。
- 不影响"可售数量"的变化（例如退款时直接判定故障：`SOLD → DEFECTIVE`；在途遗失：`IN_TRANSIT → WRITTEN_OFF`；`DEFECTIVE → IN_REPAIR`；`IN_REPAIR → DEFECTIVE`；`ON_HOLD → WRITTEN_OFF`）不写流水，只写 `StockUnitEvent`。
- 离开 / 回到 `IN_STOCK` 的状态变化由 `setUnitStatus` 统一处理：自动写 `HOLD` / `RELEASE` 流水、改 `StockLevel`、清空或设定 `statusNote`。配件在途遗失的数量记在调货单明细 `lostQuantity`。

> **Trade-in 入库**：用 `receiveStock(movementType: "TRADE_IN")`。IMEI 以前没见过 → 建新的 `StockUnit`；
> 以前卖出过（`SOLD`）→ 同一个 `StockUnit` 重新入库（`SOLD → IN_STOCK`，型号 / 成色 / 成本更新），历史保留，
> 可以查到"我们在哪天卖给谁"。还在库存或在途的 IMEI 不能收购（防止重复入库）。

## 3. 库存不变量（Invariants）

系统必须一直满足下面几条，任何代码修改都不能破坏：

1. `StockLevel(门店, SKU).quantity` = 该门店该 SKU 所有 `InventoryMovement.quantity` 之和
2. IMEI 商品：`StockLevel.quantity` = 该门店该 SKU 状态为 `IN_STOCK` 的 `StockUnit` 数量
3. `StockLevel.quantity ≥ 0`（v1 不允许负库存）
4. 在途数量 = 未完成调货单（`IN_TRANSIT` / `PARTIALLY_RECEIVED`）明细的 `quantity − receivedQuantity − lostQuantity − returnedQuantity` 之和；每条明细的已收 + 遗失 + 退回 ≤ 发出数量
5. 状态为 `IN_TRANSIT` 的 IMEI 一定在一张未完成的调货单上，而且那一行还没收货 / 处理
6. 每一次 `StockUnit.status` 变化都有一条 `StockUnitEvent`（改型号、改成本也有一条，状态前后相同）
7. 状态为 `RETURNED` 的 IMEI 一定在一张退货单上：还在等供应商（`SENT`），或已结算且那一行是退款 / 换货
8. 进行中的盘点（`COUNTING`）占着它的门店（`countingOutletId = outletId`），完成 / 取消的不占（`countingOutletId` 为空）

`npm run inventory:check -- --tenant <店铺代码>` 会自动检查以上全部。

对账 SQL（在租户库执行，结果应为 0 行）：

```sql
-- 不变量 1：StockLevel 与流水是否一致
SELECT sl."outletId", sl."variantId", sl.quantity, COALESCE(SUM(m.quantity), 0) AS ledger
FROM "StockLevel" sl
LEFT JOIN "InventoryMovement" m ON m."outletId" = sl."outletId" AND m."variantId" = sl."variantId"
GROUP BY sl."outletId", sl."variantId", sl.quantity
HAVING sl.quantity <> COALESCE(SUM(m.quantity), 0);

-- 不变量 2：IMEI 商品的 StockLevel 与 IN_STOCK 台数是否一致
SELECT sl."outletId", sl."variantId", sl.quantity, COUNT(u.id) AS units
FROM "StockLevel" sl
JOIN "ProductVariant" v ON v.id = sl."variantId"
JOIN "Product" p ON p.id = v."productId" AND p.type = 'SERIALIZED'
LEFT JOIN "StockUnit" u ON u."variantId" = sl."variantId" AND u."outletId" = sl."outletId" AND u.status = 'IN_STOCK'
GROUP BY sl."outletId", sl."variantId", sl.quantity
HAVING sl.quantity <> COUNT(u.id);
```

## 4. 并发控制

两个收银员同时卖同一台手机、或同时卖最后一个配件时：

- **IMEI**：用条件更新（Compare-and-Set）：`UPDATE "StockUnit" SET status='SOLD' WHERE id=? AND status='IN_STOCK' AND "outletId"=?`。没有更新到任何行 → 报错"该 IMEI 已被处理"，整个交易回滚。
- **数量**：`UPDATE "StockLevel" SET quantity = quantity - n WHERE ... AND quantity >= n`。没有更新到 → "库存不足"。
- 单据 + 库存在同一个数据库事务内完成。

## 5. 成本（毛利计算用）

- **IMEI 商品**：每台的真实进货成本存在 `StockUnit.costCents`，卖出时复制到 `SaleItem.unitCostCents`。
  IMEI 页改成本（04 §25）：「成本变了」只限还在手上的（`setUnitCost`）；「打错了」任何状态都可以（包括已卖出），
  还是旧成本的销售单那一行、调货单那一行一起更正。`ProductVariant.costCents` 对手机只是「平常的成本」（新采购单预填用）。
- **配件**：移动加权平均成本，存在 `ProductVariant.costCents`，每次采购收货时更新：
  `新平均成本 = (原总数量 × 原平均成本 + 本次数量 × 本次成本) ÷ (原总数量 + 本次数量)`
  有过库存之后，平均成本只会这样改：收货 / 入库（上面的公式）、补发票成本（04 §26）、调整单的成本更正（04 §27）、
  产品页 **Change average cost**（要写原因，04 §28）。每次都是一条 `COST_CHANGE` 流水（没有 IMEI，`unitCostCents` = 新的平均成本，
  备注「Average 旧 → 新 · 原因」）。产品表单不能直接改。每一批进货自己的价钱看产品页的 **Purchase history**。
- 调货不改变成本。

## 6. 门店库存查询

| 需要 | 数据来源 |
| --- | --- |
| 各门店可售库存 | `StockLevel` |
| 某台手机在哪里、什么状态 | `StockUnit`（按 IMEI 搜索） |
| 某台手机的完整历史 | `StockUnitEvent` + 销售明细 |
| 某门店某 SKU 的进出记录 | `InventoryMovement` |
| 在途库存 | 未完成调货单（`IN_TRANSIT` / `PARTIALLY_RECEIVED`）明细的未收数量 |
| 低库存提醒 | `StockLevel.quantity ≤ ProductVariant.minStock`（`minStock > 0`） |

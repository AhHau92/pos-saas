# 04 · 业务流程 (Business Flows)

## 1. 采购 → 收货入库（Purchase Management）

```mermaid
flowchart LR
    A[建立采购单<br/>DRAFT] -->|提交给供应商| B[ORDERED]
    A -->|取消| X[CANCELLED]
    B -->|取消<br/>还没收货才可以| X
    B -->|收货一部分| C[PARTIALLY_RECEIVED]
    B -->|全部收货| D[RECEIVED]
    C -->|继续收货| C
    C -->|收齐| D
```

**收货（Goods Receipt）步骤**（一个数据库事务）：

1. 选择采购单，输入本次每个 SKU 的收货数量（不能超过未收数量）
2. IMEI 商品：扫描每一台的 IMEI / 序列号——扫描枪每扫一台就加一行；也可以一次贴上很多个（换行、逗号、空格分隔都可以）。
   确认前会先列出清单（每台一行），数量和金额即时更新。二手 / 翻新机在清单里逐台选成色（A+ / A / B / C / D）、填电池健康（0–100%）
3. 系统检查 IMEI：格式（15 位 + Luhn 校验）、本批次不重复、系统里没有在库的同号；看不懂的值留在输入框并提示，不会被猜成别的字段
4. 建立 GRN（`GRN-2026-00001`）→ 每台建 `StockUnit(IN_STOCK)` → 加 `StockLevel` → 写流水 `PURCHASE_RECEIPT`
5. 配件更新移动平均成本
6. 更新采购单已收数量与状态

> 草稿（DRAFT）采购单也可以直接收货——小店常常是"货到了才开单"。

> **货先到、发票后到**：成本可以先填 0（或上次的成本）收货。成本是 0 的行，进货单和收货页面会显示黄色提醒，收货时要再确认一次；
> 进货单清单和详情页显示红色 **No cost**。发票到了，在收货单按 **Enter invoice costs** 补上正确成本（§26）。

## 2. 门店调货（Stock Transfer）

```mermaid
sequenceDiagram
    participant A as 发出门店
    participant S as 系统
    participant B as 目的门店
    A->>S: 建立调货单（扫描 IMEI / 输入配件数量）
    Note over S: DRAFT（不影响库存）
    A->>S: 发出 Dispatch
    S->>S: IMEI: IN_STOCK → IN_TRANSIT<br/>A 门店库存减少（TRANSFER_OUT）
    Note over S: IN_TRANSIT（在途）
    B->>S: 收货：逐台扫 IMEI / 填配件到货数量
    S->>S: 扫到的：IN_TRANSIT → IN_STOCK（门店改为 B）<br/>B 门店库存增加（TRANSFER_IN）
    Note over S: 全部到齐 → RECEIVED<br/>还有没到的 → PARTIALLY_RECEIVED（其余继续在途）
    A->>S: 经理处理没到的货（Missing items）
    S->>S: 遗失 Lost：IMEI → WRITTEN_OFF（配件记 lostQuantity）<br/>退回 Return：回到 A 门店库存（TRANSFER_RETURN）
    Note over S: 全部处理完 → CLOSED（有差异）/ CANCELLED（全部退回）
```

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> IN_TRANSIT : 发出
    DRAFT --> CANCELLED : 取消
    IN_TRANSIT --> PARTIALLY_RECEIVED : 收到一部分
    IN_TRANSIT --> RECEIVED : 全部收到
    PARTIALLY_RECEIVED --> PARTIALLY_RECEIVED : 再收一部分
    PARTIALLY_RECEIVED --> RECEIVED : 收齐
    IN_TRANSIT --> CLOSED : 经理处理（遗失 / 退回）
    PARTIALLY_RECEIVED --> CLOSED : 经理处理（遗失 / 退回）
    IN_TRANSIT --> CANCELLED : 全部退回发出门店
```

| 状态 | 意思 | 可以做的动作 | 谁可以做 |
| --- | --- | --- | --- |
| `DRAFT` | 草稿，还没发出 | 发出、取消 | 店主 / 经理 |
| `IN_TRANSIT` | 在途，什么都还没收 | 收货（全部或部分）；处理没到的货 | 收货：在目的门店工作的人；处理：发出或目的门店的经理 / 店主 |
| `PARTIALLY_RECEIVED` | 收了一部分，其余在途 | 同上 | 同上 |
| `RECEIVED` | 全部收到 | 寄回（开一张反方向的调货单） | 店主 / 经理 |
| `CLOSED` | 已结束，但有遗失 / 退回 | 寄回 | 店主 / 经理 |
| `CANCELLED` | 草稿取消，或发出后全部退回 | – | – |

- **没到的货**：先别急着处理——之后到了还可以再收。确定找不到才选"遗失"（报损），确定根本没寄出 / 被送回才选"退回"。处理不能撤销。
- **寄错 / 坏了**：先收货，再在调货单上按「Send items back」，系统会预先填好一张反方向的调货单（只包含这张单收到、而且还在本店的货）。
- 每一行明细记录：发出 `quantity`、已收 `receivedQuantity`、遗失 `lostQuantity`、退回 `returnedQuantity`；在途 = 发出 − 已收 − 遗失 − 退回。

## 3. POS 收银（POS Sales）

```mermaid
flowchart TD
    S1[扫描 IMEI / 条码 / 搜索商品] --> S2{找到什么?}
    S2 -->|IMEI 在本店可售| S3[直接加入购物车]
    S2 -->|手机 SKU| S4[从本店可售 IMEI 列表选择一台]
    S2 -->|配件 / 服务| S5[加入购物车 数量+1]
    S4 --> S3
    S5 --> S6
    S3 --> S6[调整价格 / 折扣<br/>可选：输入顾客电话]
    S6 --> S7[选择付款方式<br/>可拆单：现金 + NETS ...]
    S7 --> S8{付款 ≥ 应付?}
    S8 -->|否| S7
    S8 -->|是| S9[完成交易]
    S9 --> S10[打印收据]
```

**完成交易时（一个数据库事务）**：

1. 重新读取商品资料、校验价格与数量（以服务器为准）
2. 计算税（每一行：含税时 `税 = 净额 × 税率 ÷ (1 + 税率)`）
3. 分配付款：非现金付款不能超过应付；超出部分只能是现金 → 计算找零
4. 生成单号 `HQ-2026-000123`
5. 每一行出库：IMEI `IN_STOCK → SOLD`（条件更新防止重复卖）、配件扣数量，写流水 `SALE`，记录成本
6. 保存销售单、明细、付款，以及**收据快照**：店名、UEN、GST 号、门店名称 / 地址 / 电话、收据页脚、收银员、货币、税名、
   **所有营业中的门店**（名称 / 地址 / 电话，两间以上才列）（`Sale.receiptHeader` 等）

### 收据（打印 / 电子收据）

- 收据内容只来自销售单的快照——之后改设置、改门店地址、改员工名字，**旧收据都不会变**（会计 / 税务上，开出去的单据要保持开单时的内容）。
- 第一次打印是正本；之后每次打印都会印上 **`*** REPRINT ***`**（`Sale.printCount`），防止拿重复收据去退款或报销。
- **Sales 列表**：按日期范围看；**搜索（IMEI、收据号、顾客名字、电话）会查全部日期**——查保修时（这台机哪天卖的）不用先改日期。
- **电子收据（email）**：POS 可选填顾客 email（老顾客自动带出）→ 完成交易后自动寄出；寄送结果（成功 / 失败原因）记录在 `ReceiptEmail`，销售单页面可以重发。
  邮件内容与纸本收据相同（含 IMEI，可作保修凭证），**附上 A4 PDF**，还有顾客专属链接 `/r/<店铺代码>/<token>`（不需要登录，128 位随机 token；
  电话号码只显示后 4 位），顾客在那里按 **Download PDF** 也能下载。
- **PDF 收据（A4）**：内容跟纸本收据一样（只来自快照）：上面店名，一行灰字（公司名 · UEN · GST 号），**开单那间门店**的名字、地址（一行）、
  电话 · email；右边 TAX INVOICE / RECEIPT、单号、日期、收银员；中间产品表格（IMEI、保修到期日、折扣）、总数、GST、换机、付款、退款；
  然后收据页脚（Settings 里填的字）；最后一页最下面是 **OUR OUTLETS** 表格：一间店一行，名字、地址（一行）、电话对齐。很多行会自动分页（每页重复表头，
  页脚有「第几页 / 共几页」）。顾客电话只显示后 4 位。三个地方拿得到：顾客的电子收据页（Download PDF）、电邮收据的附件、销售单页面的
  **PDF (A4)**（`sales.view`，那间门店的员工）。PDF 用标准英文字体：中文等其他文字会变成「?」。
- **所有门店的地址**：Settings → Receipt → **List all our outlets on receipts**（默认开）。开着而且有两间以上营业中的门店时，结账时把所有门店
  （名称、地址、电话）存进收据快照，印在热敏收据、电子收据、电邮和 PDF 的最下面（一间店一行 / 一段：名字和电话，下面是一行地址；
  开单的那间也在列表里）。以后新开、关闭门店或改地址，只影响之后的收据；
  在这个功能之前开的收据没有这一段。
- 寄件人：名称 = 店名，地址 = `MAIL_FROM`（SMTP 设定在 `.env`）；顾客回复会寄到 Settings 里的店铺 email。
- **WhatsApp**：按钮会打开 WhatsApp（`wa.me` 链接），顾客号码和收据内容已填好，店员按「发送」。免费，不需要 API。
- 顾客 email 只用来寄收据（PDPA）；要拿来发促销，需另外取得同意。

### 顾客（Customers）

- 菜单 **Customers**：按名字、电话（`+65 9123 4567`、`9123 4567`、`91234567` 都找得到，按最后 8 位比对）或 email 搜索；列出购买次数、消费金额（扣掉退款）、最后购买日期。
- 顾客页面：联络资料和备注（可以修改，电话不能和别人重复）、**买过的手机 IMEI**（查保修）、购买记录、Trade-in 记录。
- 顾客来源：POS 结账时输入、在 Customers 页面新增、Settings → Import from Excel。

## 4. 退款（Refund）

```mermaid
flowchart LR
    R1[打开销售单] --> R2[选择要退的明细与数量]
    R2 --> R3{商品状况}
    R3 -->|可再售 RESTOCK| R4[IMEI: SOLD → IN_STOCK<br/>配件: 数量加回<br/>流水 SALE_RETURN]
    R3 -->|故障 DEFECTIVE| R5[IMEI: SOLD → DEFECTIVE<br/>配件: 不回库]
    R4 --> R6[选择退款方式 → 生成 RF 单号]
    R5 --> R6
    R6 --> R7[销售单状态：PARTIALLY_REFUNDED / REFUNDED]
```

- 只有店主 / 经理可以退款。
- 退款金额按明细比例计算（含税）；同一行最后一次退款自动取剩余金额，避免分数误差。
- 退回的商品进入**做退款的门店**的库存。
- 顾客要**换另一台 / 另一个**：不用先退款再开新单，在 POS 用 **Exchange** 一张单完成（§23）。

## 5. 库存调整（Stock Adjustment）

| 类型 | 用途 | 效果 |
| --- | --- | --- |
| 入库 STOCK_IN | 期初库存、盘盈、找回 | 配件加数量；IMEI 商品输入 IMEI 建立新的 `StockUnit` |
| 出库 STOCK_OUT | 盘亏、损坏、遗失（配件） | 扣数量 |
| IMEI 状态 UNIT_STATUS | 标记故障 / 报损 / 恢复可售 | 按状态机转换，必要时加减库存 |

> **开始使用系统时**：用"入库 → 原因：期初库存（OPENING_STOCK）"把现有的手机 IMEI 和配件数量录进去。

## 6. 二手机收购（Trade-in）

两种情况都用同一张 **Trade-in 单（`TI-` 单号）**：

| 情况 | 在哪里做 | 顾客怎么拿钱 | `TradeIn.settlement` |
| --- | --- | --- | --- |
| **换购**：旧机抵新机的钱 | POS → 「Trade-in」按钮 | 抵扣这张销售单 | `SALE_CREDIT` |
| **纯回收**：只卖旧机给店 | Trade-ins → 「Buy a device」 | 现金 / PayNow / 转账（选付款方式） | `PAYOUT` |

```mermaid
flowchart TD
    T1[扫描 / 输入旧机 IMEI] --> T2{系统查 IMEI}
    T2 -->|还在库存 / 在途| T3[不能收购]
    T2 -->|我们卖出过| T4[显示：哪天卖给谁]
    T2 -->|没见过| T5[选择型号 SKU]
    T4 --> T6
    T5 --> T6[成色、电池、检查清单、收购价]
    T6 --> T7[卖方资料：姓名、电话、证件、地址<br/>警方系统查询]
    T7 --> T8{换购 or 回收}
    T8 -->|换购| T9[POS：应付 = 总额 − 收购价]
    T8 -->|回收| T10[选择付款方式付钱给顾客]
    T9 --> T11[入库 TRADE_IN<br/>打印收购单给顾客签名]
    T10 --> T11
```

**规则（新加坡）**

- **GST**：IRAS 把换购当作两笔交易——卖新机照**全价**收 GST，旧机是另一笔收购。所以 POS 里 Trade-in 是一笔"付款"
  （系统付款方式 `Trade-in`，`PaymentMethod.isTradeIn`），**不是折扣**，不会减少 GST。收购价不能大于销售总额（超过请做纯回收）。
- **二手商品经销商规定（Secondhand Goods Dealers）**：记录卖方姓名、证件号码（NRIC / FIN / 护照）、地址；
  每台机先在警方系统查询，查到记录（"RECORD FOUND"）就不能收。系统要求勾选"已查询"并可填查询编号 / booking 编号。
  这两项在 Settings → Trade-ins 可以关掉（给不需要的店），**预设开启**。
- **检查清单**：「iCloud / Google 账号已退出」是必须的（否则机器卖不出去）；其他项目选 OK / Issue，Issue 会记在 IMEI 的备注里。
- **入库**：每台写一条 `TRADE_IN` 流水，`StockUnit.costCents` = 收购价（毛利报表、以后的 GST Gross Margin Scheme 都要用）。
- **收购单（slip）**：80mm 打印，有店名 / 公司 / UEN、卖方资料（证件号码遮住）、机器清单、金额、卖方声明（合法拥有、非偷窃 / 分期中、已删除个人资料）和签名栏。
- **权限**：收银员可以做换购和回收（`tradeins.create`）；完整证件号码只有店主 / 经理看得到（`tradeins.viewIdentity`），其他人只看到后 4 位（PDPA）。
- **退款**：有换购的销售单退款时，退款金额包含抵扣的部分（旧机留在库存）。系统会提醒店员先问经理。
- **Dashboard**：今天的收购数量、抵扣金额，以及"付出去的钱"（按付款方式，例如现金——对钱箱时要扣掉）。
- **Trade-ins 列表**：日期范围（预设最近 30 天；快捷按钮：今天 / 7 天 / 30 天 / 本月 / 今年 / 全部日期）、门店、类型（换购 / 回收）；
  上方显示这段期间的笔数、台数、收购总额、抵扣金额、付出去的钱。**搜索 IMEI、姓名、电话、TI 单号、警方查询编号时会查全部日期**
  （警方或顾客来问旧机时，通常只有 IMEI 或名字），每行显示型号和 IMEI。

> 还没做：GST Gross Margin Scheme 收据（二手机按毛利计 GST）——要先问会计是否申请了 GMS，见 05-roadmap。

## 7. 钱箱 / 现金管理（Cash drawer）

每间门店有自己的钱箱。一次「开钱箱 → 关钱箱」叫一个 **drawer session（`CS-` 单号）**，可以是一天，也可以是一个班次（换班时关掉再开）。

```mermaid
flowchart LR
    O[开钱箱<br/>点钱 = opening balance] --> S[营业<br/>现金销售 / 现金退款 / 现金回收<br/>自动记到这个钱箱]
    S --> M[Cash in / Cash out<br/>开销、存银行、老板拿钱、补零钱<br/>必须写原因]
    M --> S
    S --> C[关店结算 / 关钱箱<br/>按面额点钱（盲点）<br/>输入每台刷卡机 / 银行 app 的总数]
    C --> R[差额：Over / Short / Balanced<br/>留多少零钱给明天，其余拿去存银行 / 给老板]
    R --> O
```

**应有现金（expected）** = 开钱箱金额 + 现金销售（已扣找零）+ 公司客户付的现金（§20）− 现金退款 − 现金回收（buy-back）+ Cash in − Cash out
（换机 §23：只有真正用现金退给顾客的差价才算现金退款）
（`expectedCash`，`src/modules/sales/cash.ts`，有单元测试）

- **开钱箱**：点钱箱里的钱，输入 opening balance。系统会带出上次关钱箱时「留在钱箱的钱」；金额不一样时**必须写原因**（例如"老板昨晚拿了 $100"），钱箱报告上会显示差多少。
- **必须先开钱箱才能卖**（Settings → Cash drawer，预设开启）：没开钱箱时 POS 只显示开钱箱的画面；现金退款、现金回收也需要开着的钱箱。关掉这个设定的店，开着钱箱时一样会记录。
- **Cash in / Cash out**：收银员自己记录（`cash.operate`，所有角色），选类别 + 金额 + 原因：
  - Cash out：付供应商、存银行、老板拿钱、其他。**店里开销不在这里记**，用「Record expense」（§19）：一样从钱箱拿钱，
    但有类别、收据照片，会出现在 Expenses 清单和报表里。
  - Cash in：补零钱（Topup）、老板放钱进来、其他
- **关钱箱（盲点，预设开启）**：按面额输入张数 / 个数（SGD：$100、$50、$10、$5、$2、$1、50¢、20¢、10¢、5¢），也可以只输入总数。
  收银员点完、按「Close drawer」之后才看到应有金额和差额（防止凑数）。店主 / 经理（`cash.viewExpected`）随时看得到应有金额。
  关钱箱时也要填「留在钱箱的零钱」→ 其余算作拿去存银行 / 给老板，并成为下次开钱箱的预设金额。
- **每天关店结算（Settlement）**：关钱箱的同一个画面，下面列出每个非现金付款方式（NETS、Card、PayNow…）。
  每台刷卡机印出当天的 settlement（PayNow 看银行 app），把总数输入进去。系统算的是这个钱箱开着期间
  「销售 + 订金 + 公司客户付款（§20）− 退款」（回收付出去的钱不算，不经过刷卡机；公司发票「On account」的部分
  还没收到钱，也不算）。
  - 当天有用到的付款方式一定要输入；没用到的预设 0。
  - 盲点开启时，收银员看不到系统金额，关了才显示差额（跟现金一样）。
  - Settings → Payment methods 每个非现金方式可以勾 / 取消「Check at closing」（例如 Bank transfer 不用每天对）。
  - 结果存成快照（`CashSettlementLine`：系统、刷卡机、差额），之后不会再变。
- **打印结算单（Z-report，80mm）**：关钱箱后在钱箱报告按「Print settlement」：销售按付款方式、现金计算、点钱明细、
  每个刷卡机的系统 / 刷卡机 / 差额、Cash in/out，最下面收银员和经理签名。
- **每日结算一览**（Cash drawer → End-of-day overview）：选一天，每间店的钱箱关了没有、现金 Over / Short、哪个付款方式
  对不上、当天支出多少。有差额的直接点进去看。
- **关钱箱后不能修改**：差额、点钱明细、刷卡机总数、关钱箱的人和时间都保存在 session 上（快照）。
- **一间店同时只能有一个开着的钱箱**（`CashSession.openOutletId` 唯一）。
- **并发安全**：销售 / 退款 / 回收 / Cash in-out 在自己的交易里用 `FOR SHARE` 锁住开着的钱箱；关钱箱先更新状态（要等进行中的交易完成）再计算总数，所以不会有一笔现金漏算或算到已关的钱箱。
- **报告**（Cash drawer → 点单号）：计算明细、点钱明细、Cash in/out 列表、现金退款 / 回收、每个非现金付款方式的结算（系统 vs 刷卡机）。
- **历史**：按日期、门店查每一次开 / 关钱箱，看差额（Over / Short）、刷卡机有没有对上、开钱箱和上次留下的钱是否一致。
- **Dashboard**：每间店的钱箱状态（开着 / 已关、上次差额；店主 / 经理还看到现在应有多少现金）。

## 8. 多公司 / GST 登记（Companies）

GST 是**按公司（法律实体）登记**的。一个品牌可以有几家公司，有的有 GST、有的没有：

- Settings → **Companies**：公司名称、UEN、是否 GST 登记、GST 号、地址。
- Settings → Outlets：每间门店选它属于哪家公司。
- 门店**没有选公司** → 用 Settings → Business 的资料（只有一家公司的店完全不用设定）。

| 门店属于 | 收 GST？ | 收据 |
| --- | --- | --- |
| 没选公司 | 按 Business 的税率 | Business 的 UEN / GST 号 |
| GST 登记的公司 | 按 Business 的税率（9%） | 品牌名 + 公司名、公司 UEN、公司 GST 号，标题 TAX INVOICE |
| 没有 GST 登记的公司 | **不收**（税率 0） | 品牌名 + 公司名、公司 UEN，没有 GST 号，标题 RECEIPT |

- 计算：`effectiveTax(profile, company)`（`src/modules/outlets/tax.ts`，有单元测试）。POS 画面、结账、收据都用同一个结果。
- 结账时税率和公司资料存进销售单快照——之后改公司设定，旧收据不变。

## 9. 开通新租户（SaaS Provisioning）

```mermaid
sequenceDiagram
    participant Admin as 平台管理员
    participant App as POS SaaS
    participant C as Control DB
    participant PG as PostgreSQL
    Admin->>App: 新增租户（店名、店铺代码、套餐、店主账号）
    App->>C: Tenant(PROVISIONING)
    App->>PG: CREATE DATABASE pos_t_slug
    App->>PG: prisma db push（建表）
    App->>PG: 初始化：商家资料 / HQ 门店 / 店主 / 付款方式
    App->>C: Subscription(TRIALING 14 天)
    App->>C: Tenant → ACTIVE
    App-->>Admin: 完成，店主可以登录
```

## 10. 报表（Reports）

只有店主 / 经理看得到（`reports.view`）。菜单 **Reports**，三个分页，都可以按日期（预设本月）和门店筛选，按 **Download Excel** 下载（每个表一个工作表，金额是数字，可以直接在 Excel 加总、做图）。

| 分页 | 内容 |
| --- | --- |
| Sales & profit | 净销售（含 GST）、毛利与毛利率、GST、退款、折扣、平均单价；**按类型**；每日走势；按门店、按员工、热卖商品（前 20，Excel 有全部）、按分类、按品牌、按付款方式 |
| Stock value | 现在的库存成本和售价（按门店、按商品）；手机在库天数（0–30 / 31–60 / 61–90 / 91–180 / 180+ 天）；放最久的手机 |
| Trade-ins | 这段期间收购的机器：花了多少、之后卖掉多少、卖多少钱（不含 GST）、赚多少、平均几天卖掉、还有多少在库存 |

**计算规则**（`src/modules/reports/sales-report.ts`，有单元测试）

- 营业额不含 GST：每行 `totalCents − taxCents`；成本用销售当时存下的成本（`SaleItem.unitCostCents`）。
- **毛利 = 不含 GST 的营业额 − 卖出商品的成本**。
- **按类型**（不用另外设定 department，直接用商品本来就有的资料自动分）：IMEI / 序号管理的商品 = 设备，再按变体的 Condition 分
  新机 / 二手 / 翻新；按数量管理的 = 配件；维修单的那一行（SKU `SVC-REPAIR`）= 维修；其他服务 = Other services。
  显示每一类的数量、净销售、占总销售的比例、毛利、占总毛利的比例、毛利率（例如配件只占 10% 销售但占 40% 毛利）。
- 退款算在**退款的那一天、那一间门店**：营业额扣掉退款（不含它的 GST 部分，按原销售行比例计算）；回库（RESTOCK）的商品成本也扣回，判定故障（DEFECTIVE）的成本不扣（算损失）。
- **换机**（§23）= 旧单的退款 + 新的销售。按付款方式那一栏多一行 **Exchange**：新单收到的 = 旧单退回的（净额 0）；
  有退差价的，那部分算在实际退款的方式（例如 Cash）。
- 员工业绩按**每一行的销售员**（POS「Sold by」，见 §17）计算：一张单可以分给几个人；以前的单（没有销售员）算收银员。
  某人的「Sales」= 他有份的销售单数（一张单只算一次）；那一行之后的退款也扣他的业绩。各员工加起来 = 总数。
- 库存成本：手机用每一台自己的成本（`StockUnit.costCents`），配件用 SKU 平均成本 × 数量。
- 在库天数：从这台机**最近一次进入库存**（采购收货、收购、库存调整入库、退款回库）开始算；门店之间调货不会重新计算。
- Trade-in 利润 = 之后卖出的价钱（不含 GST）− 收购价；卖出后又退款的不算"已卖出"。
- **公司发票**（§20）也是销售：一样算进营业额、毛利、按门店 / 员工；算在开发票那一天（不是收到钱那一天）。
  付款方式那一栏，还没收到的部分显示为「On account」。
- **销售明细 Excel**（Sales & profit → 「Sales lines (Excel)」）：这段期间每一行销售一列（日期、单号、**Document**（Receipt /
  Invoice）、门店、销售员、收银员、顾客、商品、SKU、IMEI、数量、价钱、折扣、**GST type**（Standard / Zero-rated / No GST）、
  GST amount、含 / 不含 GST、成本、毛利）；退款 / Credit note 是负数的列，算在退款那一天。
  加起来跟报表的净销售、毛利一样。给会计算佣金或对账用（Zero-rated = 出口，会计报 GST 时要分开）。
- 导出 Excel 时，以 `=`、`+`、`-`、`@` 开头的文字会加上 `'`，防止 Excel 把它当成公式执行（CSV / 公式注入）。

## 11. Excel 导入（Import from Excel）

只有店主可以导入（`data.import`）：**Settings → Import from Excel**。按顺序：① 商品（Products）→ ② 期初库存（Opening stock）→ ③ 顾客（Customers）。

- **商品资料是所有门店共用的一份**（`Product` / `ProductVariant` 没有门店栏位），所以调货时两边是同一个 SKU。
- **库存才是按门店的**（`StockLevel`、`StockUnit.outletId`）。期初库存只在开始用系统时做一次：每一行写「哪间店、哪个 SKU、哪台 IMEI / 几个」；之后库存只通过采购收货、调货、销售、收购、库存调整改变。

```mermaid
flowchart LR
    T[下载模板] --> F[在 Excel 填好]
    F --> U[上传 → 检查<br/>什么都不存]
    U --> R{每一行<br/>✓ 新增 / ⏭ 已存在 / ✕ 要改}
    R -->|有 ✕| F
    R -->|全部 ✓ 或 ⏭| I[Import<br/>同一个档案再检查一次<br/>一个交易：全部成功或全部不存]
    I --> H[导入记录 IMP-…]
```

**防止数据被弄乱的规则**

1. **固定模板**：系统产生的 .xlsx 模板，表头固定，附「How to fill in」说明；IMEI、SKU、电话等栏位预设为「文字」格式（不会变成 3.57E+14、不会吃掉开头的 0）。期初库存模板另附 **Outlets**（门店代码）和 **SKU list**（现有 SKU）可以复制。
2. **先检查，什么都不存**：上传后逐行检查，显示第几行、什么问题。**只要有一行 ✕，就不能导入**。
3. **导入时再检查一次**：按 Import 时同一个档案在交易里重新检查（不相信之前的检查结果——这段时间系统资料可能变了），有任何问题整批取消。
4. **全部成功或全部不存**：一个数据库交易；中途出错 → 什么都没有存。
5. **只新增，不覆盖**：SKU 已存在、同一个型号 + 容量 + 颜色 + 成色已存在、电话已存在 → 跳过（⏭），**系统原有资料不会被改**（价钱不同也不改，会注明系统里的价钱）。
   **但资料对不上就是错误（✕），不会默默跳过**：SKU 已存在、可是这一行的商品名称 / 品牌 / 类型 / 容量 / RAM / 颜色 / 成色和系统里的不一样（例如把 iPhone 的 SKU 填在 Galaxy 那一行）；或者同一个型号在系统里已经有别的 SKU、这一行却填了另一个 SKU。比较时不分大小写、多余空格不算。
6. **库存走正常流程**：每间门店一张库存调整单（`ADJ-…`，原因「期初库存」，备注写导入单号），用 `receiveStock` 入库，库存流水、IMEI 历史都有记录；以前卖出过的 IMEI 可以重新入库（标示 "Sold before — received again"），还在库存 / 在途 / 故障的 IMEI 不行。
7. **严格检查**：IMEI 校验码（Luhn）、档案内重复（IMEI、SKU、条码、电话）、门店代码存在且启用、SKU 存在且不是服务、手机一行一台、配件数量是整数、价钱是数字（最多 2 位小数，Excel 的 1749.9000000000001 会正确读成 1749.90）、成色只能 A+ / A / B / C / D、电池 0–100、email 格式。
8. **限制**：每个档案最多 5,000 行、5 MB；接受 .xlsx 和 .csv（旧的 .xls 要先另存为 .xlsx）。上传只接受 `application/octet-stream`（和 JSON API 一样防 CSRF），解压有大小上限（防 zip bomb）。
9. **导入记录**：`ImportBatch`（`IMP-` 单号）：谁、什么时候、档名、几行、新增几笔、跳过几笔、建立了哪些库存调整单。

**栏位**

| 导入 | 必填 | 其他 |
| --- | --- | --- |
| 商品 | Product name、Type（Phone / Accessory / Service）、Selling price | Brand、Category（新的会自动建立）、Storage、RAM、Colour、Condition（New / Used / Refurbished）、SKU（空白 = 自动产生）、Barcode、Cost price、Min stock。同名 + 同品牌的行 = 同一个商品的不同 SKU |
| 期初库存 | Outlet code、SKU；手机：IMEI / Serial no.（一行一台）；配件：Quantity | Cost price (each)（空白 = SKU 的成本）、Grade、Battery %、Notes |
| 顾客 | Name、Phone | Email、Notes。电话按最后 8 位比对（`+65 9123 4567` = `91234567`） |

表头可以是别的系统常用的名称（例如 IMEI、Qty、Price、Mobile），顺序不限；不认识的栏位会被忽略并列出来。

## 12. 预留（Reservations）与预购（Pre-orders）

两样**完全分开**的东西：各自的菜单、列表、单号、页面。左边菜单的数字 = 这间门店**还没完成**（没取货、没取消）的单数。

| | **Reservations**（预留） | **Pre-orders**（预购） |
| --- | --- | --- |
| 是什么 | 店里**有货**的东西，先收订金帮顾客留着 | 店里**还没货**的型号（例如新机发布前），先收订金帮顾客订 |
| 单号 | `RSV-2026-00001` | `PRE-2026-00001` |
| 加商品 | 扫 IMEI / 序号，或打商品名称 / SKU 后选一台；配件打名称 | 打型号名称 / SKU（不能扫库存里的手机 —— 那是预留） |
| 库存 | 手机 `IN_STOCK → RESERVED`；配件马上扣出来留着（`HOLD`）—— 别人买不到 | 开单时不动库存；**到货**后在单上按 **Arrived — scan IMEI**（手机 → `RESERVED`）或 **Set aside now**（配件 → `HOLD`） |
| 可以取货 | 随时 | 所有手机都分配了 IMEI 之后（列表显示 Waiting · 1/2 arrived / Ready to collect） |
| 日期 | Keep until（默认 7 天，过期显示 Overdue） | Expected / keep until（默认不设） |

```mermaid
flowchart LR
    subgraph RSV[Reservations]
      R1[有货：扫 IMEI / 选配件<br/>收订金] --> R2[RESERVED / HOLD]
    end
    subgraph PRE[Pre-orders]
      P1[选型号<br/>收订金] --> P2[Waiting] --> P3[到货：扫 IMEI / Set aside] --> P4[Ready to collect]
    end
    R2 --> C[POS 取货 /pos?order=…<br/>订金当作付款，先放回可卖再卖出]
    P4 --> C
    R2 & P2 & P4 -.-> X[取消（经理）：退多少由经理决定<br/>预留 / 已到货的全部回到可卖]
```

- 两种共用的规则（同一张表 `CustomerOrder`，用 `kind` = `RESERVE` / `PREORDER` 分开）：
  - **订金是部分货款**：总价 = 每件商品约定价格的总和；订金可以收几次（总额不能超过总价）；日期不能选过去的。
  - **顾客资料必须有名字和电话**。
  - **收据**：单上按 **Deposit receipt** 打印 80mm 订金收据（写明 RESERVATION / PRE-ORDER、每件商品、IMEI 或 Pre-order、总价、每笔订金、GST、余额、日期）。
  - **POS 取货**（全部商品一起取）：按 **Collect at POS** → POS 自动放入每件商品（价格、数量锁定），带出顾客，订金当作一笔付款（系统付款方式 `Deposit`，
    `PaymentMethod.isDeposit`）。结账时服务器在同一个交易里：锁定单 → 检查每件商品都在购物车 → 手机 `RESERVED → IN_STOCK`、留着的配件放回（RELEASE）→
    正常卖出（SALE）→ 单改为已取货、记下销售单号。必须在单所属的门店取货。
  - **修改**（Change reservation / Change pre-order，所有员工，必须在所属门店）：加 / 删商品、改价格 / 数量、改日期、改备注；**订金留在原单**
    （不用取消再开新单：取消要经理、要退钱再收钱、订金 GST 要冲回再报、单号也变了）。加的商品要符合那一种（预留只能加有货的，预购只能加型号）。
    删掉的手机 / 配件回到可卖。新总价不能低于已付订金（那种情况要取消并退款）。每次修改（包括到货）都记在 `OrderChange`，单上的 **Changes** 显示；
    改了商品 / 价格 / 日期之后，提示重新打印订金收据。
  - **价格写法**：只写价格 / Total（不写 incl. GST）；有 GST 的门店，单上才显示订金里包含的 GST。
  - **取消**：只有经理 / 店主（`orders.cancel`）。输入要退回多少（0 = 全部没收），选退款方式，写原因；预留的手机、留着的配件全部回到可卖；
    没收的金额记在单上（`forfeitedCents`）。
  - **库存**：留着的配件用 `HOLD` / `RELEASE` 流水（单据 `RESERVATION`），库存报表的可卖库存不包括它们，另外显示「Accessories set aside for customers」。
    `npm run inventory:check` 会检查：每台 `RESERVED` 手机都属于一张进行中的单；留着的配件数量 = 流水里的 HOLD − RELEASE。
  - **钱箱**：现金订金、现金退订金都算进当时开着的钱箱（`OrderPayment.cashSessionId`）；钱箱的应有现金 = … + 现金订金 − 现金退订金。
  - **GST（IRAS）**：订金如果是货款的一部分，**收到时就要报 GST**（就算以后可能退回）。每笔订金存下它包含的 GST（`OrderPayment.taxCents` = 金额 × 税率 ÷ (1 + 税率)，
    用门店所属公司的税率）。报表的「GST for the period」= 销售 GST + 收到订金的 GST − 退回订金的 GST − 本期取货的订金 GST（那部分以前已经报过）。**请和会计确认。**
- **旧资料**：分开以前开的单（`ORD-` 单号）由 `npm run tenants:sync` 自动处理：单件格式搬到 `CustomerOrderItem`；还有商品没到货的变成 Pre-order，其余是 Reservation。
  旧网址 `/orders/…` 会自动转到正确的页面。
- Dashboard 分开显示：Reservations（进行中、过期）和 Pre-orders（已到货可取、还在等货）；顾客页面显示他的预留和预购。

## 13. 维修单（Repairs）

菜单 **Repairs**。一张维修单（`RJ-` 单号）= 一位顾客 + 一部**顾客自己的**设备。顾客的设备**不进库存**（不是我们的货）；
我们的库存手机要修，用 IMEI 状态 `IN_REPAIR`（见 03-inventory-states.md），两者不要混用。

```mermaid
flowchart LR
    R[接单 RECEIVED<br/>检查中] --> Q[报价 QUOTED<br/>等顾客回复]
    R --> P[维修中 IN_PROGRESS]
    Q -->|顾客同意| P
    P --> W[等零件 WAITING_PARTS] --> P
    R & Q & P & W --> S[外送 SENT_OUT<br/>外面师傅修] --> P
    P & W & S --> D[修好 / 修不好<br/>READY 等取机]
    D -->|有费用| POS[POS 结账<br/>/pos?repair=…] --> C[COLLECTED]
    D -->|没有费用| H[Hand back] --> C
    D -->|Reopen| P
    R & Q & P & W & S & D -.->|经理取消| X[CANCELLED]
```

- **接单**（所有员工，`repairs.manage`）：顾客名字 + 电话（必填，报价和「修好了」要通知）、设备、IMEI（可选）、问题、
  **收机时的状况**（开机、屏幕裂、背盖裂、外框刮花、进水迹象、Face ID / Touch ID、相机：Yes / No / Can't test）、
  留下的配件（SIM 卡托、手机壳…）、估价、预计完成日期、员工备注。保存后打印 **维修单**（80mm）：顾客签名的那一联（含条款），
  下面剪下一张 **标签** 跟着手机（单号、顾客、设备、问题）。
- **我们卖出的手机**：输入的 IMEI 如果是我们卖出去的，维修单会显示那张销售单和日期（查保修）。
- **收费项目**（报价 = 这些项目的总和，含 GST）：
  | 类型 | 说明 | 库存 |
  | --- | --- | --- |
  | Labour / service | 工钱，例如 Screen replacement | — |
  | Part from stock | 从**当前门店**的库存拿零件（按数量管理的商品，例如屏幕、电池） | 加入时马上扣库存（`REPAIR_PART`）；删掉这一行 = 没用到，退回原门店（`REPAIR_PART_RETURN`） |
  | Part bought for this job | 为这单特地买的零件，只记成本 | — |
  零件可以收 0 元（已含在工钱里）。状态 `READY` 之后不能改收费，要先 **Reopen**。
- **外送维修**：Send to outside repairer → 填师傅 / 店名；回来时填 **对方收我们多少钱**（`vendorCostCents`，算进成本）。
- **修好**：Ready for pickup → 选 Repaired / Could not repair。修不好可以只收检查费（改收费项目）或 0 元。
- **通知顾客**：报价和「可以取机」都有 **WhatsApp** 按钮（自动填好讯息，员工按发送；号码用 Settings 的国家区号）。
- **取机付款**：维修单按 **Collect at POS** → POS 自动放入一行系统商品 **Repair service**（SKU `SVC-REPAIR`，价格 = 收费总额，
  不能改价，可以打折），带出顾客，可以再加配件。结账时服务器在同一个交易里：锁定维修单 → 检查状态 `READY`、同一门店、价格没变 →
  这行销售的说明 = `Repair RJ-… · 设备 — 工作内容 · 90-day warranty`，**成本 = 零件成本 + 外送费用**（毛利报表因此正确）→
  维修单改为 `COLLECTED` 并记下销售单号。GST 照一般销售计算；现金进当时的钱箱。
- **Repair service 是系统商品**（`Product.isSystem`）：POS 搜索不到、不能编辑、只能通过维修单卖出。
- **没有费用**：Hand back (no charge) → `COLLECTED`，不开销售单。
- **取消**（经理 / 店主，`repairs.cancel`）：顾客不修了、拿回设备、不付钱。已经扣掉的库存零件**不会自动退回**（可能真的用掉 / 弄坏了）——
  没用到的要先删掉那一行。
- **成本 / 毛利**只有经理 / 店主看得到（`repairs.viewCost`）。毛利和报表一样**不含 GST**（门店有 GST 才扣）；
  画面上只写「Customer pays」，有 GST 的门店才多显示一行「Includes GST」。
- **设定**（Settings → Repairs）：默认保修天数（90 天，0 = 没有）、维修单条款（空白 = 系统默认的新加坡常用条款）。
- 每次状态改变、备注都记在 **Timeline**（`RepairUpdate`）。Dashboard 显示店里的维修单：可取机、过了预计日期、等零件、外送中；顾客页面显示他的维修记录。
- 报表：维修收入在销售报表里（商品 Repair service、分类 Repairs），毛利已扣零件和外送成本。

## 14. 品牌 / 分类（Products → Brands / Categories）

品牌和分类各有**一份统一的清单**，在菜单 **Products → Brands / Categories** 管理（看：所有人；改：经理 / 店主 `products.manage`）。

- **商品指向清单里的那一项（用 id）**，不是各自存一份名字。所以 **改名**（例如 Apple → Apple 1）之后，所有用它的商品、商品列表、POS 搜索、
  报表（按品牌 / 分类）、Excel 下载都马上显示新名字。已经开出的收据是单据，不会改（收据本来也不印品牌）。
- **名字不能重复**：比较时不分大小写、不管多余空格（`Apple` = `apple` = `APPLE `）。新增或改名时如果撞名，会提示用 Merge。
  只改自己的大小写（`apple` → `Apple`）可以。
- **Merge（合并）**：清理重复的（例如以前打字打出 `Apple` 和 `Aple`）：把这一项的所有商品搬到要保留的那一项，然后删掉这一项。
  清单里只差大小写 / 空格的会标黄提醒。
- **Delete**：只有没有商品用的才可以删；有商品用的请用 Merge。
- **商品表格**：Brand / Category 改成从清单选（下拉），旁边 **+ New** 可以直接新增（同名的会直接选现有的）。
- **商品列表**可以按品牌 / 分类筛选（也可以选 No brand / No category 找出还没分好的商品）；清单上的商品数量点进去就是筛选好的列表。
- **Excel 导入**：Brand / Category 栏的名字和清单比对（不分大小写），没有的会新增，检查结果会列出「will be added to Products → Brands」请先核对拼写。

## 15. 员工、角色与所属门店（Settings → Users / Roles）

**目的**：每个员工只在自己的门店做事，避免 A 店的人收错货、卖错店、做了不属于自己门店的单；店主自己开账号、调店、升职、改权限。

**账号（Settings → Users，只有店主）**
- 名字、**登录 ID**（3–30 个小写字母 / 数字，可以有 `.` `-` `_`，例如 `mandy`、`mandy.hq`；登录时不分大小写）、email（可选，也可以用来登录）、密码。
- **角色**：决定能做什么。**所属门店**：勾一间或几间，或者「All outlets」（区域经理，包括以后新开的店）。店主一定是所有门店。
- **Starts at**：登录后先在哪一间（只有一间的人看不到切换门店）。
- 离职：取消「Active」（不能删除，以前的单据照样显示他的名字）。不能停用自己、不能改自己的角色；至少要留一个启用中的店主。
- 改了角色或门店：员工下一个页面就生效，不用重新登录。

**角色（Settings → Roles，只有店主）**
- 开店时有 Owner / Manager / Cashier 三个角色，权限跟以前一样。Owner 拥有全部权限，不能改、不能删。
- 店主可以打勾 / 取消 Manager、Cashier 的权限，或者新增角色（可以「Start from」复制一个现有角色再改），例如：
  技师（只做维修）、资深收银员（多了退款）、区域经理（报表 + 采购，配合多间门店）。
- 员工 / 角色、门店、商家设置（付款方式、公司、GST…）只有店主能管，**不能**给其他角色（防止员工给自己加权限）。
- 有人在用的角色不能删，先把他们改成别的角色。

**门店规则（在 service 层检查，不只是隐藏按钮）**

| 动作 | 要求 |
| --- | --- |
| 结账、钱箱、回收 / 换购、预留预购、接维修单 | 在**当前门店**做（当前门店一定是自己的门店之一） |
| 开进货单、收货 | 进货单的门店是自己的门店（每间店自己下单） |
| 退货给供应商、记录供应商回复 | 寄出的门店是自己的门店 |
| 记录支出、加收据照片 | 支出的门店是自己的门店（现金支出要那间店的钱箱开着） |
| 开公司发票 | 「Issued from」的门店是自己的门店（货从那间店出） |
| 收公司客户的付款、作废付款 | 付的每一张发票的门店都是自己的门店（现金要当前门店的钱箱开着） |
| 公司之间的调货发票 | 调货的发出或收货门店是自己的门店 |
| 改型号 / 成色 | 那台手机现在所在的门店是自己的门店（一次只能改同一间门店的机） |
| 改成本（§25） | 那台手机现在所在的门店是自己的门店；还要看得到成本（`reports.view`） |
| 补发票成本（§26） | 进货单的门店是自己的门店；还要看得到成本（`reports.view`） |
| 调整单的成本更正（§27） | 调整单的门店是自己的门店；还要看得到成本（`reports.view`） |
| 改平均成本（§28） | 记录在自己现在所在的门店；还要看得到成本（`reports.view`） |
| 盘点（§22） | 盘点的门店是自己的门店（点货 `inventory.count`，完成 `inventory.adjust`） |
| 换机（§23） | 旧销售单的门店是自己的门店（跟退款一样）；新的在当前门店卖出 |
| POS「Sold by」 | 只能选这间门店的在职员工（指定这间门店、所有门店或店主） |
| 库存调整、改 IMEI 状态 | 那间门店 / 那台手机现在所在的门店是自己的门店 |
| 调货 | 只能从自己的门店发出（发到任何门店）；只有收货门店的人能收；没到的货由发出或收货门店的经理处理 |
| 退款 | 销售单的门店是自己的门店（例：A 店的收据拿到 B 店退，要 A 店的人或管两间店的经理处理）；退回的货进当前门店 |
| 改维修单 | 维修单的门店是自己的门店 |
| 补印 / 寄收据 | 销售单的门店是自己的门店 |
| Excel 期初库存 | 每一行的门店都要是自己的门店 |

**看得到什么**
- 销售、钱箱、维修、回收、预留预购、进货单、调货、库存流水、调整、报表、Dashboard、顾客的购买记录：只有自己门店的（选单里有「All my outlets」= 自己所有的门店）。
- **各门店的库存数量**（Inventory → Stock by outlet、IMEI 查询）：所有门店都看得到，方便告诉顾客别间店有货。
- **成本**：画面上大多数地方要「看报表」（`reports.view`）才显示成本。另外，搜索产品、扫 IMEI 查询、POS 选哪一台、
  公司发票扫 IMEI 这些系统接口，只有工作上会接触成本的人才收到成本：看报表、采购（看或管）、库存调整、维修成本
  （`canSeeCosts`）。其他人（例如预设的 Cashier）收到的成本一律是 0，成本根本不会到他的浏览器（用开发工具也看不到）。

**升级旧资料**（`npm run tenants:sync` 自动做，可以重复执行）：每个人按旧的固定角色得到同名角色；店主 = 所有门店；
经理 / 收银员 = 他原来的默认门店（没有默认门店的经理 = 所有门店，避免进不了系统）；登录 ID 用 email @ 前面那段（重复的加数字）。

## 16. 退货给供应商（Purchasing → Supplier returns）

**用途**：新机开箱就坏（DOA）、故障、送错货、多送的货，退回给供应商，换货或拿退款 / Credit note。单号 `SR-2026-00001`。

```mermaid
flowchart LR
    A[建立退货单<br/>货离开库存] --> B[SENT<br/>等供应商回复]
    B -->|每一行记录回复| C[SETTLED]
    B -->|取消| X[CANCELLED<br/>货回到原来的状态]
```

**建立**（Purchasing → Supplier returns → New supplier return，要 `purchasing.manage`，寄出门店要是自己的门店）
1. 选供应商、寄出门店、原因（Defective / DOA / Wrong item / Excess / Other），可填供应商的 RMA 号码、备注。
2. 手机扫 IMEI（可以一次贴很多个）：系统马上检查——要在这间门店、状态是可售 / 暂扣 / 故障，而且**从哪个供应商进的就退给哪个**
   （有进货记录时检查；不对会显示「bought from …」）。配件搜商品、填数量；从顾客退款拿回来、本来就不在库存的故障配件
   勾「Not in stock」（不再扣库存）。
3. 每一行可以改「预计退款 / pc」（预设 = 成本）和故障说明。
4. 储存：一个事务内 IMEI `→ RETURNED`（可售的写 `SUPPLIER_RETURN` 流水、库存 −1；暂扣 / 故障的本来就不算可售，只改状态），
   配件库存 −数量。可以印 **Return note**（A4，两份：随货给供应商签收）。

**供应商回复**（详情页 → Record supplier's answer，每一行都要选）
| 回复 | 结果 |
| --- | --- |
| Credit note / refund | 货留在供应商那边；填实际退款金额（预设 = 这些行的预计金额）和 Credit note 号码 |
| Replaced | 换来的货马上入库（`SUPPLIER_REPLACEMENT`），**成本 = 退回那件的成本**；手机要扫新 IMEI（修好原机寄回 = 扫同一个 IMEI） |
| Rejected — came back | 货回来：IMEI 回到寄出前的状态（可售 / 暂扣 / 故障，原因也恢复）；配件回库存（「Not in stock」的不回） |

- 取消（还在 SENT 才可以）= 全部像「Rejected」一样回来。结算后不能再改、不能取消。
- 已退款的 IMEI 以后供应商又卖回来：收货 / 收购时会重新启用同一条记录（历史都在）。
- v1 不做供应商应付账款：退款金额记录在退货单上，财务对账用 Credit note 号码。

## 17. 销售员（POS「Sold by」）

**用途**：收银的人不一定是卖的人。业绩算给真正卖的人。

- POS 购物车上方 **Sold by**：预设是登录的人，可以选这间门店的其他员工（指定这间门店、所有门店或店主，在职的）。
  改它 = 整张单都算给这个人；购物车有两行以上时，每一行下面也可以单独选（例：手机算阿明，配件算收银员）。
- 只有一个员工的门店不显示这个选项。
- 存在每一行 `SaleItem.salespersonId`；销售单详情 / 列表显示「sold by …」（跟收银员不同时）。结账时 server 再检查一次。
- 报表 → By staff：按销售员计算（§10）；退款扣回那一行的销售员。
- 升级：`npm run tenants:sync` 把以前所有销售行的销售员设为当时的收银员（可以重复执行）。

## 18. 改型号 / 成色（Inventory → Adjustments → Change model / condition）

**用途**：新机被激活了要当二手卖（New → Used SKU）、收货时选错颜色 / 容量 / 型号。

1. 扫一个或多个 IMEI（同一间门店；`IN_STOCK` / 暂扣 / 故障 / 送修中都可以），选新的 IMEI SKU。
2. 可选：这几台自己的售价（不选 = 用新 SKU 的售价）、成色（Keep as it is / 不分级 / A+…D）。
3. 储存 → 一张库存调整单（原因 Model / condition changed，备注自动写「IMEI… → 新型号」）；每台写一条 `StockUnitEvent`
   「Model changed: 旧 → 新」；可售的写两条 `SKU_CHANGE` 流水（旧 SKU −1、新 SKU +1，按这台的成本）。
- 成本、进货记录、销售历史都跟着这台机，不会变。预留中、已卖出、在途、已退供应商的不能改。
- 只改成本（不改型号）：IMEI 页 → Change cost（§25）。

## 19. 支出（Expenses）

**用途**：店里平时的开销——Lalamove 送货、文具、收据纸、饮料、清洁用品、Grab…，有收据照片，月底给会计。单号 `EXP-2026-00001`。

**记录**（菜单 Expenses → Record expense，或钱箱页面的「Record expense」；权限 `expenses.record`，开店时收银员和经理都有）
1. 门店（只能选自己的门店）、类别、做什么、付给谁（可不填）、金额。
2. **怎么付**：
   - **Cash**：从这间店开着的钱箱拿钱，同一个交易写一笔 Cash out（类别 Expense），钱箱的应有现金马上减少、关钱箱时对得上。
     钱箱没开就不能选现金。
   - **PayNow / Card / Bank transfer…**：不动钱箱，可以选日期（例如补记昨天的 Lalamove，不能是未来、不能超过一年前）。
3. **收据照片**：「Take photo」用手机相机拍，「Choose photo」从相册选；手机先把照片缩小（最长边 1600px 的 JPG，
   约 200–400 KB）再上传。每笔最多 5 张。照片存在这家店自己的数据库里，只有那间门店的员工看得到。
   系统按档案内容检查（只收 JPG / PNG / WebP），不接受其他档案。

**修改 / 作废**（`expenses.manage`，开店时只有经理）
- 「Edit details」：改类别、做什么、付给谁。金额、付款方式、门店不能改：作废再重记。
- 「Void」（要写原因）：支出留着（划掉、显示 Voided），不算进总数。
  - 现金支出作废 = 钱放回同一个钱箱（Cash in「Expense voided」），**只能在那个钱箱还开着时**作废。
  - 钱箱已经关了就不能作废（关了的钱箱是快照）；如果钱真的拿回来了，用 Cash in 记。
- 照片：加照片的人或经理可以删。

**清单 / 报表**（Expenses）：日期范围（预设最近 30 天，有 Today / This month / Last month…）、门店、类别、付款方式、搜索；
总数、现金 / 其他方式、按类别 / 付款方式 / 门店的小计；「Download Excel」（每笔一行 + 按类别 / 付款方式 / 门店的总数）。

**类别**（Expenses → Categories，`expenses.manage`）：开店预设 Delivery / Lalamove、Stationery & supplies、Food & drinks、
Transport、Repairs & maintenance、Cleaning、Utilities & phone、Other。可以新增、改名（不分大小写不能重复）、隐藏（旧支出照样显示）；
没用过的可以删。

**升级旧资料**（`npm run tenants:sync`，可以重复执行）：以前在钱箱记的「Cash out · Shop expense / Delivery」自动变成现金支出
（Other / Delivery / Lalamove），连回原来那笔 Cash out，所以 Expenses 清单有以前的记录、钱箱金额不变。

**新权限怎么给旧的角色**：`PERMISSION_DEFS` 里新加的权限可以写 `like`（类似的旧权限）。`tenants:sync` 时，每个角色**只处理一次**：
有 `cash.operate` 的角色得到 `expenses.record`，有 `cash.viewExpected` 的得到 `expenses.manage`。处理过的记在
`Role.knownPermissions`，之后店主在 Settings → Roles 怎么改都不会被改回来。

## 20. 公司发票（Company invoices / B2B）

**用途**：批量卖货给其他公司（本地的批发客户、外国的公司），给他们正式的 **Tax invoice**，可以赊账（之后用银行转账付）。
单号：发票 `INV-2026-00001`，收款 `PR-2026-00001`。菜单 **Company invoices**（`invoices.view` 看，`invoices.manage` 开发票 / 收款，
开店时只有经理和店主有）。

```mermaid
flowchart LR
    C[公司客户<br/>UEN / GST 号 / 地址 / 几天付款 / 信用额度] --> I[开发票 INV-<br/>货马上出库存]
    I -->|当场付了一部分 / 全部| P1[付款记在发票上<br/>现金进钱箱]
    I -->|没付的| A[On account<br/>欠款 = balance]
    A --> R[收款 PR-<br/>分配到哪几张发票]
    A --> CN[Credit note<br/>退货 / 减价，从欠款扣]
    R --> S[Statement / 账龄<br/>What they owe]
    CN --> S
```

**公司客户**（Company invoices → Company customers → New company）
- 公司名、联系人、UEN、GST 号、地址、国家（外国公司填）、电话、email、**几天付款**（credit terms，例如 30 天）、**信用额度**（可不填）。
- 公司客户就是 `Customer`（`isBusiness`），一样出现在顾客资料里；发票上的公司资料是开发票时的**快照**（之后改地址，旧发票不变）。

**开发票**（Company invoices → New invoice）
1. **Bill to**：选公司（或当场新增）；可以填对方的 PO 号码、送货地址（跟账单地址不同时）。
2. **Issued from**：货从哪间门店出，那间门店的公司（§8）印在发票上、它的 GST 设定决定收不收 GST。
   一般有一间专门处理批发的门店 / 公司：**系统记住每个人上次选的门店**，下次自动带出。
3. **Prices typed**：价钱是**含 GST** 还是**不含 GST**（加在上面），每张发票自己选。没有预设批发价——每张单自己打价钱。
4. **Export — GST 0% (zero-rated)**：卖给外国公司（出口）勾这个，GST 0%，发票上写 Zero-rated。门店的公司没有 GST 登记时本来就不收 GST。
5. **Days to pay**：预设 = 这个公司的 credit terms，可以改。到期日 = 今天 + 天数（到期日当天还不算迟，第二天才是 Overdue）。
6. **Items**：手机**扫 / 贴 IMEI**（可以一次贴几十个），同一个型号合成一行、打一个价钱；配件搜商品、填数量。
   IMEI 要在 Issued from 那间门店、可售（`IN_STOCK`）。**Sold by**：业绩算给谁（§17）。
7. **Payment**：当场付了多少（PayNow / 银行转账 / 现金…，可填参考号码）；**剩下的自动记「On account」**（欠款）。
   - 超过信用额度时**只提醒**（显示现在欠多少 + 这张），确认后还是可以开。
   - 现金付款要当前门店的钱箱开着，进钱箱（§7）。
8. 储存：一个事务内开发票、货出库存（IMEI → SOLD，流水 `SALE`）、记录付款。发票就是一张 `Sale`（`kind = INVOICE`），
   所以报表、销售列表、销售员业绩、IMEI 历史都有它。

**打印**（发票详情 = 销售单详情）
- **Print invoice**（A4）：GST 登记的公司 = **TAX INVOICE**（有 GST 号、GST 金额），没有登记的 = INVOICE。同型号的机合成一行，
  下面列出所有 IMEI。最下面是 Settings → Business 的 **「How to pay (company invoices)」**（银行户口、PayNow UEN…），
  这段文字开发票时存进快照。
- **Delivery order**（A4）：同一张单，没有价钱，有签收栏（随货）。发票和送货单可以一起打印。

**收款**（公司页面 → Receive payment）
- 填收到多少、怎么付（银行转账 / PayNow / 支票 / 现金…）、参考号码、哪一天收到（现金一定是今天，进今天的钱箱）。
- 预设**先付最旧的**（到期日最早的）；也可以自己选付哪几张、各付多少。不能多过他们欠的钱。
- 储存：`CustomerPayment`（PR-）+ 每张发票一条 `PaymentAllocation`，发票的欠款（`balanceCents`）减少。
- 可以打印 **Official receipt**（A4）。
- **作废付款**（要写原因）：欠款加回去。现金付款只能在同一个钱箱还开着时作废（关了的钱箱是快照）。

**Credit note**（退货 / 减价）
- 在发票（销售单详情）按 Refund，退款方式选 **「Take off what they owe (credit note)」** = 从欠款扣，不用真的还钱；
  最多扣到欠款为 0。已经付清的部分要退钱，就用其他方式（PayNow、现金…）退。
- 退回的货照一般退款（§4）处理：回库存或判定故障。可以打印 **CREDIT NOTE**（A4：原发票号码、退了什么、不含 GST 的金额和 GST）。

**看欠款**
- **Invoices**：所有发票，按门店、公司、状态（Unpaid / Partly paid / Overdue / Paid）、日期、搜索（单号、公司、PO、IMEI）。
- **What they owe**（Receivables）：每个公司欠多少，按账龄分：Not due / 1–30 / 31–60 / 61–90 / 90 天以上，超过信用额度的标出来。
- **公司页面**：资料、欠款、账龄、还没付清的发票、**Statement of account**（选日期：期初欠款、发票 +、付款 −、Credit note −、
  每一行后的余额）、**Print statement**（A4，寄给公司对账）。
- 销售报表的 By payment method 里，没收到的部分显示为「On account」；之后收到的公司付款不在销售报表，看 What they owe /
  Statement。钱箱结算（§7）会算进当天收到的公司付款。

**规则**（`src/modules/sales/invoices.ts` 纯函数，有单元测试；`invoices.service.ts`）
- 欠款 `Sale.balanceCents` = On account 的金额（`creditCents`）− 收到的付款（没作废的分配）− Credit note 扣的。
  `npm run inventory:check` 会检查这个等式，以及每笔付款都完全分配到发票上。
- 同一个公司的收款会锁住那个公司（`FOR UPDATE`），两个人同时收款也不会多扣。
- 「On account」是系统付款方式（`PaymentMethod.isCredit`），只用在公司发票，POS、回收、支出都选不到它。
- 发票的详情页不显示 POS 收据的打印 / Email（80mm 收据），它用自己的 A4 文件。

## 21. 公司之间的调货发票（Inter-company invoices）

**用途**：每间门店可以属于不同的公司（§8）。HQ（A 公司）调货给另一间门店（B 公司）= A 公司卖给 B 公司，会计需要一张发票。
单号 `ICI-2026-00001`。只是文件：**不记录公司之间有没有付钱**。

1. 调货照常做（§2）：发出 → 收货（可以分几次）→ 没到的货由经理处理。
2. 调货**收完 / 处理完**（RECEIVED / CLOSED）后，如果两间门店属于不同的公司，调货详情页会出现 **Inter-company invoice**：
   - 价钱 = **成本**（调货时每件的成本），只算**真正收到的**（没到的、退回发出门店的不算）。
   - **加不加 GST 每次自己选**（只有发出的公司有 GST 登记才可以加；系统记住上次的选择当预设）。
   - 按「Issue inter-company invoice」→ 一张 A4 发票：From（发出公司：名称、UEN、GST 号、地址、门店）、Bill to（收货公司）、
     每个型号一行（数量、成本、IMEI）、小计、GST、总数，标题 TAX INVOICE（有加 GST）或 INVOICE。
3. 开错了（例如 GST 选错）：**Void**（要写原因）再重新开。一张调货同时只有一张有效的发票。
4. **清单**（Transfers → Inter-company invoices）：按日期、门店看所有调货发票（作废的也列出），**Download Excel** 给会计
   （每张一行 + 「By company」：哪家公司卖给哪家公司，几张、成本、GST、总数）。

- 权限：`transfers.manage`，而且是发出或收货门店的员工。两间门店都没选公司（都用 Business 的资料）= 同一家公司，不需要发票。
- 公司资料、税率、成本都是开发票时的快照，之后改设定不会变。
- 手机（IMEI）的价钱用调货单上那一行的成本。收货单补了发票成本（§26），调货单那一行也会更正；已经开的调货发票不会自己改，
  补成本时系统会列出来，**Void 再重开**就是新的成本。

## 22. 盘点（Inventory → Stocktakes）

**用途**：手机店最怕少机。定期（例如每个月底，或换班 / 换店长时）把一间门店的货全部点一次，系统列出少了什么、多了什么，
经理决定怎么处理，所有差异变成**一张库存调整单**（原因 Stock count）。单号 `ST-2026-00001`。

```mermaid
flowchart LR
    S[开始盘点<br/>选门店 + 范围] --> C[员工扫 IMEI<br/>配件扫条码 +1 或输入数量]
    C --> V[经理看结果<br/>找不到的 / 不该在这里的 / 配件差异]
    V --> D{每一项怎么处理}
    D --> A[完成：一张 ADJ 调整单<br/>状态 COMPLETED，之后不能改]
    S -.-> X[取消（要写原因）]
```

1. **开始**（`inventory.count`，所有角色预设都有）：选门店（只能是自己的门店）和范围：IMEI 商品 / 配件 / 两者，可以再选分类、品牌
   （例如只点 Apple 手机）。**一间门店同时只能有一个进行中的盘点**（`Stocktake.countingOutletId` 唯一）。
2. **点货**：
   - 扫 IMEI / 序号（也可以一次贴一整列）：每台只算一次，重复扫会提示「already counted」。扫到的结果马上显示，有声音提示：
     ✓ Counted；或者 Not in the system、At another outlet（显示在哪间店）、On a transfer、Sold（显示销售单号）、Written off、
     Returned to the supplier、In repair、Not part of this count（范围外）。IMEI 校验码不对的不记录。
   - 配件：扫条码 = +1，或直接输入数量。**系统会记住输入那一刻的系统数量**，所以盘点期间照常营业也没问题
     （点完之后卖掉的不会变成差异）。
   - 扫错可以删掉那一笔。
   - **盲点**：只有 `inventory.count` 的员工看不到系统应有多少、哪些没找到，只看到自己点了什么（防止照着系统填）。
3. **看结果 / 完成**（`inventory.adjust`，店主 / 经理）：
   - **Not found（应在但没扫到）**：系统应在这间店的机（In stock、Reserved、On hold、Defective；送修中的不算）。每台选：
     Leave as it is（先不动，再找找）/ Put on hold (missing)（暂扣，备注「Missing · ST-…」）/ Write off (lost)（报损）。
     预留中的只能先不动（要先处理预留单）。可以一次全部设成同一个动作。
   - **Check these（扫到但不该在这里）**：Not in the system → 可以 **Add**（选型号 + 成本，入库）；Written off → **Add back**
     （找回来，用原来的型号和成本回库）；其他的只显示提示（别间店的 → 做调货；Sold → 查那张销售单；在途 → 去收货；
     已退供应商 → 查退货单；送修中 → 在 IMEI 页放回库存）。
   - **配件**：差异 = 点到的 − 点的那一刻系统的数量，加减到现在的库存（扣的时候最多扣到 0）。没点的配件预设不动；
     勾「… count them as 0 (remove from stock)」= 有库存但没点到的当作 0（全部扣掉）。
   - 下面显示差异的成本金额（多 / 少多少钱）。按 **Complete** → 一个交易里做完所有处理，生成一张调整单（原因 Stock count，
     备注「Stocktake ST-…」），盘点变成 COMPLETED，结果存成快照（每一行做了什么、多少钱）。
4. **取消**：开始盘点的人或经理，要写原因。已扫的记录保留（可以看），但不改任何库存。
5. **Excel**（完成后）：Summary、Results（每一项的处理和金额）、Scans（每一笔扫描）。

- 盘点期间门店照常卖货、调货；没找到的机如果后来卖掉或调走了，它就不再算「应在」。经理已经对它选了处理方式的话，
  完成时会提示「changed meanwhile — refresh」，重新整理再看一次（不会把卖掉的机报损）。
- `npm run inventory:check` 多一个检查：进行中的盘点占着它的门店，完成 / 取消的不占。

## 23. 保修与换机（Warranty / Exchange）

### 保修（Warranty）

- **预设天数**（Settings → Business → Warranty on what you sell）：新机 365 天、二手 30 天、翻新 90 天、配件 0（不保修）。
  按商品变体的 Condition 决定；**商品可以有自己的天数**（Products → 商品 → Warranty (days)，空白 = 用店的预设，0 = 不保修）。
  服务（Service）和维修单那一行没有保修（维修有自己的保修天数，§13）。
- **卖出时存成快照**（`SaleItem.warrantyDays` / `warrantyUntil`）：之后改设定不会影响已经卖出的。
  保修到期日 = 销售那一天 + 天数（例：12 月 2 日卖、30 天 → 保修到 1 月 1 日，当天还在保修内，1 月 2 日起过期）。
- 收据每一行印「Warranty until 1 Jan 2027」；销售单详情也显示。
- **IMEI 页**（Inventory → IMEI / Serial → 点 IMEI）有 **Warranty** 一栏：什么时候卖的、卖给谁、保修到哪天、还剩几天 / 过期几天，
  已经拿回来（退款 / 换机）的显示「Brought back」；我们修过的（维修单，已取机）也列出维修保修。

### 换机（Exchange）——一张单完成

**用途**：顾客拿回买的东西（故障保修、或者改变主意），换另一台 / 另一个。**不用先退款再开新单**。

1. POS → **Exchange**（或在销售单详情按 **Exchange at the POS**）→ 扫顾客拿回来的 IMEI，或输入收据号码。
   系统找到那张销售单：每一行显示还能拿回多少、**保修状态**（In warranty · 剩几天 / Warranty ended … / No warranty）。
2. 勾要拿回的（数量）、选状况：**Defective**（故障，预设，不回可售库存）或 **Back to stock**（好的，可以再卖），写原因
   （会印在退款上，例如「No sound from speaker (warranty)」）。按「Use $… for the new item」。
3. 扫新的机 / 配件（照常 POS 操作）。总数下面显示 **Exchange −$…**：
   - 新的比较贵 → 顾客补差价（照常收钱：现金、NETS…）。
   - 一样 → 不用付。
   - 新的比较便宜 → 显示 **Pay back to customer $…**，选退回方式（现金、PayNow…），不能再加付款。
4. 按 **Complete exchange** → 一个交易里：
   - 旧单做一张退款（`RF-`）：拿回的商品按选的状况回库 / 标记故障；旧单变成部分 / 全部退款。
     退款的方式是系统的 **Exchange**（全部用来买新的）；有退钱时用选的方式（现金从这间店的钱箱出）。
     `Refund.exchangeCents` = 用来买新的那部分，`Refund.exchangeSaleId` = 新的销售单。
   - 新单照常卖出（新的保修从今天开始算），付款有一笔 **Exchange**（参考：`RF-… · 旧收据号码`）+ 补的差价。
   - 顾客：没输入的话用旧单的顾客。
5. 收据印 **EXCHANGE** 一段：拿回的东西（IMEI）、来自哪张收据、抵了多少；有退钱的印「Paid back to you (Cash) $…」。

- 规则：要 `sales.refund`（店主 / 经理）+ `pos.sell`；**旧单的门店必须是自己的门店**（跟退款一样，§15）。
  换机单不能同时有 trade-in、预留 / 预购、维修取机（分开做）。公司发票不能在 POS 换（开 credit note + 新发票，§20）。
  拿回来的那台不能又当新的卖出去。金额按原来付的价钱（含 GST，跟退款一样按比例）。
- GST：旧的销售按退款冲回，新的销售全额算 GST（跟两张单一样，只是一次做完）。
- 钱箱（§7）：只有真正退给顾客的**现金**才算「现金退款」；Exchange 不是付款方式，不出现在 POS 的付款按钮和关店结算里。
- 报表（§10）：付款方式多一行 **Exchange**：收到 = 退回（净额 0）；旧单的退款算在换机那一天。

## 24. 卖的时候才定价（Price at sale）

**用途**：手机的价钱一直在掉，不能设一个固定售价；每次卖的时候才输入。

- 商品设定（Products → 商品）勾 **Price at sale**（服务不能勾）。商品上的价钱变成只是参考（Guide）。
- **POS**：加进购物车时价钱是**空的**，红框 + 「Enter price」；没输入价钱不能结账（系统也会拒绝 0 元）。
  下面显示 **Last sold $… · 日期（门店）**（这个型号最近一次零售卖多少钱，按「use」可以直接带入）和 Guide 价。
  搜索结果、选 IMEI 的清单显示「Price at sale」，不显示价钱。
- **自己有售价的 IMEI**（例如二手机入库时填了这台的售价）照常带出那个价钱。
- **预留 / 预购**：加商品时价钱也是空的，要输入跟顾客谈好的价钱才能储存；取货时用单上谈好的价钱。
- **公司发票**：本来就要输入价钱；这种商品不能是 0（其他商品 0 元会问是不是免费）。

## 25. 改成本（IMEI 页 → Change cost）

**用途**：一台手机的成本错了或者变了。不管它是进货、trade-in、期初库存、盘点多出来补入库的，也不管有没有卖掉。

在 IMEI 页按 **Change cost**，选一种：

| | 打错了（The cost was wrong from the start） | 成本变了（The cost changes from now on） |
|---|---|---|
| 例子 | 收货 / trade-in / 期初库存时打错（100 打成 10） | 供应商降价补偿、修理加了成本 |
| 改什么 | 这台机 + **还是旧成本**的销售单那一行（毛利更正）+ 调货单那一行 | 只改这台机，过去的单不改 |
| 什么状态可以 | 任何状态：在库存、预留、送修、在途、**已卖出**、报损、退供应商 | 只限还在手上的：In stock、Reserved、In repair、On hold、Defective |
| 记录 | 调整单（Cost changed，备注「Cost corrected · IMEI · 原因」）+ 一条成本更正记录 | 调整单（Cost changed，备注 = 原因） |

1. 输入新成本，选一种，按 **Check**：先显示会改到什么，例如「profit corrected on HQ-2026-000123」、「1 transfer line」。
   已经开的公司之间调货发票（§21）会列出来，要 Void 再重开。
2. 写原因（必填），按 **Save cost**。
- 两种都会在 IMEI 历史写「Cost changed / Cost corrected · 原因」（不写金额，看不到成本的员工也看不到），在库存流水写一条
  **Cost changed**（数量 0，`unitCostCents` = 新成本，备注「旧 → 新」）。IMEI 页的 **Cost changes** 一栏（只有看得到成本的人）列出每次修改。
- trade-in 单上付给顾客的钱**不会改**——那是已经付出去的钱，改的只是这台机的成本。
- 权限：`inventory.adjust` + 看得到成本（`reports.view`），而且那台机现在所在的门店是自己的门店（卖掉的 = 卖出的门店）。
- 很多台一起错：进货的用收货单的 **Enter invoice costs**（§26），期初库存 / 盘点补入库的用调整单的 **Correct costs**（§27）。

## 26. 补发票成本（进货单 → 收货单 → Enter invoice costs）

**用途**：货先到、供应商的发票后到（先用成本 0 收货），或者收货时成本打错了。发票到了，把正确的成本补上，**已经卖出的毛利也一起更正**。

1. Purchasing → Purchase orders → 打开进货单（清单上有红色 **No cost** 的就是还没补的）→ 下面的收货单（GRN）按 **Enter invoice costs**。
2. 每一行输入发票上的成本，填供应商的发票号码（会显示在收货单上），可以写备注。
3. 按 **Check**：先看会改什么（什么都还没存）：
   - **手机（IMEI）**：这批货里**成本还是旧成本**的每一台都改成新成本——不管现在是在库存、预留、送修、暂扣、故障、调货途中、
     **已经卖出**、报损还是退了供应商。已经另外改过成本的（例如在 IMEI 页 Change cost）**不动**，会列出来让你自己看。
   - **已卖出的（C）**：那几台的销售单那一行的成本（`SaleItem.unitCostCents`）也改成新成本 → 报表的毛利正确了
     （列出是哪几张收据）。之后如果退款 / 换机，也用新的成本。
   - **调货**：这些手机的调货单那一行的成本也更正；已经开的公司之间调货发票（§21）会列出来，要 **Void 再重开**。
   - **配件（数量商品）**：系统不知道卖掉的是哪一批，所以**估算这批货还剩多少在库存**（先进先出：现在的库存 − 这批之后再进的货，
     最多是这批的数量），只把还在的部分按新成本重新计算**平均成本**；已经卖掉的配件成本不改。
4. 按 **Save costs** → 一个交易里全部改好：
   - 一张库存调整单（原因 **Cost changed**，备注「Invoice costs · GRN-… · invoice …」）；每台改了的手机一条 **Cost corrected**
     历史（不写金额）+ 一条库存流水 **Cost changed**（数量 0，备注「旧 → 新」）；配件一条流水（数量 0，平均成本 旧 → 新）。
   - 收货单那一行和收货单总数、进货单那一行（原本也是旧成本的话，之后再收这张单的货就用新成本）和进货单总数。
   - 收货单下面显示 **Cost corrections** 记录：几时、谁、旧 → 新、改了几台、更正了几张销售单 / 调货单、平均成本。
5. 改错了可以再做一次：只有**还是上一次成本**的才会再改。

- 权限：`purchasing.manage` + 看得到成本（`reports.view`），而且是这张进货单门店的员工。
- 过去的报表会跟着变（毛利更正了）；关店结算、收据不受影响（里面没有成本）。

## 27. 调整单的成本更正（Inventory → Adjustments → 打开一张 → Correct costs）

**用途**：期初库存（手动或 Excel 导入）、Found、盘点多出来补入库的成本整批打错了，例如 Excel 的成本那一栏整列错了。

1. Inventory → Adjustments → 打开那张调整单（现在每张调整单都有自己的页面：做了什么、哪几台 IMEI、每个多少钱）。
2. 有带货入库的调整单（Adjustment +）会有 **Correct costs**：每一行 = 一个型号 + 入库时的成本，输入正确的成本，写原因（必填）。
3. **Check** → **Save costs**，做法跟收货单补发票成本（§26）一样：
   - 手机：这一行里**还是旧成本**的每一台都改（包括已卖出、调走、报损的），已卖出的销售单那一行毛利更正，调货单那一行也更正；
     另外改过成本的手机不动，会列出来。
   - 配件：估算这批还剩多少在库存（先进先出），只重算还在的部分的平均成本；卖掉的不改。
4. 调整单页面显示 **Cost each**：改过的显示新成本和「came in at 旧成本」；下面有 **Cost corrections** 记录（几时、谁、旧 → 新、
   改了几台、哪几张销售单、平均成本、原因）。可以再改：从这一行现在的成本开始改。

- 权限：`inventory.adjust` + `reports.view`，而且是调整单门店的员工。
- 只有带货入库的调整单可以改成本（报损、改状态、改成本本身的调整单没有入库成本）。

## 28. 产品页：进货记录和平均成本（Products → 打开一个产品）

**用途**：配件用平均成本，平均之后就看不出每一批是什么价钱进的。产品页把每一批的进货价都列出来；平均成本也不能随便改。

只有看得到成本的人（`reports.view`）才看到下面这些；看不到成本的人连产品表单的 **Cost** 一栏都没有（服务器也不会把成本传给他的浏览器）。

1. **Stock & costs**：每个 SKU 的库存（所有门店）、成本、最近一次进货（价钱 · 日期 · 供应商）。
   - 配件：成本 = **平均成本**（每一件库存值多少、卖出时的成本）。
   - 手机：每一台 IMEI 有自己的成本（IMEI 页改）；这里的成本只是「平常的成本」，开新采购单时预填用，可以在表单直接改。
2. **Purchase history**：每一次进来的货，新的在上面（最多 100 行）：日期、SKU、从哪里来（供应商，或者 Opening stock / Found /
   Stock count 等调整原因）、单号（收货单 GRN 连到采购单，调整单 ADJ 连到调整单页面）、门店、数量、**每件成本**。
   后来补发票成本或更正过的，显示现在的成本和「came in at 当时的成本」。Trade-in 收的手机看 Trade-ins。
3. **改平均成本（配件）**：有过库存的配件，产品表单的成本变成只读（显示 average）。要改就按 **Change average cost**：
   输入新的平均成本 → **Check**（显示库存几件、库存价值 旧 → 新）→ 写原因（必填）→ **Save average cost**。
   - 记录：一张调整单（原因 **Cost changed**，备注「Average cost · SKU · 原因」，在你现在所在的门店），一条库存流水
     （数量 0，备注「Average 旧 → 新 · 原因」）。
   - 之后卖出用新的平均成本；**以前的销售单不改**。下次进货还是照公式重新平均。
   - 产品页 **Average cost changes** 列出平均成本的每一次改变：手动改的、补发票成本、调整单更正，几时、谁、旧 → 新、原因、单号。
   - 还没有过库存的新 SKU，成本可以在表单直接填（第一次进货时平均成本 = 那一批的成本）。
- 权限：看 = `reports.view`；改平均成本 = `inventory.adjust` + `reports.view`。
- 跟 §26、§27 的分别：那两个是「某一批的成本打错了」，连已卖出的毛利一起更正；这里是直接定一个新的平均成本，过去的单不动
  （例如供应商给了 credit note、期初库存的成本是估的）。


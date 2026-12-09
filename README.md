# POS SaaS · 手机店收银与库存系统

多门店手机店 POS（Point of Sale）+ 库存管理系统，设计成 **SaaS**：每家客户（租户）有自己独立的数据库。

| | |
| --- | --- |
| 技术栈 | Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · PostgreSQL 16 · Prisma 7 · Docker |
| 架构 | Modular Monolith（模块化单体）+ Database-per-Tenant |
| 设计文档 | [`docs/`](docs/)：架构、ERD、库存状态机、业务流程、路线图 |

## v1 功能

- **① 商品**：品牌 / 分类 / 型号，SKU = 颜色 × 容量 × RAM × 成色（新机 / 二手 / 翻新）；“颜色 × 容量”一键生成多个 SKU
- **② 库存**：每台手机按 IMEI / 序列号追踪（完整生命周期）、各门店库存矩阵、库存流水、低库存提醒、库存调整（期初入库 / 报损 / 故障）、改型号 / 成色（新机激活转二手、收错型号）、
  改成本（还在手上的机：供应商降价补偿、收货输错）；货先到、发票后到：收货单补发票成本，已卖出的毛利也一起更正
- **盘点（Stocktake）**：扫 IMEI、配件扫条码或输入数量（员工盲点），系统列出找不到的、不该在的、配件差异，经理决定报损 / 暂扣 / 入库，一张调整单完成
- **③ 采购**：供应商、采购单、分批收货（扫描或一次贴上多个 IMEI，确认前有预览清单；二手机逐台填成色和电池健康）、移动加权平均成本、
  退货给供应商（DOA / 故障 / 送错货 → 供应商回复退款、换货或拒收；Return note 打印）
- **④ 调货**：草稿 → 发出（在途）→ 目的门店逐台扫描收货（可以分几次收）；没到的货由经理处理（遗失报损 / 退回发出门店）；寄错或坏了可一键开反方向调货单
- **⑤ POS 收银**：扫 IMEI / 条码 / 搜索、改价与折扣、拆单付款（Cash / NETS / Card / PayNow…）、找零、顾客资料、80mm 热敏收据（结账时快照，补印显示 REPRINT）、部分 / 全额退款、「Sold by」业绩算给真正卖的员工（每一行可以不同）、
  卖的时候才定价（价钱常变的手机：必须输入，显示上次卖多少）
- **保修与换机**：新机 / 二手 / 翻新 / 配件的保修天数（商品可自订），收据印保修到期日，IMEI 页查保修；
  换机一张单完成（旧的退回、新的卖出，补差价或退差价）
- **电子收据**：结账时填顾客 email 自动寄出（可重发）、顾客专属收据链接（可存 PDF）、WhatsApp 按钮（免费）
- **二手机收购（Trade-in）**：POS 换购（旧机抵扣，GST 照全价）、纯回收（现金 / PayNow 付给顾客）、IMEI 查历史、检查清单、
  卖方证件 + 警方查询记录（可在 Settings 关掉）、收购单打印给顾客签名
- **多公司 / GST**：门店可以归属不同公司（有 / 没有 GST 登记）；只有一家公司的店不用设定
- **Excel 导入**：商品、期初库存（IMEI / 配件数量）、顾客——下载模板、上传先检查（什么都不存）、全部正确才导入、只新增不覆盖
- **报表**：销售 / 毛利（按日、门店、销售员、商品、分类、品牌、付款方式）、库存价值和在库天数、二手机收购利润，可下载 Excel
- **公司发票（B2B）**：批发给其他公司（本地 / 外国）：公司客户（UEN、GST 号、付款天数、信用额度）、贴 IMEI 开发票、
  价钱含或不含 GST、出口 0%、A4 Tax invoice + Delivery order、赊账（On account）、收款、Credit note、对账单、账龄
- **公司之间的调货发票**：不同公司的门店调货后，按成本开 A4 发票（加不加 GST 自己选），清单和 Excel 给会计
- **支出（Expenses）**：Lalamove、文具等开销——现金从钱箱拿、或 PayNow / 卡 / 转账，类别、手机拍收据照片、作废、Excel 给会计
- **钱箱 / 现金管理**：每间店开钱箱（opening balance）才可以卖、Cash in / out（补零钱、存银行、老板拿钱）、关钱箱按面额盲点、
  每晚结算（每台刷卡机 / PayNow 的总数对系统、打印 Z-report、各店每日结算一览）、
  自动算应有现金和差额（Over / Short）、历史报告、Dashboard 看各店钱箱
- **SaaS**：平台管理后台（开通租户、暂停 / 启用）、套餐限制（门店数 / 员工数）
- **员工与权限**：登录 ID（或 email）登录；角色可以自己改和新增（Settings → Roles）；每个员工只在自己的门店操作、只看到自己门店的单据和报表（库存数量所有门店都看得到）

## 快速开始（本地测试）

**第 1 步：安装两个软件（只需一次）**

- **Node.js 22**：https://nodejs.org （下载 LTS 版本安装）
- **Docker Desktop**：https://www.docker.com/products/docker-desktop/ （Mac 选 Apple Silicon / Apple chip）。
  安装后打开 Docker Desktop，等它显示 **Engine running**。

**第 2 步：在终端（Terminal）依次执行**

```bash
git clone https://github.com/AhHau92/pos-saas.git
cd pos-saas
npm install
docker compose up -d db
npm run setup
npm run dev
```

**第 3 步：** 浏览器打开 http://localhost:3000

说明：

- `docker compose up -d db` 启动 PostgreSQL 数据库（以后开机后要用系统，先打开 Docker Desktop，再执行这一行，或 `npm run db:up`）。
- `npm run setup` 会自动建立 `.env`（并生成随机 `SESSION_SECRET`）、建表、建立套餐和平台管理员，以及一个有示范数据的 demo 店铺。可以重复执行。
- 已经下载过代码，要更新到最新版：见下面「更新到最新版」。
- Mac 的终端（zsh）复制命令时，请一行一行复制上面框里的命令，不要把说明文字一起贴进去。

**不想装 Docker？** 可以用 [Postgres.app](https://postgresapp.com)：安装后点 **Initialize**，然后把 `.env` 里的两行改成（`你的Mac用户名` 换成终端提示符 `@` 前面那个名字）：

```bash
CONTROL_DATABASE_URL="postgresql://你的Mac用户名@localhost:5432/pos_control"
TENANT_DATABASE_URL_TEMPLATE="postgresql://你的Mac用户名@localhost:5432/{db}"
```

> 已经有自己的 PostgreSQL？同样修改这两行即可（数据库用户需要 `CREATEDB` 权限）。

### 更新到最新版

在 `pos-saas` 文件夹，一行一行执行（先打开 Docker Desktop）：

```bash
git pull
npm install
npm run tenants:sync
npm run dev
```

`npm run tenants:sync` 会把新的数据表 / 字段加到每个店铺的数据库（不会删除资料）。

### Demo 账号

| 用途 | 网址 | 店铺代码 | 登录 ID（或 Email） | 密码 |
| --- | --- | --- | --- | --- |
| 店主（所有门店） | /login | `demo` | `owner`（owner@example.com） | demo1234 |
| 经理（只管 HQ） | /login | `demo` | `mandy`（manager@example.com） | demo1234 |
| 收银员（只在 Toa Payoh） | /login | `demo` | `cathy`（cashier@example.com） | demo1234 |

> 从旧版本升级的 demo 店铺：登录 ID 是 email @ 前面那段，即 `owner`、`manager`、`cashier`（Settings → Users 可以改）。
| 平台管理员 | /platform | – | `.env` 的 PLATFORM_ADMIN_EMAIL | `.env` 的 PLATFORM_ADMIN_PASSWORD |

### 建议测试流程

1. 用 **owner** 登录 → Dashboard 看今日销售、在途调货、低库存
2. **POS**：搜索 `iphone` → 选一台 IMEI → 再扫条码 `8880000000017`（保护贴）→ 付款选 NETS + Cash → 完成 → 打印收据
3. **Sales**：打开刚才的单 → 退款（选“Back to stock”或“Defective”）
4. **Inventory → IMEI / Serial**：点进任何一台，看完整生命周期（收货 → 调货 → 销售 → 退款）
5. **Purchasing**：打开 `PO-…-00001`（部分收货）→ Receive goods → 512GB 那行贴上测试 IMEI（换行、逗号、空格分隔都可以），
   下面会列出每一台，数量和金额即时更新：
   ```
   359900000005007, 359900000005015
   ```
6. **Transfers**：有一张 HQ → TPY 的“在途”调货单。登出，用 **cashier@example.com** 登录（Toa Payoh）→ Receive items →
   只收一部分（例如保护贴改成 6）→ 单据变成 Partially received。再用 **owner** 打开同一张单，在 Missing items 选“Return to HQ”或“Lost”
7. **Inventory → Adjustments**：用 “Stock in · Opening stock” 录入期初库存（更多测试 IMEI：`359900000005023`、`359900000005031`、`359900000005049`）
8. **收据快照**：先打印一张新单的收据 → **Settings** 改店名、UEN、GST 号、收据页脚 → 再打印同一张：内容不变，而且印着 `*** REPRINT ***`；新的单才用新资料
9. **电子收据**：设定好 email（见下面）→ POS 结账时在顾客栏填 email → 完成后自动寄出；**Sales** 打开该单可重发、按 WhatsApp
10. **多公司 / GST**：**Settings → Companies** 新增两家公司（一家勾 GST registered 并填 GST 号，一家不勾）→
    **Settings → Outlets** 把 HQ 归到有 GST 的公司、TPY 归到没有 GST 的公司 → 在两间店各卖一单：TPY 的单没有 GST，收据标题是 RECEIPT
11. **换购（Trade-in）**：POS 加一台新机 → 按 **Trade-in** → 输入旧机 IMEI（测试用：`351234560000119`、`351234560000226`、`351234560000333`）
    → 选型号、成色、电池、价钱，检查清单「账号已退出」选 OK → 填卖方姓名、证件、地址，勾警方查询 → Apply →
    应付金额 = 总额 − 收购价，GST 不变 → 完成 → 按 **Trade-in slip** 打印收购单
12. **纯回收**：**Trade-ins → Buy a device** → 输入 IMEI `351234560000440` → 选付款方式（例如 Cash）→ 完成 →
    Dashboard 的 “Trade-ins today” 会显示付出去的现金。用一台**卖出过**的 IMEI 测试：系统会显示我们哪天卖给谁
13. **钱箱**：打开 **POS** → 如果这间店还没开钱箱，会先要求点钱（opening balance）→ 开了才可以卖。
    **Cash drawer** 页面：按 **Cash out** 记一笔开销（例如 $12.50 买清洁用品）→ 卖一单现金 → 按 **Close drawer**，
    按面额输入张数（盲点：收银员关了才看到差额）→ 报告显示应有、点到、Over / Short。用 cashier@example.com 登录试试盲点
14. **报表**：用 owner 登录 → **Reports** → 看本月的销售和毛利、按员工、热卖商品 → 换到 **Stock value**、**Trade-ins** → 按 **Download Excel**
15. **Excel 导入**：owner 登录 → **Settings → Import from Excel** → ① Products 按 **Download template** → 填两三行（故意填错一个价钱）→ 上传：
    看到 ✕ 的行和原因、不能导入 → 改好再上传 → **Import**。② Opening stock 模板里有 Outlets 和 SKU list 可以复制，IMEI 用
    `351234560000556`、`351234560000663`（数量栏空白），配件填 Quantity。导入后在 **Inventory → Adjustments** 看到「期初库存」调整单
16. **顾客**：菜单 **Customers** → 搜索 `9123 4567` → 点进 Jason Lim 看购买记录和买过的 IMEI；按 **Edit** 修改资料
17. **IMEI 状态**：Inventory → IMEI / Serial → 点一台在库存的手机 → **Change status** → Send to repair（填 In-house）→
    回到 POS 扫这个 IMEI：显示 “in repair … cannot be sold”；再 Change status → Back to stock 就可以卖了。也可以试 Put on hold（展示机 / 待检查）
18. **预留**：菜单 **Reservations → New reservation** → 填顾客电话和名字 → 扫一台在库存的 IMEI，再打配件名称（例如 case）加入 →
    订金 $300（Cash）→ Save → 打印 Deposit receipt；左边菜单 Reservations 旁边出现数字 1；去 POS 扫这个 IMEI：显示 reserved 卖不出去。
    按 **Change reservation** → 删掉一件、加另一台手机（订金不变）；再按 **Collect at POS** → 付余款完成，菜单的数字消失。
    **预购**：菜单 **Pre-orders → New pre-order** → 搜一个型号加入 → 收订金 → Save；列表显示 Waiting · 0/1 arrived；
    到货后（先进货 / 调货进来）在单上按 **Arrived — scan IMEI** → 变成 Ready to collect → **Collect at POS**。
    再开一张，用 owner 试 **Cancel**（退一部分、没收一部分）
19. **维修单**：**Repairs → New repair** → 顾客电话和名字、设备、问题、收机状况 → **Save and print ticket**（顾客签名联 + 剪下的标签）→
    在维修单加 **Labour**（Screen replacement $80）和 **Part from stock**（选一个配件，库存马上 −1）→ **Give quote** → **WhatsApp quote** →
    **Customer approved** → 试 **Send to outside repairer** → **Back — ready for pickup**（填外送成本、选 Repaired）→
    **Collect at POS** → 付款完成；用 owner 看维修单的成本和毛利
20. **品牌 / 分类**：菜单 **Products → Brands** → Add brand「Apple」→ 再加「apple」会被挡住 → 把 Apple **Rename** 成「Apple 1」→
    回到 Products 列表，所有 Apple 的商品都显示 Apple 1；加一个「Aple」并给一个商品用，再用 **Merge…** 合并到 Apple 1
21. **报表按类型**：Reports → Sales & profit 最上面的 **By type**：新机、二手机、配件、维修各卖了多少、占多少销售和毛利（Excel 也有 By type 工作表）。
    报表没数据的话，先执行 `npm run demo:activity`：给 demo 店铺加上最近 30 天的示范营业数据（进货、各分店销售、回收、维修、退款、
    换机、一批先到货后补发票成本的手机，今天还有一张预留和一张预购），再选 **Last 30 days**
22. **员工与门店**：owner 登录 → **Settings → Users** → 新增一个人（登录 ID `tina`，角色 Cashier，只勾 ORC）→ 登出，用 `tina` 登录：
    左上角只有 ORC、Sales / 报表只看到 ORC 的单；Inventory → Stock by outlet 还是看得到每间店的库存。
    再用 `mandy`（只管 HQ）登录 → Purchasing → New purchase order：收货门店只能选 HQ；Sales、Reports 只有 HQ 的资料。
    **Settings → Roles** → New role「Technician」，Start from 不选，只勾 Repairs 那组 → 把 tina 改成 Technician → 她下一个页面就没有 POS 了
23. **退货给供应商**：**Purchasing → Supplier returns → New supplier return** → 供应商选 Demo Distributor、门店 HQ、原因 DOA →
    扫一台 HQ 在库存的 iPhone（例如 `359900000000040`；选错供应商会显示「bought from …」）→ 再搜 `charger` 加 2 个 →
    **Send back to supplier**：手机变成 Returned to supplier、库存少了。按 **Print return note** 看 A4 退货单。
    再按 **Record supplier's answer**：手机选 **Replaced**，扫新 IMEI `359900000005056`；充电器选 **Credit note / refund**，
    填 Credit note 号码 → Save：新手机进库存（成本跟原来那台一样）。再开一张、按 **Cancel return**：货全部回来
24. **Sold by（销售员）**：用 owner 在 HQ 开 POS → 购物车上方 **Sold by** 选 Mandy Manager（只列出这间店的员工）→
    加两样东西，第二行下面的 **by** 改回 Owner → 结账。Sales 打开这张单：每一行显示 sold by；**Reports → By staff** 按销售员算业绩
25. **改型号 / 成色**：Inventory → IMEI / Serial → 点一台在库存的 iPhone 16 Pro → **Change model / condition** → 选另一个 SKU
    （同型号另一个颜色 = 收错颜色；或二手 SKU = 激活过）→ 可以勾 Own selling price、成色选 A → **Save adjustment**：IMEI 页面显示
    「Model changed: … → …」，Stock by outlet 新机少 1、二手多 1，成本不变
26. **支出**：在手机上打开系统 → 菜单 **Expenses → Record expense** → 类别 Delivery / Lalamove、写「Lalamove HQ → TPY」、金额 $23.50、
    Paid by 选 **Cash (from the drawer)** → **Take photo** 拍收据 → Save。回到 **Cash drawer**：Cash in / out 多了一笔 Expense，应有现金少了 $23.50。
    再记一笔 PayNow 的、日期选昨天：不影响钱箱。经理按 **Void**：现金那笔的钱回到钱箱。**Download Excel** 看给会计的表
27. **每晚结算**：POS 用 NETS 卖一单、Card 卖一单 → **Cash drawer → Close & settle** → 点现金，下面每个付款方式输入「刷卡机的总数」
    （故意让 Card 少 $1）→ 关掉：报告显示 Card Short $1.00 → 按 **Print settlement (Z-report)**。**End-of-day overview** 看每间店今天的结算
28. **销售明细**：Reports → Sales & profit → **Sales lines (Excel)**：每一行销售 / 退款，有 Sold by、Document（Receipt / Invoice）、
    GST type（Standard / Zero-rated / No GST），给会计算佣金
29. **公司发票（B2B）**：先到 **Settings → Business** 填「How to pay (company invoices)」（银行户口、PayNow UEN）→
    **Company invoices → Company customers → New company**（UEN、GST 号、地址、Days to pay 30、Credit limit $5,000）→
    **New invoice**：Issued from HQ、选这家公司、Prices typed 选 Before GST (GST added) → 贴两个在库存的 IMEI（同型号合成一行）打价钱，
    再加 10 个保护贴 → Paid now 填 $500（PayNow）→ Save。打开 **Print invoice**（TAX INVOICE、IMEI、付款方式）和
    **Delivery order**。回到公司页面：欠多少、账龄 → **Receive payment**（Bank transfer，付一部分）→ 欠款变少，**Print statement**。
    在发票按 **Refund** 退 2 个保护贴，方式选「Take off what they owe (credit note)」→ 欠款再少 → **Print credit note**。
    再开一张给外国公司（Country 填 Malaysia）的，勾 **Export — GST 0% (zero-rated)**。**What they owe** 看每家公司的账龄
30. **公司之间的调货发票**：先照第 10 步把 HQ 和 TPY 归到不同的公司 → 从 HQ 调几台手机到 TPY、全部收货 →
    调货单下面 **Inter-company invoice**：勾 / 不勾 Add GST → **Issue inter-company invoice** → 打印（价钱 = 成本）。按 **Void** 可以重开。
    **Transfers → Inter-company invoices** 看清单、**Download Excel**
31. **盘点**：用 cathy 登录（TPY）→ **Inventory → Stocktakes → New stocktake → Start counting** → 扫 TPY 的一台 IMEI，再扫一台 HQ 的（显示 At another outlet）
    和一个没见过的 `359900000005064`（Not in the system）→ 配件扫条码 `8880000000017` 两次、Clear case 输入数量 → 收银员看不到系统数量（盲点）。
    再用 owner 打开同一张 → **Review & complete**：找不到的那台选 Put on hold，没见过的那台 Add（选型号、成本），
    配件差异显示多 / 少 → **Complete stocktake** → 生成一张调整单（Stock count），按 **Excel** 下载结果
32. **保修**：**Settings → Business → Warranty on what you sell** 看预设（新机 365、二手 30、翻新 90、配件 0）→ 商品页可以填自己的天数 →
    POS 卖一台新机 → 收据每一行印「Warranty until …」→ Inventory → IMEI 页的 **Warranty** 显示还剩几天
33. **换机**：用 owner 或 mandy 在 HQ 开 POS → 按 **Exchange** → 扫刚才卖出的 IMEI（或输入收据号码）→ 勾那台、选 Defective、写原因 →
    **Use $… for the new item** → 扫另一台 → 贵的话照常收差价；拿一个便宜的配件换的话，显示 **Pay back to customer**，选 Cash →
    **Complete exchange**：收据有 EXCHANGE 一段，旧单变成 Refunded（换机），钱箱只少退回的现金。也可以在销售单按 **Exchange at the POS**
34. **卖的时候才定价**：Products → 打开 iPhone 16 Pro → 勾 **Price at sale** → Save → POS 加一台：价钱是空的、红框 Enter price，
    下面显示 Last sold → 不输入不能结账；输入后完成。预留单也要输入价钱
35. **改成本**：Inventory → IMEI / Serial → 点一台在库存的手机 → **Change cost** → 选 **The cost changes from now on** → 输入新成本 →
    **Check**（只改这台机）→ 写原因（例如 Supplier price protection）→ **Save cost**：下面出现 **Cost changes**，
    Inventory → Stock ledger 多一条 Cost changed（数量 —）。再打开一台**已卖出**的 trade-in 手机（Trade-ins → 打开一张 → 点 IMEI）→
    **Change cost** 只能选 **The cost was wrong from the start** → **Check** 显示那张销售单的毛利会更正 → 写原因 → Save：
    销售单的成本跟着变，trade-in 单上付给顾客的钱不变
36. **货先到、发票后到**：Purchasing → New purchase order → 加一款手机，成本填 0（显示黄色提醒）→ 收货扫两台 IMEI（会再问一次成本 0）→
    POS 卖掉其中一台 → 回到进货单（清单和详情显示红色 **No cost**）→ 收货单按 **Enter invoice costs** → 输入发票成本和发票号码 →
    **Check**（显示：1 台在库存、1 张销售单的毛利会更正）→ **Save costs**：收货单下面出现 Cost corrections 记录，
    那张销售单的成本已经是发票成本（Reports 的毛利跟着变），两台手机的 IMEI 页 Cost changes 都有记录
37. **期初库存打错成本**：Inventory → Adjustments → New adjustment → Stock in（原因 Opening stock）→ 一款手机扫 2 台、成本打错（例如 100）→
    Save → POS 卖掉其中一台 → Inventory → Adjustments → 点那张调整单的号码（有自己的页面：做了什么、哪几台 IMEI）→ **Correct costs** →
    输入正确的成本、原因 → **Check**（1 台在库存、1 张销售单的毛利会更正）→ **Save costs**：**Cost each** 显示新成本和「came in at 100」，
    下面有 **Cost corrections** 记录。配件也一样：估算还在库存的部分重算平均成本
38. **进货记录和平均成本**：Products → 打开一款配件（例如手机壳）→ 下面 **Stock & costs** 显示库存、平均成本、最近一次进货；
    **Purchase history** 列出每一批的日期、供应商、GRN、每件成本（补过发票成本的显示「came in at」）→ 表单里这款的 Cost 是只读的（average）→
    按 **Change average cost** → 输入新成本 → **Check**（库存价值 旧 → 新）→ 写原因 → Save：下面 **Average cost changes** 多一行，
    Inventory → Stock ledger 多一条 Cost changed。用 cathy（收银员）打开同一个产品：看不到任何成本
39. **PDF 收据和所有门店地址**：POS 卖一样东西 → Sales → 打开这张单 → **PDF (A4)**：下载一个 A4 PDF（店名、单号、产品、IMEI、总数、付款，
    最下面 **OUR OUTLETS** 列出三间门店）→ **Print** 的热敏收据最下面也有 OUR OUTLETS → **Copy e-receipt link** → 在浏览器打开 →
    **Download PDF** 拿到同一个 PDF（电话只显示后 4 位）。Settings → Receipt → 取消 **List all our outlets on receipts** → 再卖一张：新收据没有门店列表，
    旧收据不变
40. 终端执行 `npm run inventory:check`，确认库存数据全部一致

## 电子收据（Email）设定

寄件设定放在 `.env`（只在你的电脑 / 服务器上，**不会**上传到 GitHub）。用 TextEdit 打开：

```bash
open -e .env
```

在最下面贴上这几行（`SMTP_PASSWORD` 的引号里填邮箱密码），然后存档：

```
SMTP_HOST="mail.你的网域"
SMTP_PORT=465
SMTP_SECURE="true"
SMTP_USER="完整的email地址"
SMTP_PASSWORD="邮箱密码"
```

- `SMTP_HOST` / 端口：问邮箱服务商，或在 Mac「邮件」App → 设置 → 账户 → 服务器设置 → 发件服务器（SMTP）里看。端口 465 用 `SMTP_SECURE="true"`；587 用 `"false"`。
- 密码里如果有 `$`，要写成 `\$`。
- 存档后**重新启动** `npm run dev`（Ctrl + C 停止，再执行一次）。
- 测试：`npm run mail:test`（寄一封测试信给自己），或 **Settings → E-receipt email → Send test email**。
- 寄件人名称 = Settings 里的店名；顾客回复会寄到 Settings 里的店铺 Email。
- 邮件里的「View / save receipt」链接要等系统放上网（有网址，并在 `.env` 设 `APP_URL`）后，顾客的手机才打得开；在自己电脑测试时只有本机能打开。
- 没设定 email 也可以正常收银：顾客 email 照样保存在销售单，设定好后可在销售单页面补寄。

## 开通真正的店铺

两种方式（会自动建立独立数据库 + HQ 门店 + 店主账号）：

- 平台后台：`http://localhost:3000/platform` → **New tenant**
- 命令行：
  ```bash
  npm run tenant:create -- --slug myshop --name "My Phone Shop" \
    --owner-name "你的名字" --owner-email you@example.com --owner-password "至少8位密码"
  ```

之后登录页的「店铺代码」填 `myshop`。开始使用时，先在 **Settings → Outlets** 建门店、**Users** 建员工，再用 **Inventory → Adjustments → Stock in（Opening stock）** 录入现有库存。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发模式 |
| `npm run build` / `npm start` | 生产构建 / 启动 |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | 单元测试（价格 / 税 / 付款 / 退款 / IMEI / 状态机 / 时区 / 密码） |
| `npm run db:up` / `npm run db:down` | 启动 / 停止本地 PostgreSQL（Docker） |
| `npm run setup` | 首次初始化（`-- --no-demo` 不建 demo 店铺）；会自动建立 `.env` |
| `npm run tenant:create -- …` | 开通新租户 |
| `npm run db:push:control` | 同步 Control DB 表结构 |
| `npm run tenants:sync` | 把 `prisma/tenant/schema.prisma` 同步到**所有**租户数据库 |
| `npm run inventory:check -- --tenant demo` | 检查库存不变量（库存 = 流水、IMEI 数 = 库存数、在途 = 调货单未收…） |
| `npm run demo:activity` | 只给 demo 店铺加最近 30 天的示范营业数据（`-- --days 60` 改天数；已加过要再加一轮用 `-- --again`）。只用卡 / NETS / PayNow，不影响钱箱；只卖它自己进的货 |
| `npm run mail:test -- --to you@example.com` | 测试电子收据的寄信设定 |
| `npm run prisma:generate` | 重新生成 Prisma Client |

## 修改数据库结构

1. 改 `prisma/tenant/schema.prisma`（或 `prisma/control/schema.prisma`）
2. `npm run prisma:generate`
3. `npm run tenants:sync`（或 `npm run db:push:control`）

> v1 用 `prisma db push`（开发快、不需要 migration 文件）。**正式上线前**要改用 `prisma migrate`，见 [`docs/05-roadmap.md`](docs/05-roadmap.md)。

## 部署（Docker）

整套（PostgreSQL + App）用 Docker 跑：

```bash
docker compose --profile app up -d --build
docker compose exec app npm run setup -- --no-demo
```

正式环境请设置环境变量 `SESSION_SECRET`（随机长字符串），以及 `APP_URL`（系统网址，电子收据链接用）和 `SMTP_*`（寄信）。

云端部署：任何支持 Docker 的主机（AWS / GCP / DigitalOcean / 阿里云…）。建议：

- 用托管 PostgreSQL，用户要有 `CREATEDB` 权限
- 前面加 HTTPS 反向代理（Nginx / Caddy / 云负载均衡）；HTTPS 下 Cookie 自动 `Secure`
- 环境变量参考 `.env.example`；健康检查：`GET /api/health`
- 每日备份每个租户数据库（`pos_t_*`）和 `pos_control`

## 项目结构

```
docs/                 设计文档（先看这里）
prisma/control/       Control DB schema（租户 / 套餐 / 订阅）
prisma/tenant/        Tenant DB schema（业务数据）
scripts/              setup、开通租户、同步表结构、库存检查
src/app/              页面（(app) 后台、pos、receipt、platform）+ API（api/**）
src/components/       UI 组件
src/lib/              数据库连接、认证、权限、错误、金额、时区、单号
src/modules/          业务模块：tenant · settings · outlets · users · products ·
                      inventory · purchasing · transfers · sales · reports
tests/                单元测试
CLAUDE.md             给 Claude Code 的开发规则
```

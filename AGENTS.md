# Lotmi — Repository & Engineering Guidelines

本文件是 **Lotmi 多店铺经营与利润控制台** 后续开发与自动化维护的执行入口。详细工程规范见 `docs/开发规范.md`，财务口径见 `docs/财务口径说明.md`。

## 1. 核心红线（只参考，绝不复制旧代码）

- 原项目 `D:\Desktop\ozon-seller-order` 仅作为 **平台 API 协议细节与跨境财务不变量** 的业务参考。
- **严禁直接拷贝旧项目的表结构、业务脚本、路由代码或历史 CSS**；所有代码、表结构和 UI 均在 `d:\Desktop\Lotmi` 按新架构独立实现。

## 2. 模块化单体架构与目录边界

后端 (`backend/app/`) 与前端 (`frontend/src/`) 均采用高内聚 **Modular Monolith**：

- `backend/app/core/`：纯基础设施（配置 `LOTMI_*`、SQLAlchemy/SQLite WAL、安全加密、时间与 Decimal 工具、异常处理、统一审计写入 `record_audit`），**严禁包含业务公式**。
- `backend/app/platform/`：外部平台适配层（Lotmi/Ozon Seller API、Performance API、限流与 429 退避重试、密钥有效期检测 `/v1/roles`、可配置 Base URL、OAuth 扩展点）。
- `backend/app/modules/<domain>/`：按业务域拆包（`auth` / `stores` / `sync` / `rates` / `costs` / `fee_rules` / `orders` / `settlement` / `ledger` / `dashboard` / 后续 `advertising` / `pricing`）。新增模块按 `docs/开发规范.md` 标准 6 步模板接入。
- `frontend/src/shared/`：OpenAPI 自动生成类型 (`schema.d.ts`)、`openapi-fetch` 客户端、通用 hooks (`useUrlFilters` 等) 与 Tailwind v4 + Ant Design 6 + TanStack Table + `shared/ui/` 自托管基础组件。
- `frontend/src/modules/<domain>/`：与后端对应的前端业务模块；页面不得重新计算财务金额。

## 3. 三层数据分离原则

1. **Layer 1（原始平台凭证，只追加不篡改）**：`raw_platform_documents` 保存平台接口原始响应与导入文件 SHA-256 及原文，任何同步或修复不得覆写历史凭证。
2. **Layer 2（标准化账务事实，幂等去重）**：`orders` 按 `(store_id, posting_number)` 去重，`finance_transactions` 按 `(store_id, external_id)` 去重；空结果绝不删除历史数据。
3. **Layer 3（派生利润快照，可随时重算）**：`order_profit_snapshots`（以及 Phase 2 的结算聚合与 COGS 凭证）由 Layer 2 + 成本/汇率/费率规则确定性派生，支持增量与全量重算。

## 4. 财务与数据不变量

- **精度**：后端金额一律 `Decimal`，数据库存 `Numeric(18, 4)`，汇率存 `Numeric(18, 8)`；前端仅格式化展示（`tabular-nums` 等宽数字），不做浮点账务重算。
- **时区与切日**：默认业务时区 `Europe/Moscow`（按店铺可配置）；时间戳统一 UTC 存取，纯日期 `YYYY-MM-DD`，月份 `YYYY-MM`。
- **三轨币种互不替代**：原币 (`original_currency`)、合同币 (`contract_currency`)、人民币 (`cny`) 分列存储，禁止混算。
- **缺项返回 `null`，绝不伪造 `0`**：缺 SKU 成本、缺汇率或缺费用依据时返回 `null` 并保留 `missing_reasons`，聚合汇总通过「已核算金额 + 覆盖率徽章 + 待补录入口」呈现。
- **店铺级费用不强摊单笔**：广告、会员等店铺级费用归入财务结算层，不强行摊入单笔订单利润。
- **月度关账锁 & 防重复扣减**：已关账月份禁止改写历史 COGS/报表快照（需管理员反结账并记审计日志）；资金账本严格区分「站外运营费用」与「采购货款/备用金调拨」，综合净利仅扣减站外运营费用。
- **跨境业务红线（Ozon/Lotmi）**：
  - 平台 API 协议细节、履约归类与回款/月报接口机制见 `.agents/rules/ozon-platform-rules.md`（涉及同步、订单、结算或广告/定价接口时必先遵循）。
  - **实出流水不叠估算**：订单一旦出现正向 `sale` 财务流水，收入与平台费用严格以实际流水为准，禁止叠加规则估算费。
  - **退货与二次销售 COGS 口径**：因业务存在退件**二次销售**，后续调整退货/取消成本逻辑时须防止同一件商品在退件原单与二次成交单被重复扣减 SKU 采购成本（区分未发货取消、可二次销售退件与确认货损/销毁；未获用户明确指令前暂不改动现有退货/取消计算逻辑）。

## 5. 数据库、API 契约与 UI 纪律

- **SQLite / PostgreSQL 双兼容**：默认 SQLite WAL 开箱即用，所有 ORM 模型与 Alembic 迁移严禁使用 SQLite 专有方言，确保改一行 `LOTMI_DATABASE_URL` 即可无缝切换 PostgreSQL。表结构变更必须新增 Alembic 迁移。
- **异步同步与短事务**：长耗时同步必须在后台异步任务中执行，按天短事务提交，严禁在外部 HTTP 请求期间持有 SQLite 写锁。
- **OpenAPI 强契约**：修改任意后端路由或 Pydantic Schema 后，必须运行 `.\scripts\sync-api.ps1` 自动更新 `frontend/src/shared/api/schema.d.ts`；禁止在页面手写重复响应类型或绕过 `apiClient` 拼 URL（文件上传/下载除外）。
- **UI 纪律（防跑偏红线）**：严格遵守 `docs/设计规范.md`（shadcn/ui Zinc 高对比白底体系：Semantic CSS Variables + `14px` 正文基准 + `12px` 最小字号，严禁业务页手写 `#xxxxxx` 或 `slate-*/stone-*`）。Ant Design 6 仅限 5 控件白名单（`DatePicker/RangePicker`、可搜索 `Select`、`Popconfirm`、`Tooltip`、`Dropdown`，通过 `frontend/src/app/theme.ts` 1:1 对齐 shadcn Token）；`Tabs`/表格/抽屉/弹窗/图表 (`recharts`) 统一使用 `src/shared/ui/`；页面入口控制在 450 行以内并拆分子组件，全部套用 `PageLayout`、`useUrlFilters` 与 `useStores`，未上线模块不占主侧栏。

## 6. 提交前标准检查清单

```powershell
# 1. 后端静态检查与自动化测试
cd backend
.\.venv\Scripts\python.exe -m ruff check app tests
.\.venv\Scripts\python.exe -m pytest -q

# 2. 若接口变更，同步 OpenAPI 类型
cd ..
.\scripts\sync-api.ps1

# 3. 前端规范检查与生产构建
cd frontend
npm run lint
npm run build
```

---
trigger: model_decision
description: Ozon / Lotmi 平台 API 协议、履约归类、发货/退货状态判定、跨境回款与月报接口规则。在处理平台同步、订单状态、结算对账、广告/定价接口时自动加载。
---

# Ozon / Lotmi 平台机制与接口规则

本文件集中沉淀 Ozon / Lotmi 平台真实 API 协议特征、状态机坑点与跨境回款机制。后续通过 `/learn` 发现的所有平台规则均统一追加至此文件。

## 1. 履约模式（rFBS / FBS / FBP / FBO）与订单补拉

- **rFBS 与 FBS 区分**：`/v4/posting/fbs/list` 对跨境 rFBS 订单仍返回 `delivery_schema="fbs"` 且 `delivery_method` 不含 `"rfbs"`；严禁仅靠字符串 `"rfbs"` 判断，必须结合 `tpl_integration_type`（`aggregator` / `ozon_outsourced` / `non_integrated` → `rFBS`）及财务应计 `posting.delivery_schema`（`Rfbs` / `Fbp` / `Ogl`）准确归类。
- **FBP 补拉与签收日回填**：常规 FBS/FBO 列表接口不返回 FBP 订单，须对财务流水中已有正向 `sale` 但缺失的包裹走 `/v3/posting/fbs/get` + `/v1/posting/fbp/get`（取真实 `order_date`）补拉；FBP 不暴露买家签收时间戳，缺签收日时以正向 `sale` 的 `accrual_date` 回填 `delivered_date`（`delivery_evidence_source='finance_accrual'`）。
- **应计接口原币特征**：即使店铺合同币为 `CNY`，`/v1/finance/accrual/by-day` 返回的所有销售、佣金、收单、物流、广告与服务流水均以 `RUB` 计账；严禁使用订单接口中无币种标记的 `financial_data.products[].payout`。

## 2. 发货、签收与退货状态判定

- **真实发货判定**：`/v4/posting/fbs/list` 的 `shipment_date` 为**计划最晚发货截止日**而非实际发货日（未发货取消也会带值，且 `DefectFineErrors` 罚金不代表已发货）。判定真实发出后的在途取消/未取件，须依据 `delivering_date`、`cancellation.cancelled_after_ship` 或实扣物流流水（`RfbsGlobalDelivery` / `ReturnFlowLogistic`）。
- **签收后退货判定**：买家签收后再退货时，订单接口 `platform_status` 仍保持 `delivered`，必须结合 `finance_transactions` 的负向 `sale`（`amount_original < 0`）识别签收后退货。

## 3. 跨境回款节奏与财务同步接口边界

- **半月结与最低起付门槛顺延（Rollover）**：跨境常规为半月两结（上半月 1–15 日约当月 25–27 日划款；下半月 16 日–月底约次月 16 日前划款；到国内银行再延 1–3 个工作日），并设最低起付门槛（CNY 账户约 6,500 CNY，USD 账户约 1,000 USD）。未达门槛余额滚存为下期 `begin_balance` 合并发放，因此现金流账单 `payments = 0` 仅代表已出账待划款。
- **`/v1/finance/cash-flow-statement/list`**：提供半月周期汇总与 `details.begin_balance_amount / end_balance_amount / payments`，但**不提供精确平台划款日**；重拉历史窗口时，若新快照 `payments` 为空，严禁覆写已落库的非零回款证据。
- **`/v1/finance/balance`**：仅返回区间 `total`（兼容 `result.total` 与根级 `total`、`payments` 常为负值需取 `abs()`），**不按天返回明细**。同步时须通过日期二分查找定位精确 `payout_date`，并在首笔划款日之后继续排查剩余子区间，避免漏掉同窗口多笔划款。
- **幂等保护**：平台接口带回的合同币参考额仅作展示提示，严禁自动覆盖财务人工确认的 `confirmed_cny` 与手工调整的 `settlement_month`。

## 4. 正式月报（Realization）2026 接口切换

- `2026-11-01` 起优先通过 `/v1/report/finance/realization/list` → `/v1/report/finance/realization/number/posting/create`（配合 `/v1/report/info` 取文件）拉取逐单正式月报；历史月份仅在报告清单为空且早于 `2026-11-01` 时回退 `/v1/finance/realization/posting`。
- 清单返回的 `from` / `to` 日期可能不带前导零（如 `2026-11-1`），解析时须兼容。
- 正式月报独立落入 `realization_report_lines`，仅用于月度 Diff 核对，严禁混入 `finance_transactions`。

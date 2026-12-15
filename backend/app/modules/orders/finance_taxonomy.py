"""Official Ozon/Lotmi `/v1/finance/accrual/types` taxonomy & fallback classifier.

Covers all 150 official platform accrual types returned by `/v1/finance/accrual/types`,
mapped to the exact Seller Center financial statement hierarchy:
  - 平台服务费与罚款 (platform_services):
      - 平台佣金 (commission)
      - 配送服务 (delivery_services)
      - 推广和广告 (promotion_and_ads)
      - 罚款 (fines)
  - 合作伙伴服务 (partner_services)
  - 其他应计项目 (other_accruals)

Any future or unknown `operation_type` is automatically classified via keyword/category
fallback rules using the API's own `operation_type`, `operation_name`, and `category`
so no financial transaction is ever dropped or mislaid.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class AccrualClassification:
    bucket: str  # delivery_services | promotion_and_ads | fines | partner_services | other_accruals
    label_zh: str


# Complete mapping of all 150 official Ozon/Lotmi `/v1/finance/accrual/types` entries
OFFICIAL_ACCRUAL_TAXONOMY: dict[str, AccrualClassification] = {
    # --- 合作伙伴服务 (Partner Services) ---
    "Acquiring": AccrualClassification("partner_services", "收单业务"),
    "StarsMembership": AccrualClassification("partner_services", "星星商品"),
    "RfbsGlobalDelivery": AccrualClassification("partner_services", "国际配送服务"),
    "LastMileCourier": AccrualClassification("partner_services", "合作伙伴配送至取货点"),
    "RfbsDomesticDelivery": AccrualClassification("partner_services", "合作伙伴境内配送"),
    "Drop-Off Agent": AccrualClassification("partner_services", "合作伙伴处理 Drop-off 发货"),
    "B2C Drop-Off Agent": AccrualClassification("partner_services", "B2C 合作伙伴处理 Drop-off"),
    "PackingFee": AccrualClassification("partner_services", "合作伙伴商品包装"),
    "PickUpPointReturnAcceptance": AccrualClassification("partner_services", "合作伙伴处理退货、取消与未取件"),
    "B2CPickUpPointReturnAcceptance": AccrualClassification("partner_services", "B2C 合作伙伴处理退货与取消"),
    "TemporaryPlacementsAgent": AccrualClassification("partner_services", "合作伙伴临时仓储"),
    "B2CContainerPackage": AccrualClassification("partner_services", "合作伙伴包裹打包"),
    "B2CCourierClientReinvoice": AccrualClassification("partner_services", "B2C 合作伙伴配送至取货点"),
    "B2CPickUpPointClientReinvoice": AccrualClassification("partner_services", "B2C 合作伙伴取货点交付"),
    "CourierPickUpReinvoice": AccrualClassification("partner_services", "合作伙伴揽收至分拨中心"),
    "B2CCourierPickUpReinvoice": AccrualClassification("partner_services", "B2C 合作伙伴揽收至分拨中心"),
    "MicroFulfillmentSupply": AccrualClassification("partner_services", "合作伙伴商品入库验收"),
    "MicroFulfillmentPicking": AccrualClassification("partner_services", "合作伙伴订单拣货备货"),
    "CrossDockPartnerHandling": AccrualClassification("partner_services", "合作伙伴越库货件处理"),
    "SellerReturnPreparationByPartner": AccrualClassification("partner_services", "合作伙伴退货出库准备"),
    "GlobalCertificationPartnerFee": AccrualClassification("partner_services", "合作伙伴认证咨询服务"),
    "CourierDeliveryReinvoice": AccrualClassification("partner_services", "合作伙伴包裹送达分拨中心"),
    "CourierDeliveryReinvoiceReturn": AccrualClassification("partner_services", "合作伙伴退件送达分拨中心"),
    "B2CCourierDeliveryReinvoice": AccrualClassification("partner_services", "B2C 合作伙伴包裹送达分拨中心"),
    "B2CCourierDeliveryReinvoiceReturn": AccrualClassification("partner_services", "B2C 合作伙伴退件送达分拨中心"),
    "CargoCourierDeliveryReinvoice": AccrualClassification("partner_services", "合作伙伴货件送达分拨中心"),
    # --- 平台服务费与罚款 → 配送服务 (Delivery & Fulfillment Services) ---
    "Logistic": AccrualClassification("delivery_services", "物流"),
    "RfbsGlobalAgentFee": AccrualClassification("delivery_services", "平台代理佣金"),
    "RfbsDomesticAgentFee": AccrualClassification("delivery_services", "realFBS 聚合平台代理佣金"),
    "ReturnFlowLogistic": AccrualClassification("delivery_services", "逆向物流"),
    "RfbsGlobalIntermediaryService": AccrualClassification("delivery_services", "组织国际运输合同的订立服务"),
    "RfbsGlobalPlatformConnectionService": AccrualClassification("delivery_services", "接入物流平台的电子服务"),
    "OzonGlobalLogisticsDelivery": AccrualClassification("delivery_services", "国际运输货运代理服务"),
    "InternationalLogisticDelta": AccrualClassification("delivery_services", "国际物流差额调整"),
    "RfbsServiceFee": AccrualClassification("delivery_services", "物流平台接入服务费"),
    "RfbsClientDeliveryCharge": AccrualClassification("delivery_services", "买家运费转付"),
    "RfbsBuyerDelivery": AccrualClassification("delivery_services", "买家运费转付"),
    "RfbsEasyReturn": AccrualClassification("delivery_services", "便捷退货服务"),
    "Shipment": AccrualClassification("delivery_services", "干线运输"),
    "BackwardShipment": AccrualClassification("delivery_services", "逆向干线运输"),
    "LastMile": AccrualClassification("delivery_services", "末端派送"),
    "LastMilePickUpPoint": AccrualClassification("delivery_services", "取货点交付"),
    "DeliveryToHandoverPlaceByOzon": AccrualClassification("delivery_services", "平台配送至取货点"),
    "B2CDeliveryToHandoverPlaceByOzon": AccrualClassification("delivery_services", "B2C 平台配送至取货点"),
    "B2CLogistics": AccrualClassification("delivery_services", "B2C 物流"),
    "B2CBackwardLogistics": AccrualClassification("delivery_services", "B2C 逆向物流"),
    "OgrLogistics": AccrualClassification("delivery_services", "OGR 物流"),
    "Drop-Off": AccrualClassification("delivery_services", "Drop-off 发货处理"),
    "B2C Drop-Off": AccrualClassification("delivery_services", "B2C Drop-off 发货处理"),
    "Pick-Up": AccrualClassification("delivery_services", "Pick-up 上门揽收处理"),
    "PickUpCourierArrangement": AccrualClassification("delivery_services", "安排快递上门揽收"),
    "PickUpCourierDelivery": AccrualClassification("delivery_services", "Pick-up 快递配送"),
    "CourierPickUpByOzon": AccrualClassification("delivery_services", "平台揽收至分拨中心"),
    "B2CCourierPickUpByPlatform": AccrualClassification("delivery_services", "B2C 平台揽收至分拨中心"),
    "CrossDock": AccrualClassification("delivery_services", "越库转运 (Cross-dock)"),
    "CrossDockPickUpCourierDelivery": AccrualClassification("delivery_services", "越库快递上门揽收"),
    "CrossDockHandlingAtDropOff": AccrualClassification("delivery_services", "发货点越库货件处理"),
    "CrossDockDeliveryToAcceptancePoint": AccrualClassification("delivery_services", "越库货件送达验收点"),
    "Fulfillment": AccrualClassification("delivery_services", "订单拣货打包"),
    "Cancellation": AccrualClassification("delivery_services", "取消与未取件商品处理"),
    "ClientReturn": AccrualClassification("delivery_services", "买家退货处理"),
    "PartialReturn": AccrualClassification("delivery_services", "部分未取件处理"),
    "PreparingToReturn": AccrualClassification("delivery_services", "退货出库准备"),
    "SellerReturns": AccrualClassification("delivery_services", "平台仓库退货出库"),
    "SellerReturnDelivery": AccrualClassification("delivery_services", "退货出库配送"),
    "Placements": AccrualClassification("delivery_services", "平台仓库仓储费"),
    "TemporaryPlacement": AccrualClassification("delivery_services", "FBS 退货短期仓储"),
    "B2CTemporaryPlacement": AccrualClassification("delivery_services", "B2C 货件临时仓储"),
    "ReturnStorageInTheWarehouse": AccrualClassification("delivery_services", "FBS 退货长期仓储"),
    "Replenishment": AccrualClassification("delivery_services", "平台仓间调拨"),
    "Disposal": AccrualClassification("delivery_services", "商品销毁处理"),
    "B2CDisposal": AccrualClassification("delivery_services", "B2C 货件销毁处理"),
    "PackageCost": AccrualClassification("delivery_services", "商品包装耗材费"),
    "B2CContainerPacking": AccrualClassification("delivery_services", "B2C 包裹包装耗材费"),
    "ItemPacking": AccrualClassification("delivery_services", "平台仓额外包装"),
    "ItemSealing": AccrualClassification("delivery_services", "商品封签服务"),
    "PackmanCisPacking": AccrualClassification("delivery_services", "独联体取货点额外包装"),
    "PackageUnitProcessing": AccrualClassification("delivery_services", "货件单元处理"),
    "QuantProcessingDrop": AccrualClassification("delivery_services", "整箱处理与物流"),
    "OversizedExtraHandling": AccrualClassification("delivery_services", "超规商品额外处理"),
    "VolumeWeightCharacteristicsProcessing": AccrualClassification("delivery_services", "体积重量信息额外处理"),
    "Marking": AccrualClassification("delivery_services", "强制商品贴标"),
    "ClickAndCollect": AccrualClassification("delivery_services", "到店自提服务"),
    "GlobalCertificationAgentReward": AccrualClassification("delivery_services", "认证咨询服务代理佣金"),
    # --- 平台服务费与罚款 → 推广和广告 (Promotion, Ads & Subscriptions) ---
    "Promotion": AccrualClassification("promotion_and_ads", "“按订单付款”模式的推广"),
    "PayPerClick": AccrualClassification("promotion_and_ads", "按点击付费"),
    "PremiumMembership": AccrualClassification("promotion_and_ads", "Premium Pro订阅（百分比）"),
    "PremiumSubscription": AccrualClassification("promotion_and_ads", "Premium Plus 订阅"),
    "CustomerReviews": AccrualClassification("promotion_and_ads", "“评价管理”订阅"),
    "PushCampaign": AccrualClassification("promotion_and_ads", "推送通知邮件群发"),
    "Stencil": AccrualClassification("promotion_and_ads", "模板推广 (Trафареты)"),
    "BrandShelf": AccrualClassification("promotion_and_ads", "品牌货架广告"),
    "BrandCommission": AccrualClassification("promotion_and_ads", "品牌推广佣金"),
    "BrandPromotion": AccrualClassification("promotion_and_ads", "开通品牌推广"),
    "ExternalPromotion": AccrualClassification("promotion_and_ads", "站外推广"),
    "InternetSiteAdvertising": AccrualClassification("promotion_and_ads", "站内互联网广告"),
    "DisplayAdvertisingPlacement": AccrualClassification("promotion_and_ads", "展示广告投放"),
    "SocialMediaAdvertising": AccrualClassification("promotion_and_ads", "社交媒体广告"),
    "Marketing": AccrualClassification("promotion_and_ads", "广告营销服务"),
    "LeadGeneration": AccrualClassification("promotion_and_ads", "线索推广服务"),
    "OrdersBooking": AccrualClassification("promotion_and_ads", "预售订单引流"),
    "PointsForReviews": AccrualClassification("promotion_and_ads", "评价返积分"),
    "SaleReview": AccrualClassification("promotion_and_ads", "平台评价采购"),
    "ReviewsPin": AccrualClassification("promotion_and_ads", "评价置顶"),
    "AcceleratedReviewCollection": AccrualClassification("promotion_and_ads", "加速收集评价"),
    "FirstCustomerReview": AccrualClassification("promotion_and_ads", "收集首批评价"),
    "CustomerChatPoints": AccrualClassification("promotion_and_ads", "买家聊天赠积分"),
    "PremiumCashbackIndividualPoints": AccrualClassification("promotion_and_ads", "卖家积分奖励"),
    "PremiumCashbackPromotion": AccrualClassification("promotion_and_ads", "Premium 推广服务"),
    "PremiumMailingCommission": AccrualClassification("promotion_and_ads", "卖家积分群发推送"),
    "VideoCover": AccrualClassification("promotion_and_ads", "视频封面生成"),
    "LabelOriginal": AccrualClassification("promotion_and_ads", "正品徽章服务"),
    "LabelBrandVerified": AccrualClassification("promotion_and_ads", "“品牌已验证”徽章"),
    "Installment": AccrualClassification("promotion_and_ads", "分期付款推广"),
    "KazakhstanBuyerInstallment": AccrualClassification("promotion_and_ads", "哈萨克斯坦买家分期付款"),
    "OzonData": AccrualClassification("promotion_and_ads", "Ozon Data 数据服务"),
    "AnalyticsLite": AccrualClassification("promotion_and_ads", "数据分析 Lite 订阅"),
    "AnalyticsPlus": AccrualClassification("promotion_and_ads", "数据分析 Plus 订阅"),
    "AnalyticsPro": AccrualClassification("promotion_and_ads", "数据分析 Pro 订阅"),
    "AnalyticsPremium": AccrualClassification("promotion_and_ads", "数据分析 Premium 订阅"),
    "IncreaseAssortmentLimit": AccrualClassification("promotion_and_ads", "提升商品卡片数量上限"),
    "ItemCloning": AccrualClassification("promotion_and_ads", "商品卡片迁移"),
    "EarlyPayment": AccrualClassification("promotion_and_ads", "提前回款服务"),
    "FlexiblePayments": AccrualClassification("promotion_and_ads", "灵活回款计划"),
    "FlexiblePaymentSchedule": AccrualClassification("promotion_and_ads", "灵活回款计划"),
    "MarketplaceMarketingActionCostOperation": AccrualClassification("promotion_and_ads", "营销活动费用"),
    "OperationMarketplacesPremium": AccrualClassification("promotion_and_ads", "Premium 订阅服务"),
    "OperationSubscriptionPremiumPlus": AccrualClassification("promotion_and_ads", "Premium Plus 订阅"),
    # --- 平台服务费与罚款 → 罚款 (Fines & Operational Penalties) ---
    "DefectRate": AccrualClassification("fines", "卖家运营错误处理费"),
    "DefectFineErrors": AccrualClassification("fines", "错误率超标罚款"),
    "DefectFineModeration": AccrualClassification("fines", "违禁内容罚款"),
    "DefectFineProhibitedGoods": AccrualClassification("fines", "违禁商品罚款"),
    "DefectFineCounterfeitGoods": AccrualClassification("fines", "侵犯知识产权商品罚款"),
    "DefectFineComplaint": AccrualClassification("fines", "买家投诉罚款"),
    "DefectFineShipmentDelayRate": AccrualClassification("fines", "非推荐时段发货罚款"),
    "PenaltyFeeShipmentTimeExceeded": AccrualClassification("fines", "超时发货附加费"),
    # --- 其他应计项目 (Other Accruals) ---
    "SupplyInbound": AccrualClassification("other_accruals", "因配货不全而扣款"),
    "Compensation": AccrualClassification("other_accruals", "向买家支付部分赔偿"),
    "ItemCompensation": AccrualClassification("other_accruals", "商品赔偿"),
    "B2CInsuranceCompensation": AccrualClassification("other_accruals", "保险理赔款"),
    "B2CInsuranceShipping": AccrualClassification("other_accruals", "货件运输保险"),
    "StockInsurance": AccrualClassification("other_accruals", "库存批量损毁保险"),
    "RealizationReportCorrection": AccrualClassification("other_accruals", "服务费用结算调整"),
    "AnalyticsCorrection": AccrualClassification("other_accruals", "服务费用调整"),
    "CorrectionCommission": AccrualClassification("other_accruals", "往来账款盘点调整"),
    "ClaimCommission": AccrualClassification("other_accruals", "索赔应计调整"),
    "SetOff": AccrualClassification("other_accruals", "合同间款项抵扣"),
    "OffsettingClaimsBetweenBalances": AccrualClassification("other_accruals", "余额间债权抵扣"),
    "PrepaidBalance": AccrualClassification("other_accruals", "不可扣减保证金余额"),
    "BrandDeposit": AccrualClassification("other_accruals", "品牌保证金"),
    "VolumeObligationReward": AccrualClassification("other_accruals", "销售目标达成返利"),
    "Charity": AccrualClassification("other_accruals", "公益捐赠"),
    "Moderation": AccrualClassification("other_accruals", "商品审核费"),
    "SaleCommission": AccrualClassification("other_accruals", "销售服务佣金调整"),
}


def classify_accrual_operation(
    operation_type: str,
    operation_name: str,
    category: str,
) -> AccrualClassification:
    """Classify any platform accrual transaction into its official statement bucket & Chinese label.

    1. Exact match against all 150 official `/v1/finance/accrual/types` entries.
    2. Smart rule-based fallback using API `operation_type`, Russian `operation_name`, and `category`
       so newly introduced platform fee types are automatically grouped without code edits.
    """
    op = (operation_type or "").strip()
    name = (operation_name or "").strip()
    if op in OFFICIAL_ACCRUAL_TAXONOMY:
        return OFFICIAL_ACCRUAL_TAXONOMY[op]

    op_l = op.lower()
    name_l = name.lower()
    if op_l in ("type:commission", "commission") or category == "commission":
        return AccrualClassification("commission", "平台销售佣金")

    fallback_label = name or op or "其他应计费用"

    # 1) Partner services (API descriptions explicitly mention партнёр/партнер or Reinvoice/Acquiring)
    if (
        category == "acquiring"
        or "partner" in op_l
        or "reinvoice" in op_l
        or "acquiring" in op_l
        or "партнёр" in name_l
        or "партнер" in name_l
        or "эквайринг" in name_l
    ):
        return AccrualClassification("partner_services", fallback_label)

    # 2) Fines / operational penalties
    if (
        "fine" in op_l
        or "penalty" in op_l
        or "defect" in op_l
        or "штраф" in name_l
        or "ошибк" in name_l
        or "запрещ" in name_l
    ):
        return AccrualClassification("fines", fallback_label)

    # 3) Promotion, advertising, subscriptions & seller tools
    if (
        category in ("advertising", "store_service")
        or any(
            kw in op_l
            for kw in ("promo", "advert", "click", "marketing", "premium", "review", "push", "analytics", "brand", "stencil")
        )
        or any(kw in name_l for kw in ("реклам", "продвиж", "подписк", "отзыв", "аналитик", "рассылк"))
    ):
        return AccrualClassification("promotion_and_ads", fallback_label)

    # 4) Delivery, logistics, warehousing & fulfillment
    if (
        category in ("logistics", "contract_conclusion", "electronic_service", "return_or_cancel")
        or any(
            kw in op_l
            for kw in ("logistic", "deliver", "ship", "rfbs", "return", "drop", "pick", "crossdock", "fulfill", "pack", "place", "stor", "dispos")
        )
        or any(kw in name_l for kw in ("логист", "достав", "перевоз", "возврат", "склад", "упаков", "отгруз", "магистрал"))
    ):
        return AccrualClassification("delivery_services", fallback_label)

    # 5) Default: Other accruals
    return AccrualClassification("other_accruals", fallback_label)

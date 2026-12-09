package analytics

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/outlet"
)

// KDSStationMetric reports Speed-of-Service (average ticket prep time in seconds) per kitchen station.
type KDSStationMetric struct {
	StationID        uuid.UUID `json:"station_id"`
	StationName      string    `json:"station_name"`
	CompletedTickets int64     `json:"completed_tickets"`
	AvgPrepSeconds   int64     `json:"avg_prep_seconds"`
	OverdueTickets   int64     `json:"overdue_tickets"`
}

// DailyTaxSummaryRow aggregates daily PBJT/PB1 & Service Charge for Indonesian local tax reporting.
type DailyTaxSummaryRow struct {
	TaxDate          string `json:"tax_date"`
	PaidOrders       int64  `json:"paid_orders"`
	SubtotalIDR      int64  `json:"subtotal_idr"`
	DiscountIDR      int64  `json:"discount_idr"`
	ServiceChargeIDR int64  `json:"service_charge_idr"`
	TaxPB1IDR        int64  `json:"tax_pb1_idr"`
	RoundingIDR      int64  `json:"rounding_idr"`
	GrandTotalIDR    int64  `json:"grand_total_idr"`
}

// PaymentMethodStat aggregates paid amount per payment method strictly in int64.
type PaymentMethodStat struct {
	Method         string `json:"method"`
	TxCount        int64  `json:"tx_count"`
	TotalAmountIDR int64  `json:"total_amount_idr"`
}

// TopProductStat aggregates top selling menu items strictly in int64.
type TopProductStat struct {
	ProductID       uuid.UUID `json:"product_id"`
	ProductName     string    `json:"product_name"`
	TotalQty        int64     `json:"total_qty"`
	TotalRevenueIDR int64     `json:"total_revenue_idr"`
}

// DailyTrendPoint represents a single day's revenue bucket in outlet local timezone.
type DailyTrendPoint struct {
	SaleDate      string `json:"sale_date"`
	OrderCount    int64  `json:"order_count"`
	GrossSalesIDR int64  `json:"gross_sales_idr"`
}

// SalesReportResponse is returned by GET /api/v1/outlets/:outlet_id/admin/reports/sales.
type SalesReportResponse struct {
	From                  time.Time           `json:"from"`
	To                    time.Time           `json:"to"`
	TotalOrders           int64               `json:"total_orders"`
	PaidOrders            int64               `json:"paid_orders"`
	GrossSalesIDR         int64               `json:"gross_sales_idr"`
	SubtotalSalesIDR      int64               `json:"subtotal_sales_idr"`
	TotalDiscountIDR      int64               `json:"total_discount_idr"`
	TotalServiceChargeIDR int64               `json:"total_service_charge_idr"`
	TotalTaxPB1IDR        int64               `json:"total_tax_pb1_idr"`
	TotalCOGSIDR          int64               `json:"total_cogs_idr"`
	GrossProfitIDR        int64               `json:"gross_profit_idr"`
	GrossMarginBPS        int64               `json:"gross_margin_bps"`
	AverageOrderValueIDR  int64               `json:"average_order_value_idr"`
	VoidCount             int64                `json:"void_count"`
	VoidAmountIDR         int64                `json:"void_amount_idr"`
	TaxLabel              string               `json:"tax_label"`
	PaymentMethods        []PaymentMethodStat  `json:"payment_methods"`
	TopProducts           []TopProductStat     `json:"top_products"`
	DailyTrend            []DailyTrendPoint    `json:"daily_trend"`
	KDSMetrics            []KDSStationMetric   `json:"kds_metrics"`
	DailyTaxSummary       []DailyTaxSummaryRow `json:"daily_tax_summary"`
}

// OwnerOutletBranchSummary summarizes one branch for multi-outlet owner switching.
type OwnerOutletBranchSummary struct {
	ID            uuid.UUID `json:"id"`
	Name          string    `json:"name"`
	Slug          string    `json:"slug"`
	OperationMode string    `json:"operation_mode"`
	PaidOrders    int64     `json:"paid_orders"`
	GrossSalesIDR int64     `json:"gross_sales_idr"`
}

// OwnerMultiOutletResponse aggregates all active outlets belonging to a tenant.
type OwnerMultiOutletResponse struct {
	TotalOutlets         int                        `json:"total_outlets"`
	CombinedPaidOrders   int64                      `json:"combined_paid_orders"`
	CombinedGrossSalesIDR int64                     `json:"combined_gross_sales_idr"`
	Outlets              []OwnerOutletBranchSummary `json:"outlets"`
}

// Service computes Back-Office Admin sales analytics strictly in int64 IDR.
type Service struct {
	queries db.Querier
	log     *slog.Logger
}

// NewService constructs an analytics Service.
func NewService(queries db.Querier, log *slog.Logger) *Service {
	return &Service{queries: queries, log: log}
}

// GetSalesReport aggregates outlet sales, payment methods, top products, voids, and daily trend.
func (s *Service) GetSalesReport(ctx context.Context, outletID uuid.UUID, from, to time.Time) (*SalesReportResponse, error) {
	outletRow, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: lookup outlet: %w", err)
	}
	tz := outletRow.Timezone
	if tz == "" {
		tz = "Asia/Jakarta"
	}

	overview, err := s.queries.GetSalesOverviewByOutlet(ctx, db.GetSalesOverviewByOutletParams{
		OutletID: outletID,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: overview: %w", err)
	}

	voidSummary, err := s.queries.GetVoidSummaryByOutlet(ctx, db.GetVoidSummaryByOutletParams{
		OutletID: outletID,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: void summary: %w", err)
	}

	methods, err := s.queries.ListPaymentMethodBreakdownByOutlet(ctx, db.ListPaymentMethodBreakdownByOutletParams{
		OutletID: outletID,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: payment methods: %w", err)
	}

	topRows, err := s.queries.ListTopProductsByOutlet(ctx, db.ListTopProductsByOutletParams{
		OutletID: outletID,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: top products: %w", err)
	}

	trendRows, err := s.queries.ListDailySalesTrendByOutlet(ctx, db.ListDailySalesTrendByOutletParams{
		OutletID: outletID,
		Tz:       tz,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: daily trend: %w", err)
	}

	totalCOGSIDR, err := s.queries.GetCOGSOverviewByOutlet(ctx, db.GetCOGSOverviewByOutletParams{
		OutletID: outletID,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: cogs: %w", err)
	}

	settingsCfg := outlet.DefaultQSRConfig()
	if settingsRow, sErr := s.queries.GetOutletSettings(ctx, outletID); sErr == nil {
		if parsed, pErr := outlet.ParseSettingsConfig(settingsRow.Config); pErr == nil {
			settingsCfg = parsed
		}
	}
	criticalSec := int64(settingsCfg.KDSThresholds.CriticalMinutes) * 60
	if criticalSec <= 0 {
		criticalSec = 1200
	}

	kdsRows, err := s.queries.ListKDSStationMetricsByOutlet(ctx, db.ListKDSStationMetricsByOutletParams{
		OutletID:        outletID,
		FromTs:          from,
		ToTs:            to,
		CriticalSeconds: criticalSec,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: kds metrics: %w", err)
	}
	kdsStats := make([]KDSStationMetric, 0, len(kdsRows))
	for _, kr := range kdsRows {
		kdsStats = append(kdsStats, KDSStationMetric{
			StationID:        kr.StationID,
			StationName:      kr.StationName,
			CompletedTickets: kr.CompletedTickets,
			AvgPrepSeconds:   kr.AvgPrepSeconds,
			OverdueTickets:   kr.OverdueTickets,
		})
	}

	taxRows, err := s.queries.ListDailyTaxSummaryByOutlet(ctx, db.ListDailyTaxSummaryByOutletParams{
		OutletID: outletID,
		Tz:       tz,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetSalesReport: daily tax summary: %w", err)
	}
	taxStats := make([]DailyTaxSummaryRow, 0, len(taxRows))
	for _, txr := range taxRows {
		taxStats = append(taxStats, DailyTaxSummaryRow{
			TaxDate:          txr.TaxDate,
			PaidOrders:       txr.PaidOrders,
			SubtotalIDR:      txr.SubtotalIdr,
			DiscountIDR:      txr.DiscountIdr,
			ServiceChargeIDR: txr.ServiceChargeIdr,
			TaxPB1IDR:        txr.TaxPb1Idr,
			RoundingIDR:      txr.RoundingIdr,
			GrandTotalIDR:    txr.GrandTotalIdr,
		})
	}

	netSalesBeforeTax := overview.SubtotalSalesIdr - overview.TotalDiscountIdr
	if netSalesBeforeTax < 0 {
		netSalesBeforeTax = 0
	}
	grossProfitIDR := netSalesBeforeTax - totalCOGSIDR
	var grossMarginBPS int64
	if netSalesBeforeTax > 0 {
		grossMarginBPS = (grossProfitIDR * 10000) / netSalesBeforeTax
	}

	var aovIDR int64
	if overview.PaidOrders > 0 {
		aovIDR = overview.GrossSalesIdr / overview.PaidOrders
	}

	methodStats := make([]PaymentMethodStat, 0, len(methods))
	for _, m := range methods {
		methodStats = append(methodStats, PaymentMethodStat{
			Method:         m.Method,
			TxCount:        m.TxCount,
			TotalAmountIDR: m.TotalAmountIdr,
		})
	}

	topStats := make([]TopProductStat, 0, len(topRows))
	for _, tp := range topRows {
		topStats = append(topStats, TopProductStat{
			ProductID:       tp.ProductID,
			ProductName:     tp.ProductName,
			TotalQty:        tp.TotalQty,
			TotalRevenueIDR: tp.TotalRevenueIdr,
		})
	}

	trendStats := make([]DailyTrendPoint, 0, len(trendRows))
	for _, tr := range trendRows {
		trendStats = append(trendStats, DailyTrendPoint{
			SaleDate:      tr.SaleDate,
			OrderCount:    tr.OrderCount,
			GrossSalesIDR: tr.GrossSalesIdr,
		})
	}

	return &SalesReportResponse{
		From:                  from,
		To:                    to,
		TotalOrders:           overview.TotalOrders,
		PaidOrders:            overview.PaidOrders,
		GrossSalesIDR:         overview.GrossSalesIdr,
		SubtotalSalesIDR:      overview.SubtotalSalesIdr,
		TotalDiscountIDR:      overview.TotalDiscountIdr,
		TotalServiceChargeIDR: overview.TotalServiceChargeIdr,
		TotalTaxPB1IDR:        overview.TotalTaxPb1Idr,
		TotalCOGSIDR:          totalCOGSIDR,
		GrossProfitIDR:        grossProfitIDR,
		GrossMarginBPS:        grossMarginBPS,
		AverageOrderValueIDR:  aovIDR,
		VoidCount:             voidSummary.VoidCount,
		VoidAmountIDR:         voidSummary.VoidAmountIdr,
		TaxLabel:              settingsCfg.EffectiveTaxLabel(),
		PaymentMethods:        methodStats,
		TopProducts:           topStats,
		DailyTrend:            trendStats,
		KDSMetrics:            kdsStats,
		DailyTaxSummary:       taxStats,
	}, nil
}

// GetOwnerOutletsSummary lists all active outlets under a tenant with combined 30-day revenue.
func (s *Service) GetOwnerOutletsSummary(ctx context.Context, tenantID uuid.UUID, from, to time.Time) (*OwnerMultiOutletResponse, error) {
	rows, err := s.queries.ListTenantOutletsSummary(ctx, db.ListTenantOutletsSummaryParams{
		TenantID: tenantID,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("analytics.GetOwnerOutletsSummary: %w", err)
	}
	out := &OwnerMultiOutletResponse{
		TotalOutlets: len(rows),
		Outlets:      make([]OwnerOutletBranchSummary, 0, len(rows)),
	}
	for _, r := range rows {
		out.CombinedPaidOrders += r.PaidOrders
		out.CombinedGrossSalesIDR += r.GrossSalesIdr
		out.Outlets = append(out.Outlets, OwnerOutletBranchSummary{
			ID:            r.ID,
			Name:          r.Name,
			Slug:          r.Slug,
			OperationMode: r.OperationMode,
			PaidOrders:    r.PaidOrders,
			GrossSalesIDR: r.GrossSalesIdr,
		})
	}
	return out, nil
}

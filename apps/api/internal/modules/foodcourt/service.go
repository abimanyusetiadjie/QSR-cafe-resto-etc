package foodcourt

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/pkg/money"
	"qsr-o2o/api/internal/pkg/response"
)

var nonSlugChars = regexp.MustCompile(`[^a-z0-9]+`)

// VendorView is the JSON representation of a Food Court tenant/stall.
type VendorView struct {
	ID              uuid.UUID       `json:"id"`
	OutletID        uuid.UUID       `json:"outlet_id"`
	Name            string          `json:"name"`
	Slug            string          `json:"slug"`
	CommissionBPS   int32           `json:"commission_bps"`
	BankAccountInfo json.RawMessage `json:"bank_account_info"`
	IsActive        bool            `json:"is_active"`
	CreatedAt       time.Time       `json:"created_at"`
	UpdatedAt       time.Time       `json:"updated_at"`
}

// CreateVendorInput creates a new tenant stall in a FOODCOURT_MULTI_TENANT outlet.
type CreateVendorInput struct {
	Name            string          `json:"name" validate:"required,min=2,max=100"`
	Slug            string          `json:"slug" validate:"omitempty,min=2,max=64"`
	CommissionBPS   int32           `json:"commission_bps" validate:"gte=0,lte=10000"`
	BankAccountInfo json.RawMessage `json:"bank_account_info"`
	IsActive        *bool           `json:"is_active"`
}

// UpdateVendorInput updates a Food Court tenant stall.
type UpdateVendorInput struct {
	Name            string          `json:"name" validate:"required,min=2,max=100"`
	CommissionBPS   int32           `json:"commission_bps" validate:"gte=0,lte=10000"`
	BankAccountInfo json.RawMessage `json:"bank_account_info"`
	IsActive        bool            `json:"is_active"`
}

// VendorLedgerSummary aggregates integer IDR gross/commission/net totals per tenant.
type VendorLedgerSummary struct {
	VendorID           uuid.UUID `json:"vendor_id"`
	VendorName         string    `json:"vendor_name"`
	VendorSlug         string    `json:"vendor_slug"`
	CommissionBPS      int32     `json:"commission_bps"`
	TxCount            int64     `json:"tx_count"`
	TotalGrossIDR      int64     `json:"total_gross_idr"`
	TotalCommissionIDR int64     `json:"total_commission_idr"`
	TotalNetVendorIDR  int64     `json:"total_net_vendor_idr"`
	UnsettledNetIDR    int64     `json:"unsettled_net_idr"`
	SettledNetIDR      int64     `json:"settled_net_idr"`
}

// LedgerEntryView represents a single revenue-sharing ledger row.
type LedgerEntryView struct {
	ID               uuid.UUID  `json:"id"`
	VendorID         uuid.UUID  `json:"vendor_id"`
	VendorName       string     `json:"vendor_name"`
	VendorSlug       string     `json:"vendor_slug"`
	OrderID          uuid.UUID  `json:"order_id"`
	OrderNumber      string     `json:"order_number"`
	PaymentID        uuid.UUID  `json:"payment_id"`
	GrossAmountIDR   int64      `json:"gross_amount_idr"`
	CommissionBPS    int32      `json:"commission_bps"`
	CommissionIDR    int64      `json:"commission_idr"`
	NetVendorIDR     int64      `json:"net_vendor_idr"`
	SettlementStatus string     `json:"settlement_status"`
	SettledAt        *time.Time `json:"settled_at,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
}

// LedgerReportResponse returns overall totals, per-vendor summaries, and itemized ledgers.
type LedgerReportResponse struct {
	From               time.Time             `json:"from"`
	To                 time.Time             `json:"to"`
	TotalGrossIDR      int64                 `json:"total_gross_idr"`
	TotalCommissionIDR int64                 `json:"total_commission_idr"`
	TotalNetVendorIDR  int64                 `json:"total_net_vendor_idr"`
	TotalUnsettledIDR  int64                 `json:"total_unsettled_idr"`
	TotalSettledIDR    int64                 `json:"total_settled_idr"`
	Vendors            []VendorLedgerSummary `json:"vendors"`
	Entries            []LedgerEntryView     `json:"entries"`
}

// SettleLedgerInput settles all or selected UNSETTLED ledger rows for a vendor.
type SettleLedgerInput struct {
	VendorID  uuid.UUID   `json:"vendor_id" validate:"required"`
	LedgerIDs []uuid.UUID `json:"ledger_ids"`
}

// SettleLedgerResult reports how many ledger rows transitioned to SETTLED.
type SettleLedgerResult struct {
	VendorID     uuid.UUID `json:"vendor_id"`
	SettledCount int64     `json:"settled_count"`
}

// CatalogCacheInvalidator clears per-outlet Redis catalog cache when vendors change.
type CatalogCacheInvalidator interface {
	InvalidateCache(ctx context.Context, outletID uuid.UUID)
}

// Service manages Food Court multi-tenant vendors and integer revenue-sharing ledgers.
type Service struct {
	queries          db.Querier
	cacheInvalidator CatalogCacheInvalidator
	log              *slog.Logger
}

// NewService constructs a foodcourt Service.
func NewService(queries db.Querier, log *slog.Logger) *Service {
	return &Service{queries: queries, log: log}
}

// SetCacheInvalidator wires catalog cache invalidation on vendor mutations.
func (s *Service) SetCacheInvalidator(inv CatalogCacheInvalidator) {
	s.cacheInvalidator = inv
}

func slugify(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = nonSlugChars.ReplaceAllString(s, "-")
	return strings.Trim(s, "-")
}

func toVendorView(row db.FoodcourtVendor) VendorView {
	bank := json.RawMessage(`{}`)
	if len(row.BankAccountInfo) > 0 {
		bank = json.RawMessage(row.BankAccountInfo)
	}
	return VendorView{
		ID:              row.ID,
		OutletID:        row.OutletID,
		Name:            row.Name,
		Slug:            row.Slug,
		CommissionBPS:   row.CommissionBps,
		BankAccountInfo: bank,
		IsActive:        row.IsActive,
		CreatedAt:       row.CreatedAt,
		UpdatedAt:       row.UpdatedAt,
	}
}

// ListVendors returns all Food Court vendors configured for outletID.
func (s *Service) ListVendors(ctx context.Context, outletID uuid.UUID) ([]VendorView, error) {
	rows, err := s.queries.ListFoodcourtVendorsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("foodcourt.ListVendors: %w", err)
	}
	out := make([]VendorView, 0, len(rows))
	for _, r := range rows {
		out = append(out, toVendorView(r))
	}
	return out, nil
}

// CreateVendor registers a new tenant stall in outletID.
func (s *Service) CreateVendor(ctx context.Context, outletID uuid.UUID, in CreateVendorInput) (*VendorView, error) {
	slug := slugify(in.Slug)
	if slug == "" {
		slug = slugify(in.Name)
	}
	if slug == "" {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Slug tenant tidak valid.", nil, nil)
	}

	bankInfo := []byte(`{}`)
	if len(in.BankAccountInfo) > 0 && json.Valid(in.BankAccountInfo) {
		bankInfo = in.BankAccountInfo
	}

	isActive := true
	if in.IsActive != nil {
		isActive = *in.IsActive
	}

	row, err := s.queries.CreateFoodcourtVendor(ctx, db.CreateFoodcourtVendorParams{
		OutletID:        outletID,
		Name:            strings.TrimSpace(in.Name),
		Slug:            slug,
		CommissionBps:   in.CommissionBPS,
		BankAccountInfo: bankInfo,
		IsActive:        isActive,
	})
	if err != nil {
		return nil, fmt.Errorf("foodcourt.CreateVendor: insert: %w", err)
	}
	if s.cacheInvalidator != nil {
		s.cacheInvalidator.InvalidateCache(ctx, outletID)
	}
	view := toVendorView(row)
	return &view, nil
}

// UpdateVendor updates an existing tenant stall in outletID.
func (s *Service) UpdateVendor(ctx context.Context, outletID, vendorID uuid.UUID, in UpdateVendorInput) (*VendorView, error) {
	bankInfo := []byte(`{}`)
	if len(in.BankAccountInfo) > 0 && json.Valid(in.BankAccountInfo) {
		bankInfo = in.BankAccountInfo
	}

	row, err := s.queries.UpdateFoodcourtVendor(ctx, db.UpdateFoodcourtVendorParams{
		OutletID:        outletID,
		ID:              vendorID,
		Name:            strings.TrimSpace(in.Name),
		CommissionBps:   in.CommissionBPS,
		BankAccountInfo: bankInfo,
		IsActive:        in.IsActive,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Tenant food court tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("foodcourt.UpdateVendor: update: %w", err)
	}
	if s.cacheInvalidator != nil {
		s.cacheInvalidator.InvalidateCache(ctx, outletID)
	}
	view := toVendorView(row)
	return &view, nil
}

// RecordOrderLedgersTx splits a paid multi-tenant Food Court order into per-vendor revenue-sharing ledgers
// inside the caller's atomic pgx.Tx. Enforces strict int64 invariant: gross == commission + net_vendor.
func RecordOrderLedgersTx(
	ctx context.Context,
	qtx *db.Queries,
	outletID uuid.UUID,
	orderRow db.Order,
	paymentID uuid.UUID,
	defaultCommissionBPS int32,
) error {
	items, err := qtx.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: outletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("foodcourt.RecordOrderLedgersTx: list order items: %w", err)
	}

	grossByVendor := make(map[uuid.UUID]int64)
	vendorOrder := make([]uuid.UUID, 0)
	for _, it := range items {
		if it.Status != "ACTIVE" || it.VendorID == nil {
			continue
		}
		vid := *it.VendorID
		if _, exists := grossByVendor[vid]; !exists {
			vendorOrder = append(vendorOrder, vid)
		}
		grossByVendor[vid] += it.LineTotalIdr
	}
	if len(vendorOrder) == 0 {
		return nil
	}

	sort.Slice(vendorOrder, func(i, j int) bool {
		return vendorOrder[i].String() < vendorOrder[j].String()
	})

	vendors, err := qtx.ListFoodcourtVendorsByOutlet(ctx, outletID)
	if err != nil {
		return fmt.Errorf("foodcourt.RecordOrderLedgersTx: list vendors: %w", err)
	}
	vendorMap := make(map[uuid.UUID]db.FoodcourtVendor, len(vendors))
	for _, v := range vendors {
		vendorMap[v.ID] = v
	}

	for _, vid := range vendorOrder {
		grossIDR := grossByVendor[vid]
		if grossIDR <= 0 {
			continue
		}
		bps := defaultCommissionBPS
		if v, ok := vendorMap[vid]; ok {
			bps = v.CommissionBps
		}
		commissionIDR, netVendorIDR := money.CalculateCommission(grossIDR, bps)
		if _, err := qtx.InsertFoodcourtLedger(ctx, db.InsertFoodcourtLedgerParams{
			OutletID:       outletID,
			VendorID:       vid,
			OrderID:        orderRow.ID,
			PaymentID:      paymentID,
			GrossAmountIdr: grossIDR,
			CommissionBps:  bps,
			CommissionIdr:  commissionIDR,
			NetVendorIdr:   netVendorIDR,
		}); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("foodcourt.RecordOrderLedgersTx: insert ledger for vendor %s: %w", vid, err)
		}
	}
	return nil
}

// GetLedgerReport returns per-vendor summaries and ledger rows for the requested period.
func (s *Service) GetLedgerReport(
	ctx context.Context,
	outletID uuid.UUID,
	vendorID *uuid.UUID,
	from, to time.Time,
) (*LedgerReportResponse, error) {
	summaryRows, err := s.queries.SummarizeFoodcourtLedgerByVendor(ctx, db.SummarizeFoodcourtLedgerByVendorParams{
		OutletID: outletID,
		VendorID: vendorID,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("foodcourt.GetLedgerReport: summarize: %w", err)
	}

	entryRows, err := s.queries.ListFoodcourtLedgersByOutlet(ctx, db.ListFoodcourtLedgersByOutletParams{
		OutletID: outletID,
		VendorID: vendorID,
		FromTs:   from,
		ToTs:     to,
	})
	if err != nil {
		return nil, fmt.Errorf("foodcourt.GetLedgerReport: list entries: %w", err)
	}

	resp := &LedgerReportResponse{
		From:    from,
		To:      to,
		Vendors: make([]VendorLedgerSummary, 0, len(summaryRows)),
		Entries: make([]LedgerEntryView, 0, len(entryRows)),
	}

	for _, r := range summaryRows {
		resp.TotalGrossIDR += r.TotalGrossIdr
		resp.TotalCommissionIDR += r.TotalCommissionIdr
		resp.TotalNetVendorIDR += r.TotalNetVendorIdr
		resp.TotalUnsettledIDR += r.UnsettledNetIdr
		resp.TotalSettledIDR += r.SettledNetIdr

		resp.Vendors = append(resp.Vendors, VendorLedgerSummary{
			VendorID:           r.VendorID,
			VendorName:         r.VendorName,
			VendorSlug:         r.VendorSlug,
			CommissionBPS:      r.CommissionBps,
			TxCount:            r.TxCount,
			TotalGrossIDR:      r.TotalGrossIdr,
			TotalCommissionIDR: r.TotalCommissionIdr,
			TotalNetVendorIDR:  r.TotalNetVendorIdr,
			UnsettledNetIDR:    r.UnsettledNetIdr,
			SettledNetIDR:      r.SettledNetIdr,
		})
	}

	for _, e := range entryRows {
		resp.Entries = append(resp.Entries, LedgerEntryView{
			ID:               e.ID,
			VendorID:         e.VendorID,
			VendorName:       e.VendorName,
			VendorSlug:       e.VendorSlug,
			OrderID:          e.OrderID,
			OrderNumber:      e.OrderNumber,
			PaymentID:        e.PaymentID,
			GrossAmountIDR:   e.GrossAmountIdr,
			CommissionBPS:    e.CommissionBps,
			CommissionIDR:    e.CommissionIdr,
			NetVendorIDR:     e.NetVendorIdr,
			SettlementStatus: e.SettlementStatus,
			SettledAt:        e.SettledAt,
			CreatedAt:        e.CreatedAt,
		})
	}
	return resp, nil
}

// SettleVendorLedgers marks UNSETTLED foodcourt_ledgers rows for a vendor as SETTLED.
func (s *Service) SettleVendorLedgers(ctx context.Context, outletID uuid.UUID, in SettleLedgerInput) (*SettleLedgerResult, error) {
	if _, err := s.queries.GetFoodcourtVendorByID(ctx, db.GetFoodcourtVendorByIDParams{
		OutletID: outletID,
		ID:       in.VendorID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Tenant food court tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("foodcourt.SettleVendorLedgers: lookup vendor: %w", err)
	}

	var ids []uuid.UUID
	if len(in.LedgerIDs) > 0 {
		ids = in.LedgerIDs
	}

	settledCount, err := s.queries.SettleFoodcourtLedgersByVendor(ctx, db.SettleFoodcourtLedgersByVendorParams{
		OutletID:  outletID,
		VendorID:  in.VendorID,
		LedgerIds: ids,
	})
	if err != nil {
		return nil, fmt.Errorf("foodcourt.SettleVendorLedgers: settle: %w", err)
	}
	return &SettleLedgerResult{
		VendorID:     in.VendorID,
		SettledCount: settledCount,
	}, nil
}

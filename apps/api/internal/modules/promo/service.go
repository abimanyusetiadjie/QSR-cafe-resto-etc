package promo

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/pkg/response"
)

// VoucherView represents a promo voucher record for Admin & validation.
type VoucherView struct {
	ID             uuid.UUID  `json:"id"`
	OutletID       uuid.UUID  `json:"outlet_id"`
	Code           string     `json:"code"`
	Name           string     `json:"name"`
	DiscountType   string     `json:"discount_type"`
	DiscountValue  int64      `json:"discount_value"`
	MaxDiscountIDR int64      `json:"max_discount_idr"`
	MinOrderIDR    int64      `json:"min_order_idr"`
	UsageLimit     int32      `json:"usage_limit"`
	UsedCount      int32      `json:"used_count"`
	StartsAt       *time.Time `json:"starts_at,omitempty"`
	EndsAt         *time.Time `json:"ends_at,omitempty"`
	IsActive       bool       `json:"is_active"`
	CreatedAt      time.Time  `json:"created_at"`
}

// UpsertVoucherInput defines payload for creating/updating a voucher in Admin.
type UpsertVoucherInput struct {
	Code           string     `json:"code" validate:"required,min=3,max=40"`
	Name           string     `json:"name" validate:"required,min=2,max=120"`
	DiscountType   string     `json:"discount_type" validate:"required,oneof=PERCENT FIXED_IDR"`
	DiscountValue  int64      `json:"discount_value" validate:"gte=1"`
	MaxDiscountIDR int64      `json:"max_discount_idr" validate:"gte=0"`
	MinOrderIDR    int64      `json:"min_order_idr" validate:"gte=0"`
	UsageLimit     int32      `json:"usage_limit" validate:"gte=0"`
	StartsAt       *time.Time `json:"starts_at"`
	EndsAt         *time.Time `json:"ends_at"`
	IsActive       bool       `json:"is_active"`
}

// ValidateVoucherInput checks a promo code against a guest's cart subtotal.
type ValidateVoucherInput struct {
	Code        string `json:"code" validate:"required,min=2,max=40"`
	SubtotalIDR int64  `json:"subtotal_idr" validate:"gte=0"`
}

// ValidateVoucherResponse returns the exact calculated integer discount for a voucher code.
type ValidateVoucherResponse struct {
	Valid          bool        `json:"valid"`
	DiscountIDR    int64       `json:"discount_idr"`
	Message        string      `json:"message"`
	Voucher        VoucherView `json:"voucher"`
}

// AppliedVoucherResult is returned by ApplyVoucherTx inside checkout pgx.Tx.
type AppliedVoucherResult struct {
	VoucherID   uuid.UUID
	Code        string
	DiscountIDR int64
}

// Service manages per-outlet promo voucher CRUD, validation, and atomic redemption.
type Service struct {
	queries db.Querier
	log     *slog.Logger
}

// NewService builds a promo Service.
func NewService(queries db.Querier, log *slog.Logger) *Service {
	return &Service{queries: queries, log: log}
}

func toVoucherView(v db.Voucher) VoucherView {
	return VoucherView{
		ID:             v.ID,
		OutletID:       v.OutletID,
		Code:           v.Code,
		Name:           v.Name,
		DiscountType:   v.DiscountType,
		DiscountValue:  v.DiscountValue,
		MaxDiscountIDR: v.MaxDiscountIdr,
		MinOrderIDR:    v.MinOrderIdr,
		UsageLimit:     v.UsageLimit,
		UsedCount:      v.UsedCount,
		StartsAt:       v.StartsAt,
		EndsAt:         v.EndsAt,
		IsActive:       v.IsActive,
		CreatedAt:      v.CreatedAt,
	}
}

// ComputeDiscountIDR calculates exact integer discount in IDR (zero floats).
// For PERCENT, discount_value is stored in basis points (e.g. 1500 = 15%).
func ComputeDiscountIDR(v db.Voucher, subtotalIDR int64) int64 {
	if subtotalIDR <= 0 {
		return 0
	}
	var disc int64
	switch v.DiscountType {
	case "PERCENT":
		disc = (subtotalIDR * v.DiscountValue) / 10000
		if v.MaxDiscountIdr > 0 && disc > v.MaxDiscountIdr {
			disc = v.MaxDiscountIdr
		}
	case "FIXED_IDR":
		disc = v.DiscountValue
	}
	if disc > subtotalIDR {
		disc = subtotalIDR
	}
	if disc < 0 {
		disc = 0
	}
	return disc
}

func checkVoucherEligibility(v db.Voucher, subtotalIDR int64, now time.Time) error {
	if !v.IsActive {
		return response.NewAppError(http.StatusUnprocessableEntity, "VOUCHER_INVALID", "Kode promo sedang tidak aktif.", nil, nil)
	}
	if v.StartsAt != nil && now.Before(*v.StartsAt) {
		return response.NewAppError(http.StatusUnprocessableEntity, "VOUCHER_INVALID", "Kode promo belum memasuki masa berlaku.", nil, nil)
	}
	if v.EndsAt != nil && now.After(*v.EndsAt) {
		return response.NewAppError(http.StatusUnprocessableEntity, "VOUCHER_INVALID", "Kode promo sudah kedaluwarsa.", nil, nil)
	}
	if v.UsageLimit > 0 && v.UsedCount >= v.UsageLimit {
		return response.NewAppError(http.StatusUnprocessableEntity, "VOUCHER_EXHAUSTED", "Kuota kode promo sudah habis.", nil, nil)
	}
	if subtotalIDR < v.MinOrderIdr {
		return response.NewAppError(
			http.StatusUnprocessableEntity,
			"VOUCHER_MIN_ORDER",
			fmt.Sprintf("Minimal belanja untuk kode %s adalah Rp%d.", v.Code, v.MinOrderIdr),
			map[string]any{"min_order_idr": v.MinOrderIdr},
			nil,
		)
	}
	return nil
}

// ValidatePublic checks a voucher code for a public outlet slug before checkout.
func (s *Service) ValidatePublic(ctx context.Context, slug string, in ValidateVoucherInput) (*ValidateVoucherResponse, error) {
	o, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("promo.ValidatePublic: lookup outlet: %w", err)
	}
	v, err := s.queries.GetVoucherByCodeAndOutlet(ctx, db.GetVoucherByCodeAndOutletParams{
		OutletID: o.ID,
		Code:     strings.TrimSpace(in.Code),
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "VOUCHER_NOT_FOUND", "Kode promo tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("promo.ValidatePublic: lookup voucher: %w", err)
	}
	if err := checkVoucherEligibility(v, in.SubtotalIDR, time.Now().UTC()); err != nil {
		return nil, err
	}
	disc := ComputeDiscountIDR(v, in.SubtotalIDR)
	return &ValidateVoucherResponse{
		Valid:       true,
		DiscountIDR: disc,
		Message:     fmt.Sprintf("Promo %s berhasil diterapkan!", v.Code),
		Voucher:     toVoucherView(v),
	}, nil
}

// ApplyVoucherTx atomically validates & consumes 1 quota slot inside an active pgx.Tx.
func (s *Service) ApplyVoucherTx(ctx context.Context, qtx *db.Queries, outletID uuid.UUID, rawCode string, subtotalIDR int64) (*AppliedVoucherResult, error) {
	code := strings.ToUpper(strings.TrimSpace(rawCode))
	if code == "" {
		return nil, nil
	}
	v, err := qtx.GetVoucherByCodeAndOutlet(ctx, db.GetVoucherByCodeAndOutletParams{
		OutletID: outletID,
		Code:     code,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "VOUCHER_NOT_FOUND", "Kode promo tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("promo.ApplyVoucherTx: lookup voucher: %w", err)
	}
	if err := checkVoucherEligibility(v, subtotalIDR, time.Now().UTC()); err != nil {
		return nil, err
	}
	consumed, err := qtx.IncrementVoucherUsedAtomic(ctx, db.IncrementVoucherUsedAtomicParams{
		OutletID: outletID,
		ID:       v.ID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusConflict, "VOUCHER_EXHAUSTED", "Kuota kode promo baru saja habis.", nil, err)
		}
		return nil, fmt.Errorf("promo.ApplyVoucherTx: consume quota: %w", err)
	}
	disc := ComputeDiscountIDR(consumed, subtotalIDR)
	return &AppliedVoucherResult{
		VoucherID:   consumed.ID,
		Code:        consumed.Code,
		DiscountIDR: disc,
	}, nil
}

// ListByOutlet lists all vouchers for Admin.
func (s *Service) ListByOutlet(ctx context.Context, outletID uuid.UUID) ([]VoucherView, error) {
	rows, err := s.queries.ListVouchersByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("promo.ListByOutlet: %w", err)
	}
	out := make([]VoucherView, 0, len(rows))
	for _, r := range rows {
		out = append(out, toVoucherView(r))
	}
	return out, nil
}

// Create inserts a new voucher for outletID.
func (s *Service) Create(ctx context.Context, outletID uuid.UUID, in UpsertVoucherInput) (VoucherView, error) {
	if in.DiscountType == "PERCENT" && in.DiscountValue > 10000 {
		return VoucherView{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Diskon persentase maksimal 100% (10000 bps).", nil, nil)
	}
	row, err := s.queries.CreateVoucher(ctx, db.CreateVoucherParams{
		OutletID:       outletID,
		Code:           strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:           strings.TrimSpace(in.Name),
		DiscountType:   in.DiscountType,
		DiscountValue:  in.DiscountValue,
		MaxDiscountIdr: in.MaxDiscountIDR,
		MinOrderIdr:    in.MinOrderIDR,
		UsageLimit:     in.UsageLimit,
		StartsAt:       in.StartsAt,
		EndsAt:         in.EndsAt,
		IsActive:       in.IsActive,
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return VoucherView{}, response.NewAppError(http.StatusConflict, "DUPLICATE_VOUCHER", "Kode promo sudah terdaftar di outlet ini.", nil, err)
		}
		return VoucherView{}, fmt.Errorf("promo.Create: %w", err)
	}
	return toVoucherView(row), nil
}

// Update modifies a voucher for outletID.
func (s *Service) Update(ctx context.Context, outletID, voucherID uuid.UUID, in UpsertVoucherInput) (VoucherView, error) {
	if in.DiscountType == "PERCENT" && in.DiscountValue > 10000 {
		return VoucherView{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Diskon persentase maksimal 100% (10000 bps).", nil, nil)
	}
	row, err := s.queries.UpdateVoucherByOutlet(ctx, db.UpdateVoucherByOutletParams{
		OutletID:       outletID,
		ID:             voucherID,
		Name:           strings.TrimSpace(in.Name),
		DiscountType:   in.DiscountType,
		DiscountValue:  in.DiscountValue,
		MaxDiscountIdr: in.MaxDiscountIDR,
		MinOrderIdr:    in.MinOrderIDR,
		UsageLimit:     in.UsageLimit,
		StartsAt:       in.StartsAt,
		EndsAt:         in.EndsAt,
		IsActive:       in.IsActive,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return VoucherView{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Voucher tidak ditemukan.", nil, err)
		}
		return VoucherView{}, fmt.Errorf("promo.Update: %w", err)
	}
	return toVoucherView(row), nil
}

// Delete removes a voucher for outletID.
func (s *Service) Delete(ctx context.Context, outletID, voucherID uuid.UUID) error {
	affected, err := s.queries.DeleteVoucherByOutlet(ctx, db.DeleteVoucherByOutletParams{
		OutletID: outletID,
		ID:       voucherID,
	})
	if err != nil {
		return fmt.Errorf("promo.Delete: %w", err)
	}
	if affected == 0 {
		return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Voucher tidak ditemukan.", nil, nil)
	}
	return nil
}

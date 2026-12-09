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
	AutoApply      bool       `json:"auto_apply"`
	HappyHourStart string     `json:"happy_hour_start,omitempty"`
	HappyHourEnd   string     `json:"happy_hour_end,omitempty"`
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
	AutoApply      bool       `json:"auto_apply"`
	HappyHourStart string     `json:"happy_hour_start" validate:"omitempty,max=5"`
	HappyHourEnd   string     `json:"happy_hour_end" validate:"omitempty,max=5"`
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
		AutoApply:      v.AutoApply,
		HappyHourStart: v.HappyHourStart,
		HappyHourEnd:   v.HappyHourEnd,
		CreatedAt:      v.CreatedAt,
	}
}

func parseHHMM(hhmm string) (int, bool) {
	parts := strings.Split(strings.TrimSpace(hhmm), ":")
	if len(parts) != 2 {
		return 0, false
	}
	var h, m int
	if _, err := fmt.Sscanf(parts[0], "%d", &h); err != nil || h < 0 || h > 23 {
		return 0, false
	}
	if _, err := fmt.Sscanf(parts[1], "%d", &m); err != nil || m < 0 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

func isWithinHappyHour(v db.Voucher, now time.Time, tz string) bool {
	if strings.TrimSpace(v.HappyHourStart) == "" || strings.TrimSpace(v.HappyHourEnd) == "" {
		return true
	}
	startMin, okStart := parseHHMM(v.HappyHourStart)
	endMin, okEnd := parseHHMM(v.HappyHourEnd)
	if !okStart || !okEnd || startMin == endMin {
		return true
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.FixedZone("WIB", 7*3600)
	}
	localNow := now.In(loc)
	curMin := localNow.Hour()*60 + localNow.Minute()
	if startMin < endMin {
		return curMin >= startMin && curMin < endMin
	}
	return curMin >= startMin || curMin < endMin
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

func checkVoucherEligibility(v db.Voucher, subtotalIDR int64, now time.Time, tz string) error {
	if !v.IsActive {
		return response.NewAppError(http.StatusUnprocessableEntity, "VOUCHER_INVALID", "Kode promo sedang tidak aktif.", nil, nil)
	}
	if v.StartsAt != nil && now.Before(*v.StartsAt) {
		return response.NewAppError(http.StatusUnprocessableEntity, "VOUCHER_INVALID", "Kode promo belum memasuki masa berlaku.", nil, nil)
	}
	if v.EndsAt != nil && now.After(*v.EndsAt) {
		return response.NewAppError(http.StatusUnprocessableEntity, "VOUCHER_INVALID", "Kode promo sudah kedaluwarsa.", nil, nil)
	}
	if !isWithinHappyHour(v, now, tz) {
		return response.NewAppError(
			http.StatusUnprocessableEntity,
			"VOUCHER_OUTSIDE_HAPPY_HOUR",
			fmt.Sprintf("Promo %s hanya berlaku pada jam Happy Hour %s – %s.", v.Code, v.HappyHourStart, v.HappyHourEnd),
			nil,
			nil,
		)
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
	if err := checkVoucherEligibility(v, in.SubtotalIDR, time.Now().UTC(), o.Timezone); err != nil {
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

// GetActiveAutoPromoPublic returns the best currently-active Happy Hour / Auto-Apply promo for an outlet.
func (s *Service) GetActiveAutoPromoPublic(ctx context.Context, slug string, subtotalIDR int64) (*ValidateVoucherResponse, error) {
	o, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("promo.GetActiveAutoPromoPublic: lookup outlet: %w", err)
	}
	list, err := s.queries.ListAutoApplyVouchersByOutlet(ctx, o.ID)
	if err != nil {
		return nil, fmt.Errorf("promo.GetActiveAutoPromoPublic: list auto vouchers: %w", err)
	}
	now := time.Now().UTC()
	var best *db.Voucher
	var bestDisc int64 = -1
	for i := range list {
		v := list[i]
		if !isWithinHappyHour(v, now, o.Timezone) {
			continue
		}
		disc := int64(0)
		if subtotalIDR >= v.MinOrderIdr {
			disc = ComputeDiscountIDR(v, subtotalIDR)
		}
		if best == nil || disc > bestDisc {
			vCopy := v
			best = &vCopy
			bestDisc = disc
		}
	}
	if best == nil {
		return nil, nil
	}
	eligible := subtotalIDR >= best.MinOrderIdr && bestDisc > 0
	msg := fmt.Sprintf("Happy Hour aktif: %s", best.Name)
	if !eligible && best.MinOrderIdr > 0 {
		msg = fmt.Sprintf("Happy Hour %s — minimal belanja Rp%d", best.Name, best.MinOrderIdr)
	}
	return &ValidateVoucherResponse{
		Valid:       eligible,
		DiscountIDR: bestDisc,
		Message:     msg,
		Voucher:     toVoucherView(*best),
	}, nil
}

// ApplyVoucherTx atomically validates & consumes 1 quota slot inside an active pgx.Tx.
func (s *Service) ApplyVoucherTx(ctx context.Context, qtx *db.Queries, outletID uuid.UUID, tz, rawCode string, subtotalIDR int64) (*AppliedVoucherResult, error) {
	code := strings.ToUpper(strings.TrimSpace(rawCode))
	if code == "" {
		return s.ApplyBestAutoVoucherTx(ctx, qtx, outletID, tz, subtotalIDR)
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
	if err := checkVoucherEligibility(v, subtotalIDR, time.Now().UTC(), tz); err != nil {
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

// ApplyBestAutoVoucherTx automatically applies the highest-value active Happy Hour promo when no manual voucher was given.
func (s *Service) ApplyBestAutoVoucherTx(ctx context.Context, qtx *db.Queries, outletID uuid.UUID, tz string, subtotalIDR int64) (*AppliedVoucherResult, error) {
	list, err := qtx.ListAutoApplyVouchersByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("promo.ApplyBestAutoVoucherTx: list auto vouchers: %w", err)
	}
	now := time.Now().UTC()
	var best *db.Voucher
	var bestDisc int64
	for i := range list {
		v := list[i]
		if err := checkVoucherEligibility(v, subtotalIDR, now, tz); err != nil {
			continue
		}
		disc := ComputeDiscountIDR(v, subtotalIDR)
		if disc > bestDisc {
			vCopy := v
			best = &vCopy
			bestDisc = disc
		}
	}
	if best == nil || bestDisc <= 0 {
		return nil, nil
	}
	consumed, err := qtx.IncrementVoucherUsedAtomic(ctx, db.IncrementVoucherUsedAtomicParams{
		OutletID: outletID,
		ID:       best.ID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, fmt.Errorf("promo.ApplyBestAutoVoucherTx: consume quota: %w", err)
	}
	return &AppliedVoucherResult{
		VoucherID:   consumed.ID,
		Code:        consumed.Code,
		DiscountIDR: ComputeDiscountIDR(consumed, subtotalIDR),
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
		AutoApply:      in.AutoApply,
		HappyHourStart: strings.TrimSpace(in.HappyHourStart),
		HappyHourEnd:   strings.TrimSpace(in.HappyHourEnd),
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
		AutoApply:      in.AutoApply,
		HappyHourStart: strings.TrimSpace(in.HappyHourStart),
		HappyHourEnd:   strings.TrimSpace(in.HappyHourEnd),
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

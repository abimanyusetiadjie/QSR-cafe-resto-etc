package foodcourt

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// VendorProductItem is a scoped menu product returned to a Food Court booth owner.
type VendorProductItem struct {
	ID           uuid.UUID `json:"id"`
	SKU          string    `json:"sku"`
	Name         string    `json:"name"`
	PriceIDR     int64     `json:"price_idr"`
	ImageWebPURL string    `json:"image_webp_url"`
	TrackStock   bool      `json:"track_stock"`
	DailyStock   int32     `json:"daily_stock"`
	IsAvailable  bool      `json:"is_available"`
}

// VendorPortalDashboard aggregates strict booth-scoped telemetry, menu stock, and settlement entries.
type VendorPortalDashboard struct {
	OutletID   uuid.UUID           `json:"outlet_id"`
	OutletName string              `json:"outlet_name"`
	Vendor     VendorView          `json:"vendor"`
	Products   []VendorProductItem   `json:"products"`
	Ledger     *LedgerReportResponse `json:"ledger"`
}

// VendorStockUpdateInput toggles stock/availability on a vendor-owned product.
type VendorStockUpdateInput struct {
	TrackStock  bool  `json:"track_stock"`
	DailyStock  int32 `json:"daily_stock" validate:"gte=0"`
	IsAvailable bool  `json:"is_available"`
}

// GetVendorPortalDashboard loads scoped vendor info, booth products, and booth-only revenue ledger.
func (s *Service) GetVendorPortalDashboard(ctx context.Context, outletID, vendorID uuid.UUID, from, to time.Time) (*VendorPortalDashboard, error) {
	o, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("foodcourt.GetVendorPortalDashboard: lookup outlet: %w", err)
	}

	vRow, err := s.queries.GetFoodcourtVendorByID(ctx, db.GetFoodcourtVendorByIDParams{
		OutletID: outletID,
		ID:       vendorID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Tenant booth tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("foodcourt.GetVendorPortalDashboard: lookup vendor: %w", err)
	}

	prodRows, err := s.queries.ListProductsByVendorAndOutlet(ctx, db.ListProductsByVendorAndOutletParams{
		OutletID: outletID,
		VendorID: &vendorID,
	})
	if err != nil {
		return nil, fmt.Errorf("foodcourt.GetVendorPortalDashboard: list products: %w", err)
	}
	prods := make([]VendorProductItem, 0, len(prodRows))
	for _, p := range prodRows {
		prods = append(prods, VendorProductItem{
			ID:           p.ID,
			SKU:          p.Sku,
			Name:         p.Name,
			PriceIDR:     p.PriceIdr,
			ImageWebPURL: p.ImageWebpUrl,
			TrackStock:   p.TrackStock,
			DailyStock:   p.DailyStock,
			IsAvailable:  p.IsAvailable,
		})
	}

	vid := vendorID
	ledger, err := s.GetLedgerReport(ctx, outletID, &vid, from, to)
	if err != nil {
		return nil, fmt.Errorf("foodcourt.GetVendorPortalDashboard: ledger: %w", err)
	}

	return &VendorPortalDashboard{
		OutletID:   o.ID,
		OutletName: o.Name,
		Vendor:     toVendorView(vRow),
		Products:   prods,
		Ledger:     ledger,
	}, nil
}

// UpdateVendorProductStock lets a booth owner toggle stock strictly on products belonging to vendorID.
func (s *Service) UpdateVendorProductStock(ctx context.Context, outletID, vendorID, productID uuid.UUID, in VendorStockUpdateInput) (VendorProductItem, error) {
	row, err := s.queries.UpdateVendorProductStock(ctx, db.UpdateVendorProductStockParams{
		OutletID:    outletID,
		VendorID:    &vendorID,
		ID:          productID,
		TrackStock:  in.TrackStock,
		DailyStock:  in.DailyStock,
		IsAvailable: in.IsAvailable,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return VendorProductItem{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Menu booth tidak ditemukan atau bukan milik booth Anda.", nil, err)
		}
		return VendorProductItem{}, fmt.Errorf("foodcourt.UpdateVendorProductStock: %w", err)
	}
	if s.cacheInvalidator != nil {
		s.cacheInvalidator.InvalidateCache(ctx, outletID)
	}
	return VendorProductItem{
		ID:           row.ID,
		SKU:          row.Sku,
		Name:         row.Name,
		PriceIDR:     row.PriceIdr,
		ImageWebPURL: row.ImageWebpUrl,
		TrackStock:   row.TrackStock,
		DailyStock:   row.DailyStock,
		IsAvailable:  row.IsAvailable,
	}, nil
}

// VendorDashboard handles GET /api/v1/vendor/dashboard (strictly scoped to claims.VendorID).
func (h *Handler) VendorDashboard(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.OutletID == nil || claims.VendorID == nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Akun tidak terikat pada booth tenant Food Court.", nil, nil))
		return
	}
	now := time.Now().UTC()
	from := now.AddDate(0, 0, -30)
	to := now.Add(24 * time.Hour)

	data, err := h.svc.GetVendorPortalDashboard(r.Context(), *claims.OutletID, *claims.VendorID, from, to)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, data)
}

// VendorUpdateProductStock handles PATCH /api/v1/vendor/products/:product_id/stock.
func (h *Handler) VendorUpdateProductStock(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.OutletID == nil || claims.VendorID == nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Akun tidak terikat pada booth tenant Food Court.", nil, nil))
		return
	}
	productID, err := uuid.Parse(chi.URLParam(r, "product_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format product_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[VendorStockUpdateInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	updated, err := h.svc.UpdateVendorProductStock(r.Context(), *claims.OutletID, *claims.VendorID, productID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated)
}

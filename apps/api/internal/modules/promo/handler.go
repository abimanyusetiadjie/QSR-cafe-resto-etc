package promo

import (
	"log/slog"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes public voucher validation and admin voucher CRUD endpoints.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates a promo Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// PublicValidate handles POST /api/v1/public/outlets/:slug/vouchers/validate.
func (h *Handler) PublicValidate(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	req, err := validator.DecodeAndValidate[ValidateVoucherInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	res, err := h.svc.ValidatePublic(r.Context(), slug, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

// PublicAutoPromo handles GET /api/v1/public/outlets/:slug/vouchers/auto?subtotal_idr=...
func (h *Handler) PublicAutoPromo(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	var subtotalIDR int64
	if raw := r.URL.Query().Get("subtotal_idr"); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil && parsed >= 0 {
			subtotalIDR = parsed
		}
	}
	res, err := h.svc.GetActiveAutoPromoPublic(r.Context(), slug, subtotalIDR)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

// List handles GET /api/v1/outlets/:outlet_id/admin/vouchers.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	list, err := h.svc.ListByOutlet(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, list)
}

// Create handles POST /api/v1/outlets/:outlet_id/admin/vouchers.
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[UpsertVoucherInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	created, err := h.svc.Create(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, created)
}

// Update handles PUT /api/v1/outlets/:outlet_id/admin/vouchers/:voucher_id.
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	voucherID, err := uuid.Parse(chi.URLParam(r, "voucher_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format voucher_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[UpsertVoucherInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	updated, err := h.svc.Update(r.Context(), outletID, voucherID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated)
}

// Delete handles DELETE /api/v1/outlets/:outlet_id/admin/vouchers/:voucher_id.
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	voucherID, err := uuid.Parse(chi.URLParam(r, "voucher_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format voucher_id tidak valid.", nil, err))
		return
	}
	if err := h.svc.Delete(r.Context(), outletID, voucherID); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"deleted": true})
}

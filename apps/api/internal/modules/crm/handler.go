package crm

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes public loyalty lookup and admin WAHA configuration endpoints.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates a crm Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

type testWahaRequest struct {
	Phone string `json:"phone" validate:"required,min=9,max=25"`
	Text  string `json:"text" validate:"required,min=1,max=500"`
}

// PublicLoyalty handles GET /api/v1/public/outlets/:slug/loyalty?phone=08...
func (h *Handler) PublicLoyalty(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	phone := r.URL.Query().Get("phone")
	res, err := h.svc.GetPublicLoyaltyByPhone(r.Context(), slug, phone)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

// GetWahaConfig handles GET /api/v1/outlets/:outlet_id/admin/waha-config.
func (h *Handler) GetWahaConfig(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	cfg, err := h.svc.GetWahaConfig(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, cfg)
}

// UpsertWahaConfig handles PUT /api/v1/outlets/:outlet_id/admin/waha-config.
func (h *Handler) UpsertWahaConfig(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[UpsertWahaConfigInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	summary, err := h.svc.UpsertWahaConfig(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, summary)
}

// TestWaha handles POST /api/v1/outlets/:outlet_id/admin/waha/test.
func (h *Handler) TestWaha(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[testWahaRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	if err := h.svc.SendWahaText(r.Context(), outletID, req.Phone, req.Text); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"sent": true})
}

// ListCustomers handles GET /api/v1/outlets/:outlet_id/admin/customers.
func (h *Handler) ListCustomers(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	list, err := h.svc.ListCustomers(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, list)
}

// AnonymizeCustomer handles POST /api/v1/outlets/:outlet_id/admin/customers/:customer_id/anonymize.
func (h *Handler) AnonymizeCustomer(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	custID, err := uuid.Parse(chi.URLParam(r, "customer_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format customer_id tidak valid.", nil, err))
		return
	}
	res, err := h.svc.AnonymizeCustomer(r.Context(), outletID, custID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

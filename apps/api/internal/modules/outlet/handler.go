package outlet

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes HTTP endpoints for outlet bootstrap and admin configuration.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates an outlet Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// PublicBootstrap handles GET /api/v1/public/outlets/:slug/bootstrap.
func (h *Handler) PublicBootstrap(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	tableToken := r.URL.Query().Get("table_token")
	sessionToken := r.URL.Query().Get("session_token")

	res, err := h.svc.GetPublicBootstrap(r.Context(), slug, tableToken, sessionToken)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

// POSBootstrap handles GET /api/v1/outlets/:outlet_id/pos/bootstrap.
func (h *Handler) POSBootstrap(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	res, err := h.svc.GetOutletBootstrapByID(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

// GetSettings handles GET /api/v1/outlets/:outlet_id/admin/settings.
func (h *Handler) GetSettings(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	cfg, err := h.svc.GetSettings(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, cfg)
}

// UpdateSettings handles PUT /api/v1/outlets/:outlet_id/admin/settings.
func (h *Handler) UpdateSettings(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[SettingsConfig](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	updated, err := h.svc.UpdateSettings(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated)
}

// UpdateBranding handles PUT /api/v1/outlets/:outlet_id/admin/branding.
func (h *Handler) UpdateBranding(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[UpdateBrandingInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	res, err := h.svc.UpdateBranding(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

// ListPaymentConfigs handles GET /api/v1/outlets/:outlet_id/admin/payment-configs.
func (h *Handler) ListPaymentConfigs(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	configs, err := h.svc.ListPaymentConfigs(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, configs)
}

// UpsertPaymentConfig handles PUT /api/v1/outlets/:outlet_id/admin/payment-configs.
func (h *Handler) UpsertPaymentConfig(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[UpsertPaymentConfigInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	summary, err := h.svc.UpsertPaymentConfig(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, summary)
}

// ListStations handles GET /api/v1/outlets/:outlet_id/admin/stations.
func (h *Handler) ListStations(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	stations, err := h.svc.ListStations(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, stations)
}

// ListTables handles GET /api/v1/outlets/:outlet_id/admin/tables.
func (h *Handler) ListTables(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	tables, err := h.svc.ListTables(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, tables)
}

// CreateTable handles POST /api/v1/outlets/:outlet_id/admin/tables.
func (h *Handler) CreateTable(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[CreateTableInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	created, err := h.svc.CreateTable(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, created)
}

// CreateStation handles POST /api/v1/outlets/:outlet_id/admin/stations.
func (h *Handler) CreateStation(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[CreateStationInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	created, err := h.svc.CreateStation(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, created)
}

// UpdateOrderIntake handles PATCH /api/v1/outlets/:outlet_id/pos/order-intake.
func (h *Handler) UpdateOrderIntake(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[UpdateOrderIntakeInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	updated, err := h.svc.UpdateOrderIntake(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated)
}

// DeleteTable handles DELETE /api/v1/outlets/:outlet_id/admin/tables/:table_id.
func (h *Handler) DeleteTable(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	tableID, err := uuid.Parse(chi.URLParam(r, "table_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format table_id tidak valid.", nil, err))
		return
	}
	if err := h.svc.DeleteTable(r.Context(), outletID, tableID); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"deleted": true})
}

// DeletePrinter handles DELETE /api/v1/outlets/:outlet_id/admin/printers/:printer_id.
func (h *Handler) DeletePrinter(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	printerID, err := uuid.Parse(chi.URLParam(r, "printer_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format printer_id tidak valid.", nil, err))
		return
	}
	if err := h.svc.DeletePrinter(r.Context(), outletID, printerID); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"deleted": true})
}

package foodcourt

import (
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes HTTP endpoints for Food Court vendor management and revenue-sharing ledgers.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates a foodcourt Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// ListVendors handles GET /api/v1/outlets/:outlet_id/admin/vendors.
func (h *Handler) ListVendors(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	vendors, err := h.svc.ListVendors(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, vendors)
}

// CreateVendor handles POST /api/v1/outlets/:outlet_id/admin/vendors.
func (h *Handler) CreateVendor(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[CreateVendorInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	vendor, err := h.svc.CreateVendor(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, vendor)
}

// UpdateVendor handles PUT /api/v1/outlets/:outlet_id/admin/vendors/:vendor_id.
func (h *Handler) UpdateVendor(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	vendorID, err := uuid.Parse(chi.URLParam(r, "vendor_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format vendor_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[UpdateVendorInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	vendor, err := h.svc.UpdateVendor(r.Context(), outletID, vendorID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, vendor)
}

// LedgerReport handles GET /api/v1/outlets/:outlet_id/admin/reports/foodcourt-ledger.
func (h *Handler) LedgerReport(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}

	now := time.Now().UTC()
	from := now.AddDate(0, 0, -30)
	to := now.Add(24 * time.Hour)

	if rawFrom := strings.TrimSpace(r.URL.Query().Get("from")); rawFrom != "" {
		if parsed, err := parseDateOrRFC3339(rawFrom, false); err == nil {
			from = parsed
		}
	}
	if rawTo := strings.TrimSpace(r.URL.Query().Get("to")); rawTo != "" {
		if parsed, err := parseDateOrRFC3339(rawTo, true); err == nil {
			to = parsed
		}
	}

	var vendorID *uuid.UUID
	if rawVendor := strings.TrimSpace(r.URL.Query().Get("vendor_id")); rawVendor != "" {
		parsed, err := uuid.Parse(rawVendor)
		if err != nil {
			response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format vendor_id tidak valid.", nil, err))
			return
		}
		vendorID = &parsed
	}

	report, err := h.svc.GetLedgerReport(r.Context(), outletID, vendorID, from, to)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, report)
}

// SettleLedgers handles POST /api/v1/outlets/:outlet_id/admin/reports/foodcourt-ledger/settle.
func (h *Handler) SettleLedgers(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[SettleLedgerInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	res, err := h.svc.SettleVendorLedgers(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

func parseDateOrRFC3339(raw string, endOfDay bool) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t, nil
	}
	d, err := time.Parse("2006-01-02", raw)
	if err != nil {
		return time.Time{}, err
	}
	if endOfDay {
		return d.Add(23*time.Hour + 59*time.Minute + 59*time.Second), nil
	}
	return d, nil
}

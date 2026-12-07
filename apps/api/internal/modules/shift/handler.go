package shift

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes HTTP endpoints for cashier shift lifecycle and admin shift reports.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates a shift Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

type openShiftRequest struct {
	OpeningCashIDR int64  `json:"opening_cash_idr" validate:"gte=0"`
	Notes          string `json:"notes" validate:"max=300"`
}

type cashMovementRequest struct {
	MovementType string `json:"movement_type" validate:"required,oneof=CASH_IN CASH_OUT"`
	AmountIDR    int64  `json:"amount_idr" validate:"required,gt=0"`
	Reason       string `json:"reason" validate:"required,min=2,max=250"`
}

type closeShiftRequest struct {
	ActualCashIDR int64  `json:"actual_cash_idr" validate:"gte=0"`
	Notes         string `json:"notes" validate:"max=300"`
}

// GetActive handles GET /api/v1/outlets/:outlet_id/pos/shifts/active.
func (h *Handler) GetActive(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi tidak ditemukan.", nil, nil))
		return
	}
	active, err := h.svc.GetActiveShift(r.Context(), outletID, claims.UserID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, active)
}

// Open handles POST /api/v1/outlets/:outlet_id/pos/shifts/open.
func (h *Handler) Open(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[openShiftRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	opened, err := h.svc.OpenShift(r.Context(), outletID, claims.UserID, req.OpeningCashIDR, req.Notes)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, opened)
}

// AddCashMovement handles POST /api/v1/outlets/:outlet_id/pos/shifts/:shift_id/cash-movements.
func (h *Handler) AddCashMovement(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi tidak ditemukan.", nil, nil))
		return
	}
	shiftID, err := uuid.Parse(chi.URLParam(r, "shift_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format shift_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[cashMovementRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	summary, err := h.svc.AddCashMovement(r.Context(), outletID, shiftID, claims.UserID, req.MovementType, req.AmountIDR, req.Reason)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, summary)
}

// Close handles POST /api/v1/outlets/:outlet_id/pos/shifts/:shift_id/close.
func (h *Handler) Close(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	shiftID, err := uuid.Parse(chi.URLParam(r, "shift_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format shift_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[closeShiftRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	closed, err := h.svc.CloseShift(r.Context(), outletID, shiftID, req.ActualCashIDR, req.Notes)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, closed)
}

// ListReport handles GET /api/v1/outlets/:outlet_id/admin/reports/shifts.
func (h *Handler) ListReport(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	rows, err := h.svc.ListShifts(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, rows)
}

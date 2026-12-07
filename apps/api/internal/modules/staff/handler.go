package staff

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes HTTP endpoints for outlet staff management in Back-Office Admin.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates a staff Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// List handles GET /api/v1/outlets/:outlet_id/admin/staff.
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

// Create handles POST /api/v1/outlets/:outlet_id/admin/staff.
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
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
	req, err := validator.DecodeAndValidate[CreateStaffInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	created, err := h.svc.Create(r.Context(), outletID, claims.Role, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, created)
}

// Update handles PATCH /api/v1/outlets/:outlet_id/admin/staff/:user_id.
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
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
	targetID, err := uuid.Parse(chi.URLParam(r, "user_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format user_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[UpdateStaffInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	updated, err := h.svc.Update(r.Context(), outletID, claims.UserID, claims.Role, targetID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated)
}

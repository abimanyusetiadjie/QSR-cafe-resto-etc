package printing

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes admin endpoints for Print Agents and Thermal Printers.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates a printing Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

type createAgentRequest struct {
	Name string `json:"name" validate:"required,min=2,max=80"`
}

// ListAgents handles GET /api/v1/outlets/:outlet_id/admin/print-agents.
func (h *Handler) ListAgents(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	agents, err := h.svc.ListAgents(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, agents)
}

// CreateAgent handles POST /api/v1/outlets/:outlet_id/admin/print-agents.
func (h *Handler) CreateAgent(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[createAgentRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	res, err := h.svc.CreateAgent(r.Context(), outletID, req.Name)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, res)
}

// ListPrinters handles GET /api/v1/outlets/:outlet_id/admin/printers.
func (h *Handler) ListPrinters(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	printers, err := h.svc.ListPrinters(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, printers)
}

// CreatePrinter handles POST /api/v1/outlets/:outlet_id/admin/printers.
func (h *Handler) CreatePrinter(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[CreatePrinterInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	row, err := h.svc.CreatePrinter(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, row)
}

// TestPrint handles POST /api/v1/outlets/:outlet_id/admin/printers/:printer_id/test.
func (h *Handler) TestPrint(w http.ResponseWriter, r *http.Request) {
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
	job, err := h.svc.EnqueueTestPrint(r.Context(), outletID, printerID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusAccepted, job)
}

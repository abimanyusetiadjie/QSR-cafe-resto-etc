package superadmin

import (
	"log/slog"
	"net/http"

	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes SaaS Superadmin HTTP endpoints.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler builds a superadmin Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// Overview handles GET /api/v1/superadmin/overview.
func (h *Handler) Overview(w http.ResponseWriter, r *http.Request) {
	data, err := h.svc.GetOverview(r.Context())
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, data)
}

// CreateTenant handles POST /api/v1/superadmin/tenants.
func (h *Handler) CreateTenant(w http.ResponseWriter, r *http.Request) {
	req, err := validator.DecodeAndValidate[CreateTenantInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	created, err := h.svc.CreateTenant(r.Context(), req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, created)
}

// OnboardOutlet handles POST /api/v1/superadmin/outlets.
func (h *Handler) OnboardOutlet(w http.ResponseWriter, r *http.Request) {
	req, err := validator.DecodeAndValidate[OnboardOutletInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	created, err := h.svc.OnboardOutlet(r.Context(), req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, created)
}

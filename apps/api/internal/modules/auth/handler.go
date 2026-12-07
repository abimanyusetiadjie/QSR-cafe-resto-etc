package auth

import (
	"log/slog"
	"net/http"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes HTTP endpoints for authentication.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates an auth Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

type loginRequest struct {
	Email    string `json:"email" validate:"required,email"`
	Password string `json:"password" validate:"required,min=6"`
}

type refreshRequest struct {
	RefreshToken string `json:"refresh_token" validate:"required"`
}

// Login handles POST /api/v1/auth/login.
func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	req, err := validator.DecodeAndValidate[loginRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	pair, err := h.svc.Login(r.Context(), req.Email, req.Password)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, pair)
}

// Refresh handles POST /api/v1/auth/refresh.
func (h *Handler) Refresh(w http.ResponseWriter, r *http.Request) {
	req, err := validator.DecodeAndValidate[refreshRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	pair, err := h.svc.Refresh(r.Context(), req.RefreshToken)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, pair)
}

// Logout handles POST /api/v1/auth/logout.
func (h *Handler) Logout(w http.ResponseWriter, r *http.Request) {
	req, err := validator.DecodeAndValidate[refreshRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	if err := h.svc.Logout(r.Context(), req.RefreshToken); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"logged_out": true})
}

// Me handles GET /api/v1/auth/me.
func (h *Handler) Me(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi tidak ditemukan.", nil, nil))
		return
	}
	profile, err := h.svc.Me(r.Context(), claims.UserID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, profile)
}

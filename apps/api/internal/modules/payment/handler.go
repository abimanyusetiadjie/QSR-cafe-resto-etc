package payment

import (
	"io"
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/pkg/response"
)

// Handler exposes HTTP webhook endpoints for Midtrans and Xendit.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates a payment Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// MidtransWebhook handles POST /api/v1/webhooks/midtrans/:outlet_id.
func (h *Handler) MidtransWebhook(w http.ResponseWriter, r *http.Request) {
	outletID, err := uuid.Parse(chi.URLParam(r, "outlet_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format outlet_id tidak valid.", nil, err))
		return
	}
	rawBody, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Gagal membaca body webhook.", nil, err))
		return
	}
	res, err := h.svc.HandleMidtransWebhook(r.Context(), outletID, rawBody)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

// XenditWebhook handles POST /api/v1/webhooks/xendit/:outlet_id.
func (h *Handler) XenditWebhook(w http.ResponseWriter, r *http.Request) {
	outletID, err := uuid.Parse(chi.URLParam(r, "outlet_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format outlet_id tidak valid.", nil, err))
		return
	}
	rawBody, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Gagal membaca body webhook.", nil, err))
		return
	}
	token := r.Header.Get("x-callback-token")
	res, err := h.svc.HandleXenditWebhook(r.Context(), outletID, token, rawBody)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

package order

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"

	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes HTTP endpoints for customer checkout and order tracking.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates an order Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// CreatePublicOrder handles POST /api/v1/public/outlets/:slug/orders.
func (h *Handler) CreatePublicOrder(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	idempotencyKey := r.Header.Get("Idempotency-Key")

	req, err := validator.DecodeAndValidate[CreatePublicOrderInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}

	outcome, err := h.svc.CreatePublicOrder(r.Context(), slug, idempotencyKey, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}

	if outcome.Replayed {
		w.Header().Set("X-Idempotency-Replayed", "true")
		response.RawJSON(w, outcome.StatusCode, outcome.ReplayedBody)
		return
	}

	response.JSON(w, r, outcome.StatusCode, outcome.Order)
}

// GetPublicOrder handles GET /api/v1/public/outlets/:slug/orders/:order_number.
func (h *Handler) GetPublicOrder(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	orderNumber := chi.URLParam(r, "order_number")

	detail, err := h.svc.GetPublicOrderByNumber(r.Context(), slug, orderNumber)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, detail)
}

// SimulateDevPay handles POST /api/v1/public/outlets/:slug/orders/:order_number/dev-simulate-pay
// (non-production environments only).
func (h *Handler) SimulateDevPay(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	orderNumber := chi.URLParam(r, "order_number")

	detail, err := h.svc.SimulateDevPaymentPaid(r.Context(), slug, orderNumber)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, detail)
}

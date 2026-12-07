package kitchen

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// Handler exposes HTTP endpoints for KDS boards and Queue TV Displays.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates a kitchen Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

type updateStatusRequest struct {
	Status string `json:"status" validate:"required,oneof=COOKING READY SERVED CANCELLED"`
}

// ListTickets handles GET /api/v1/outlets/:outlet_id/kds/tickets?station_id=&since_sequence_id=.
func (h *Handler) ListTickets(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}

	var stationID *uuid.UUID
	if rawStation := strings.TrimSpace(r.URL.Query().Get("station_id")); rawStation != "" {
		parsed, err := uuid.Parse(rawStation)
		if err != nil {
			response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format station_id tidak valid.", nil, err))
			return
		}
		stationID = &parsed
	}

	var sinceSeq int64
	if rawSeq := strings.TrimSpace(r.URL.Query().Get("since_sequence_id")); rawSeq != "" {
		parsed, err := strconv.ParseInt(rawSeq, 10, 64)
		if err != nil || parsed < 0 {
			response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format since_sequence_id tidak valid.", nil, err))
			return
		}
		sinceSeq = parsed
	}

	board, err := h.svc.ListTickets(r.Context(), outletID, stationID, sinceSeq)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, board, board.LatestSequenceID)
}

// UpdateTicketStatus handles PATCH /api/v1/outlets/:outlet_id/kds/tickets/:ticket_id/status.
func (h *Handler) UpdateTicketStatus(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}

	ticketID, err := uuid.Parse(chi.URLParam(r, "ticket_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format ticket_id tidak valid.", nil, err))
		return
	}

	req, err := validator.DecodeAndValidate[updateStatusRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}

	updated, err := h.svc.TransitionTicketStatus(r.Context(), outletID, ticketID, req.Status)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated, updated.SequenceID)
}

// QueueDisplay handles GET /api/v1/outlets/:outlet_id/kds/queue-display.
func (h *Handler) QueueDisplay(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	feed, err := h.svc.GetQueueDisplay(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, feed, feed.LatestSequenceID)
}

// PublicQueueDisplay handles GET /api/v1/public/outlets/:slug/queue-display.
func (h *Handler) PublicQueueDisplay(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	feed, err := h.svc.GetPublicQueueDisplayBySlug(r.Context(), slug)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, feed, feed.LatestSequenceID)
}

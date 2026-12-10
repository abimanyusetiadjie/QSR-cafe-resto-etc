package order

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

type openTableSessionRequest struct {
	GuestCount     int32  `json:"guest_count" validate:"gte=1,lte=50"`
	DownPaymentIDR int64  `json:"down_payment_idr" validate:"gte=0"`
	GuestNotes     string `json:"guest_notes" validate:"max=250"`
}

type moveTableSessionRequest struct {
	TargetTableID uuid.UUID `json:"target_table_id" validate:"required"`
}

type mergeTableSessionsRequest struct {
	TargetSessionID  uuid.UUID   `json:"target_session_id" validate:"required"`
	SourceSessionIDs []uuid.UUID `json:"source_session_ids" validate:"required,min=1"`
}

// ListPOSTables handles GET /api/v1/outlets/:outlet_id/pos/tables.
func (h *Handler) ListPOSTables(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	tables, err := h.svc.ListPOSTables(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, tables)
}

// ListActivePOSOrders handles GET /api/v1/outlets/:outlet_id/pos/orders.
func (h *Handler) ListActivePOSOrders(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	orders, err := h.svc.ListActivePOSOrders(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, orders)
}

// OpenTableSession handles POST /api/v1/outlets/:outlet_id/pos/tables/:table_id/open-session.
func (h *Handler) OpenTableSession(w http.ResponseWriter, r *http.Request) {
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
	tableID, err := uuid.Parse(chi.URLParam(r, "table_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format table_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[openTableSessionRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	sess, err := h.svc.OpenTableSessionWithOptions(r.Context(), outletID, tableID, claims.UserID, req.GuestCount, req.DownPaymentIDR, req.GuestNotes)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, sess)
}

// MoveTableSession handles POST /api/v1/outlets/:outlet_id/pos/table-sessions/:session_id/move.
func (h *Handler) MoveTableSession(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	sessionID, err := uuid.Parse(chi.URLParam(r, "session_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format session_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[moveTableSessionRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	moved, err := h.svc.MoveTableSession(r.Context(), outletID, sessionID, req.TargetTableID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, moved)
}

// MergeTableSessions handles POST /api/v1/outlets/:outlet_id/pos/table-sessions/merge.
func (h *Handler) MergeTableSessions(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[mergeTableSessionsRequest](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	detail, err := h.svc.MergeTableSessions(r.Context(), outletID, req.TargetSessionID, req.SourceSessionIDs)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, detail)
}

// CreatePOSOrder handles POST /api/v1/outlets/:outlet_id/pos/orders.
func (h *Handler) CreatePOSOrder(w http.ResponseWriter, r *http.Request) {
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
	req, err := validator.DecodeAndValidate[CreatePOSOrderInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	outcome, err := h.svc.CreatePOSOrder(r.Context(), outletID, claims.UserID, r.Header.Get("Idempotency-Key"), req)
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

// PayPOSOrder handles POST /api/v1/outlets/:outlet_id/pos/orders/:order_id/pay.
func (h *Handler) PayPOSOrder(w http.ResponseWriter, r *http.Request) {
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
	orderID, err := uuid.Parse(chi.URLParam(r, "order_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format order_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[PayPOSOrderInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	outcome, err := h.svc.PayPOSOrder(r.Context(), outletID, orderID, claims.UserID, r.Header.Get("Idempotency-Key"), req)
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

// SplitPOSOrder handles POST /api/v1/outlets/:outlet_id/pos/orders/:order_id/split.
func (h *Handler) SplitPOSOrder(w http.ResponseWriter, r *http.Request) {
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
	orderID, err := uuid.Parse(chi.URLParam(r, "order_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format order_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[SplitPOSOrderInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	res, err := h.svc.SplitPOSOrder(r.Context(), outletID, orderID, claims.UserID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, res)
}

// VoidPOSOrder handles POST /api/v1/outlets/:outlet_id/pos/orders/:order_id/void.
func (h *Handler) VoidPOSOrder(w http.ResponseWriter, r *http.Request) {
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
	orderID, err := uuid.Parse(chi.URLParam(r, "order_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format order_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[VoidPOSOrderInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	detail, err := h.svc.VoidPOSOrderOrItem(r.Context(), outletID, orderID, claims.UserID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, detail)
}

// SyncOfflineOrders handles POST /api/v1/outlets/:outlet_id/pos/orders/sync-offline.
func (h *Handler) SyncOfflineOrders(w http.ResponseWriter, r *http.Request) {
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
	req, err := validator.DecodeAndValidate[SyncOfflineOrdersInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	results, err := h.svc.SyncOfflineCashOrders(r.Context(), outletID, claims.UserID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, results)
}

// ReprintPOSOrder handles POST /api/v1/outlets/:outlet_id/pos/orders/:order_id/reprint.
func (h *Handler) ReprintPOSOrder(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	orderID, err := uuid.Parse(chi.URLParam(r, "order_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format order_id tidak valid.", nil, err))
		return
	}
	if err := h.svc.ReprintPOSOrder(r.Context(), outletID, orderID); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusAccepted, map[string]bool{"queued": true})
}

// ListVoidAudits handles GET /api/v1/outlets/:outlet_id/admin/reports/voids.
func (h *Handler) ListVoidAudits(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	rows, err := h.svc.ListVoidAudits(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, rows)
}

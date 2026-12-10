package order

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/money"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
	"qsr-o2o/api/internal/ws"
)

// ToggleOrderItemServedInput marks or unmarks an individual order item as delivered to the table/saung.
type ToggleOrderItemServedInput struct {
	Served bool `json:"served"`
}

// UpdateOrderItemWeightInput confirms or adjusts the actual scale weight (in grams) for a PER_100G item.
type UpdateOrderItemWeightInput struct {
	WeightGrams int32 `json:"weight_grams" validate:"required,gte=50,lte=20000"`
}

// CreateWaiterOrderInput is the restricted Captain Order payload for /waiter (strictly OPEN_BILL, never cash collection).
type CreateWaiterOrderInput struct {
	TableID        *uuid.UUID          `json:"table_id"`
	TableSessionID *uuid.UUID          `json:"table_session_id"`
	CustomerName   string              `json:"customer_name" validate:"max=100"`
	CustomerPhone  string              `json:"customer_phone" validate:"max=25"`
	Items          []CheckoutItemInput `json:"items" validate:"required,min=1,max=80,dive"`
}

// ExpediterOrderView powers the Saung Checker / Expediter delivery verification board.
type ExpediterOrderView struct {
	Order                  OrderDetailView `json:"order"`
	TableArea              string          `json:"table_area"`
	TotalActiveItems       int             `json:"total_active_items"`
	ServedItemsCount       int             `json:"served_items_count"`
	UnconfirmedWeightCount int             `json:"unconfirmed_weight_count"`
	AllServed              bool            `json:"all_served"`
}

// resolveItemWeight resolves exact integer grams and weight_confirmed flag for a checkout line item.
// Guests (allowConfirm=false) always start with weight_confirmed=false for PER_100G items so pond/kitchen
// scale staff can verify the actual fish weight before final settlement.
func resolveItemWeight(prod db.Product, item CheckoutItemInput, allowConfirm bool) (int32, bool, error) {
	if prod.PricingUnit != "PER_100G" {
		return 0, true, nil
	}
	grams := item.WeightGrams
	if grams <= 0 {
		grams = prod.DefaultWeightGrams
	}
	if grams <= 0 {
		grams = 500
	}
	if prod.MinWeightGrams > 0 && grams < prod.MinWeightGrams && !allowConfirm {
		return 0, false, response.NewAppError(
			http.StatusBadRequest,
			"VALIDATION_ERROR",
			fmt.Sprintf("Berat minimum untuk %s adalah %dg.", prod.Name, prod.MinWeightGrams),
			map[string]any{"min_weight_grams": prod.MinWeightGrams, "product_id": prod.ID.String()},
			nil,
		)
	}
	if grams < 50 || grams > 20000 {
		return 0, false, response.NewAppError(
			http.StatusBadRequest,
			"VALIDATION_ERROR",
			fmt.Sprintf("Berat untuk %s harus antara 50g hingga 20.000g.", prod.Name),
			nil,
			nil,
		)
	}
	confirmed := allowConfirm
	if allowConfirm && item.WeightConfirmed != nil {
		confirmed = *item.WeightConfirmed
	}
	return grams, confirmed, nil
}

// ToggleOrderItemServed marks or unmarks a single active item as delivered to the Saung,
// auto-advances READY kitchen tickets when all their items are served, and broadcasts live updates.
func (s *Service) ToggleOrderItemServed(
	ctx context.Context,
	outletID, orderID, itemID, actorUserID uuid.UUID,
	served bool,
) (*OrderDetailView, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.ToggleOrderItemServed: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.ToggleOrderItemServed: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	orderRow, err := qtx.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.ToggleOrderItemServed: lookup order: %w", err)
	}
	if orderRow.Status == "CANCELLED" || orderRow.Status == "EXPIRED" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Order sudah dibatalkan atau kedaluwarsa.", nil, nil)
	}

	var servedBy *uuid.UUID
	if served {
		uid := actorUserID
		servedBy = &uid
	}
	updatedItem, err := qtx.MarkOrderItemServed(ctx, db.MarkOrderItemServedParams{
		OutletID:       outletID,
		OrderID:        orderID,
		ID:             itemID,
		IsServed:       served,
		ServedByUserID: servedBy,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Item pesanan aktif tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.ToggleOrderItemServed: mark item served: %w", err)
	}

	if served {
		if err := syncReadyKitchenTicketsWhenItemsServedTx(ctx, qtx, outletID, orderRow); err != nil {
			return nil, fmt.Errorf("order.ToggleOrderItemServed: sync tickets: %w", err)
		}
	}

	outletRow, err := qtx.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.ToggleOrderItemServed: lookup outlet: %w", err)
	}

	detail, err := s.loadOrderDetail(ctx, qtx, outletID, orderRow)
	if err != nil {
		return nil, fmt.Errorf("order.ToggleOrderItemServed: load detail: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.ToggleOrderItemServed: commit tx: %w", err)
	}

	if s.hub != nil {
		evt := ws.Event{
			Type:      ws.EventOrderItemServed,
			OutletID:  outletID,
			Timestamp: time.Now().UTC(),
			Payload: map[string]any{
				"order_id":      orderRow.ID,
				"order_number":  orderRow.OrderNumber,
				"order_item_id": updatedItem.ID,
				"served":        served,
				"served_at":     updatedItem.ServedAt,
				"table_label":   detail.TableLabel,
			},
		}
		s.hub.BroadcastOutlet(outletID, nil, evt)
		s.hub.BroadcastOrder(outletRow.Slug, orderRow.OrderNumber, evt)
	}

	return detail, nil
}

// MarkOrderAllItemsServed checks off all unserved active items of an order in 1 tap.
func (s *Service) MarkOrderAllItemsServed(
	ctx context.Context,
	outletID, orderID, actorUserID uuid.UUID,
) (*OrderDetailView, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.MarkOrderAllItemsServed: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.MarkOrderAllItemsServed: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	orderRow, err := qtx.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.MarkOrderAllItemsServed: lookup order: %w", err)
	}
	if orderRow.Status == "CANCELLED" || orderRow.Status == "EXPIRED" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Order sudah dibatalkan atau kedaluwarsa.", nil, nil)
	}

	uid := actorUserID
	if _, err := qtx.MarkAllOrderItemsServed(ctx, db.MarkAllOrderItemsServedParams{
		OutletID:       outletID,
		OrderID:        orderID,
		ServedByUserID: &uid,
	}); err != nil {
		return nil, fmt.Errorf("order.MarkOrderAllItemsServed: mark all served: %w", err)
	}

	if err := syncReadyKitchenTicketsWhenItemsServedTx(ctx, qtx, outletID, orderRow); err != nil {
		return nil, fmt.Errorf("order.MarkOrderAllItemsServed: sync tickets: %w", err)
	}

	outletRow, err := qtx.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.MarkOrderAllItemsServed: lookup outlet: %w", err)
	}

	detail, err := s.loadOrderDetail(ctx, qtx, outletID, orderRow)
	if err != nil {
		return nil, fmt.Errorf("order.MarkOrderAllItemsServed: load detail: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.MarkOrderAllItemsServed: commit tx: %w", err)
	}

	if s.hub != nil {
		evt := ws.Event{
			Type:      ws.EventOrderItemServed,
			OutletID:  outletID,
			Timestamp: time.Now().UTC(),
			Payload: map[string]any{
				"order_id":     orderRow.ID,
				"order_number": orderRow.OrderNumber,
				"all_served":   true,
				"table_label":  detail.TableLabel,
			},
		}
		s.hub.BroadcastOutlet(outletID, nil, evt)
		s.hub.BroadcastOrder(outletRow.Slug, orderRow.OrderNumber, evt)
	}

	return detail, nil
}

// syncReadyKitchenTicketsWhenItemsServedTx auto-transitions READY tickets to SERVED when
// every active item on that ticket has been checked off by the Checker/Runner.
func syncReadyKitchenTicketsWhenItemsServedTx(
	ctx context.Context,
	qtx *db.Queries,
	outletID uuid.UUID,
	orderRow db.Order,
) error {
	tickets, err := qtx.ListKitchenTicketsByOrder(ctx, db.ListKitchenTicketsByOrderParams{
		OutletID: outletID,
		OrderID:  orderRow.ID,
	})
	if err != nil || len(tickets) == 0 {
		return err
	}

	readyTicketIDs := make([]uuid.UUID, 0, len(tickets))
	for _, tk := range tickets {
		if tk.Status == "READY" {
			readyTicketIDs = append(readyTicketIDs, tk.ID)
		}
	}
	if len(readyTicketIDs) == 0 {
		return nil
	}

	ticketItems, err := qtx.ListKitchenTicketItemsByTicketIDs(ctx, db.ListKitchenTicketItemsByTicketIDsParams{
		OutletID:  outletID,
		TicketIds: readyTicketIDs,
	})
	if err != nil {
		return err
	}

	allItemsServedByTicket := make(map[uuid.UUID]bool, len(readyTicketIDs))
	hasActiveItemByTicket := make(map[uuid.UUID]bool, len(readyTicketIDs))
	for _, tid := range readyTicketIDs {
		allItemsServedByTicket[tid] = true
	}
	for _, ti := range ticketItems {
		if ti.Status != "ACTIVE" {
			continue
		}
		hasActiveItemByTicket[ti.KitchenTicketID] = true
		if ti.ServedAt == nil {
			allItemsServedByTicket[ti.KitchenTicketID] = false
		}
	}

	for _, tid := range readyTicketIDs {
		if hasActiveItemByTicket[tid] && allItemsServedByTicket[tid] {
			nextSeq, seqErr := qtx.NextOutletEventSequence(ctx, outletID)
			if seqErr != nil {
				return seqErr
			}
			if _, updErr := qtx.UpdateKitchenTicketStatus(ctx, db.UpdateKitchenTicketStatusParams{
				OutletID:   outletID,
				ID:         tid,
				Status:     "SERVED",
				SequenceID: nextSeq,
			}); updErr != nil {
				return updErr
			}
		}
	}
	return nil
}

// UpdateOrderItemWeight updates the actual scale weight (grams) of a PER_100G order item
// using exact int64 arithmetic and atomically recalculates the order subtotal, service charge, PBJT/PB1, and grand total.
func (s *Service) UpdateOrderItemWeight(
	ctx context.Context,
	outletID, orderID, itemID uuid.UUID,
	weightGrams int32,
) (*OrderDetailView, error) {
	if weightGrams < 50 || weightGrams > 20000 {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Berat aktual harus antara 50g hingga 20.000g.", nil, nil)
	}

	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: load settings: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.UpdateOrderItemWeight: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	orderRow, err := qtx.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: lookup order: %w", err)
	}
	if orderRow.PaymentStatus == "PAID" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "ORDER_ALREADY_PAID", "Order sudah lunas sehingga berat timbangan tidak dapat diubah.", nil, nil)
	}
	if orderRow.Status == "CANCELLED" || orderRow.Status == "EXPIRED" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Order sudah dibatalkan atau kedaluwarsa.", nil, nil)
	}

	itemRow, err := qtx.GetOrderItemByIDAndOrder(ctx, db.GetOrderItemByIDAndOrderParams{
		OutletID: outletID,
		OrderID:  orderID,
		ID:       itemID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Item pesanan tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: lookup item: %w", err)
	}
	if itemRow.Status != "ACTIVE" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Item sudah di-void.", nil, nil)
	}
	if itemRow.PricingUnitSnapshot != "PER_100G" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Item ini bukan menu timbangan (PER_100G).", nil, nil)
	}

	newLineTotal := money.CalculateItemLineTotalIDR("PER_100G", itemRow.UnitPriceIdr, itemRow.ModifierTotalIdr, itemRow.Quantity, weightGrams)
	updatedItem, err := qtx.UpdateOrderItemWeight(ctx, db.UpdateOrderItemWeightParams{
		OutletID:     outletID,
		OrderID:      orderID,
		ID:           itemID,
		WeightGrams:  weightGrams,
		LineTotalIdr: newLineTotal,
	})
	if err != nil {
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: update item weight: %w", err)
	}

	orderRow, err = recalculateOrderTotalsTx(ctx, qtx, orderRow, settingsCfg)
	if err != nil {
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: recalculate totals: %w", err)
	}

	outletRow, err := qtx.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: lookup outlet: %w", err)
	}

	detail, err := s.loadOrderDetail(ctx, qtx, outletID, orderRow)
	if err != nil {
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: load detail: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.UpdateOrderItemWeight: commit tx: %w", err)
	}

	if s.hub != nil {
		evt := ws.Event{
			Type:      ws.EventOrderItemWeightUpdated,
			OutletID:  outletID,
			Timestamp: time.Now().UTC(),
			Payload: map[string]any{
				"order_id":        orderRow.ID,
				"order_number":    orderRow.OrderNumber,
				"order_item_id":   updatedItem.ID,
				"product_name":    updatedItem.ProductNameSnapshot,
				"weight_grams":    updatedItem.WeightGrams,
				"line_total_idr":  updatedItem.LineTotalIdr,
				"grand_total_idr": orderRow.GrandTotalIdr,
				"table_label":     detail.TableLabel,
			},
		}
		s.hub.BroadcastOutlet(outletID, nil, evt)
		s.hub.BroadcastOrder(outletRow.Slug, orderRow.OrderNumber, evt)
	}

	return detail, nil
}

// ListExpediterBoard returns active orders with per-item served progress and unconfirmed weight counts
// sorted oldest-first (FIFO) for the Saung Checker / Expediter workflow.
func (s *Service) ListExpediterBoard(ctx context.Context, outletID uuid.UUID) ([]ExpediterOrderView, error) {
	orders, err := s.queries.ListActivePOSOrdersByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.ListExpediterBoard: list orders: %w", err)
	}
	tables, err := s.queries.ListDiningTablesByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.ListExpediterBoard: list tables: %w", err)
	}
	areaByTableID := make(map[uuid.UUID]string, len(tables))
	for _, t := range tables {
		areaByTableID[t.ID] = t.Area
	}

	views := make([]ExpediterOrderView, 0, len(orders))
	for _, ord := range orders {
		detail, dErr := s.loadOrderDetail(ctx, s.queries, outletID, ord)
		if dErr != nil {
			return nil, fmt.Errorf("order.ListExpediterBoard: load detail %s: %w", ord.ID, dErr)
		}
		totalActive := 0
		servedCount := 0
		unconfirmedWeights := 0
		for _, it := range detail.Items {
			if it.Status != "ACTIVE" {
				continue
			}
			totalActive++
			if it.ServedAt != nil {
				servedCount++
			}
			if it.PricingUnit == "PER_100G" && !it.WeightConfirmed {
				unconfirmedWeights++
			}
		}
		if totalActive == 0 {
			continue
		}
		area := ""
		if ord.TableID != nil {
			area = areaByTableID[*ord.TableID]
		}
		views = append(views, ExpediterOrderView{
			Order:                  *detail,
			TableArea:              area,
			TotalActiveItems:       totalActive,
			ServedItemsCount:       servedCount,
			UnconfirmedWeightCount: unconfirmedWeights,
			AllServed:              servedCount >= totalActive,
		})
	}

	// Sort unserved orders first, oldest first (FIFO) so long-waiting tables surface at the top.
	sort.Slice(views, func(i, j int) bool {
		if views[i].AllServed != views[j].AllServed {
			return !views[i].AllServed
		}
		return views[i].Order.CreatedAt.Before(views[j].Order.CreatedAt)
	})

	return views, nil
}

// ============================================================================
// HTTP Handlers — Fase S2 (Waiter Captain Order, Checker/Expediter, Weight)
// ============================================================================

// CreateWaiterOrder handles POST /api/v1/outlets/:outlet_id/waiter/orders.
// Enforces OPEN_BILL dine-in Captain Order rules (waiters cannot collect cash or apply manual discounts).
func (h *Handler) CreateWaiterOrder(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi pramusaji tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[CreateWaiterOrderInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	if req.TableID == nil && req.TableSessionID == nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Pilih saung / meja aktif terlebih dahulu untuk Captain Order.", nil, nil))
		return
	}

	// Verify an active open table session exists when table_id is supplied without table_session_id.
	if req.TableSessionID == nil && req.TableID != nil {
		sess, sErr := h.svc.queries.GetOpenTableSessionByTableID(r.Context(), db.GetOpenTableSessionByTableIDParams{
			OutletID: outletID,
			TableID:  *req.TableID,
		})
		if sErr != nil {
			if errors.Is(sErr, pgx.ErrNoRows) {
				response.Error(w, r, h.log, response.NewAppError(http.StatusUnprocessableEntity, "TABLE_SESSION_REQUIRED", "Buka sesi saung terlebih dahulu sebelum mengirim Captain Order.", nil, sErr))
				return
			}
			response.Error(w, r, h.log, fmt.Errorf("waiter.CreateWaiterOrder: lookup session: %w", sErr))
			return
		}
		sid := sess.ID
		req.TableSessionID = &sid
	}

	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		idemKey = "waiter-" + uuid.New().String()
	}

	outcome, err := h.svc.CreatePOSOrder(r.Context(), outletID, claims.UserID, idemKey, CreatePOSOrderInput{
		OrderChannel:   "POS_DINE_IN",
		Action:         "OPEN_BILL",
		TableID:        req.TableID,
		TableSessionID: req.TableSessionID,
		CustomerName:   req.CustomerName,
		CustomerPhone:  req.CustomerPhone,
		DiscountIDR:    0,
		Items:          req.Items,
	})
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	if outcome.Replayed {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Idempotency-Replayed", "true")
		w.WriteHeader(outcome.StatusCode)
		if _, wErr := w.Write(outcome.ReplayedBody); wErr != nil && h.log != nil {
			h.log.Warn("order.CreateWaiterOrder: replay write failed", "err", wErr)
		}
		return
	}
	response.JSON(w, r, outcome.StatusCode, outcome.Order)
}

// ListExpediterBoard handles GET /api/v1/outlets/:outlet_id/{waiter|pos}/expediter.
func (h *Handler) ListExpediterBoard(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	board, err := h.svc.ListExpediterBoard(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, board)
}

// ToggleOrderItemServed handles PATCH /api/v1/outlets/:outlet_id/{waiter|pos}/orders/:order_id/items/:item_id/served.
func (h *Handler) ToggleOrderItemServed(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi staf tidak ditemukan.", nil, nil))
		return
	}
	orderID, err := uuid.Parse(chi.URLParam(r, "order_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format order_id tidak valid.", nil, err))
		return
	}
	itemID, err := uuid.Parse(chi.URLParam(r, "item_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format item_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[ToggleOrderItemServedInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	detail, err := h.svc.ToggleOrderItemServed(r.Context(), outletID, orderID, itemID, claims.UserID, req.Served)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, detail)
}

// MarkOrderAllItemsServed handles POST /api/v1/outlets/:outlet_id/{waiter|pos}/orders/:order_id/serve-all.
func (h *Handler) MarkOrderAllItemsServed(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi staf tidak ditemukan.", nil, nil))
		return
	}
	orderID, err := uuid.Parse(chi.URLParam(r, "order_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format order_id tidak valid.", nil, err))
		return
	}
	detail, err := h.svc.MarkOrderAllItemsServed(r.Context(), outletID, orderID, claims.UserID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, detail)
}

// UpdateOrderItemWeight handles PATCH /api/v1/outlets/:outlet_id/{waiter|pos|kds}/orders/:order_id/items/:item_id/weight.
func (h *Handler) UpdateOrderItemWeight(w http.ResponseWriter, r *http.Request) {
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
	itemID, err := uuid.Parse(chi.URLParam(r, "item_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format item_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[UpdateOrderItemWeightInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	detail, err := h.svc.UpdateOrderItemWeight(r.Context(), outletID, orderID, itemID, req.WeightGrams)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, detail)
}

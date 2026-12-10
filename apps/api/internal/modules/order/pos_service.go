package order

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/crm"
	"qsr-o2o/api/internal/modules/foodcourt"
	"qsr-o2o/api/internal/modules/kitchen"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/pkg/money"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
	"qsr-o2o/api/internal/ws"
)

// POSTableView combines a dining table with its live session, housekeeping status, service calls, and open bill summary.
type POSTableView struct {
	Table          db.DiningTable    `json:"table"`
	Status         string            `json:"status"` // AVAILABLE | OCCUPIED | NEEDS_CLEANING
	ActiveSession  *db.TableSession  `json:"active_session,omitempty"`
	ActiveOrders   []OrderDetailView `json:"active_orders"`
	TotalDueIDR    int64             `json:"total_due_idr"`
	UnappliedDPIDR int64             `json:"unapplied_dp_idr"`
	OpenCallsCount int               `json:"open_calls_count"`
}

// CreatePOSOrderInput is submitted by cashiers from the POS terminal.
type CreatePOSOrderInput struct {
	OrderChannel    string              `json:"order_channel" validate:"required,oneof=POS_DINE_IN POS_TAKEAWAY POS_PICKUP"`
	Action          string              `json:"action" validate:"required,oneof=OPEN_BILL PAY_NOW"`
	TableID         *uuid.UUID          `json:"table_id"`
	TableSessionID  *uuid.UUID          `json:"table_session_id"`
	CustomerName    string              `json:"customer_name" validate:"max=100"`
	CustomerPhone   string              `json:"customer_phone" validate:"max=25"`
	PaymentMethod   string              `json:"payment_method" validate:"omitempty,oneof=CASH QRIS_DYNAMIC EDC TRANSFER"`
	CashReceivedIDR int64               `json:"cash_received_idr" validate:"gte=0"`
	ManualRefNumber string              `json:"manual_ref_number" validate:"max=100"`
	DiscountIDR     int64               `json:"discount_idr" validate:"gte=0"`
	ManagerPin      string              `json:"manager_pin" validate:"max=12"`
	Items           []CheckoutItemInput `json:"items" validate:"required,min=1,max=80,dive"`
}

// PayPOSOrderInput pays an existing OPEN_BILL or AWAITING_PAYMENT order (full or partial payment),
// optionally applying a final settlement discount/voucher and/or crediting Reservation DP.
type PayPOSOrderInput struct {
	Method          string `json:"method" validate:"required,oneof=CASH QRIS_DYNAMIC EDC TRANSFER DEPOSIT_DP"`
	AmountIDR       int64  `json:"amount_idr" validate:"gte=0"`
	CashReceivedIDR int64  `json:"cash_received_idr" validate:"gte=0"`
	ManualRefNumber string `json:"manual_ref_number" validate:"max=100"`
	DiscountIDR     int64  `json:"discount_idr" validate:"gte=0"`
	VoucherCode     string `json:"voucher_code" validate:"max=40"`
	ManagerPin      string `json:"manager_pin" validate:"max=12"`
	ApplySessionDP  bool   `json:"apply_session_dp"`
}

// SplitPOSOrderInput splits an existing order either by selected item_ids or by fixed IDR amount.
type SplitPOSOrderInput struct {
	Mode      string      `json:"mode" validate:"required,oneof=BY_ITEMS BY_AMOUNT"`
	ItemIDs   []uuid.UUID `json:"item_ids"`
	AmountIDR int64       `json:"amount_idr" validate:"gte=0"`
}

// SplitPOSOrderResult returns both the updated parent order and the newly created child order.
type SplitPOSOrderResult struct {
	ParentOrder *OrderDetailView `json:"parent_order"`
	ChildOrder  *OrderDetailView `json:"child_order"`
}

// VoidPOSOrderInput requires manager PIN authorization before voiding an item or entire order.
type VoidPOSOrderInput struct {
	ActionType  string     `json:"action_type" validate:"required,oneof=VOID_ITEM VOID_ORDER"`
	OrderItemID *uuid.UUID `json:"order_item_id"`
	ManagerPIN  string     `json:"manager_pin" validate:"required,min=4,max=12"`
	Reason      string     `json:"reason" validate:"required,min=3,max=250"`
}

// OfflineCashOrderItem represents a single offline cash order synced from POS IndexedDB.
type OfflineCashOrderItem struct {
	OfflineClientID string              `json:"offline_client_id" validate:"required,min=6,max=120"`
	OrderChannel    string              `json:"order_channel" validate:"required,oneof=POS_DINE_IN POS_TAKEAWAY POS_PICKUP"`
	CustomerName    string              `json:"customer_name" validate:"max=100"`
	CustomerPhone   string              `json:"customer_phone" validate:"max=25"`
	CashReceivedIDR int64               `json:"cash_received_idr" validate:"gte=0"`
	CreatedAtClient time.Time           `json:"created_at_client"`
	Items           []CheckoutItemInput `json:"items" validate:"required,min=1,max=80,dive"`
}

// SyncOfflineOrdersInput batches offline cash transactions from Dexie IndexedDB.
type SyncOfflineOrdersInput struct {
	Orders []OfflineCashOrderItem `json:"orders" validate:"required,min=1,max=50,dive"`
}

// SyncOfflineOrderEntry reports per-order sync outcome.
type SyncOfflineOrderEntry struct {
	OfflineClientID string           `json:"offline_client_id"`
	AlreadySynced   bool             `json:"already_synced"`
	Order           *OrderDetailView `json:"order,omitempty"`
	Error           string           `json:"error,omitempty"`
}

// ListPOSTables returns all outlet dining tables paired with active sessions and open bills.
func (s *Service) ListPOSTables(ctx context.Context, outletID uuid.UUID) ([]POSTableView, error) {
	tables, err := s.queries.ListDiningTablesByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.ListPOSTables: list tables: %w", err)
	}
	sessions, err := s.queries.ListOpenTableSessionsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.ListPOSTables: list open sessions: %w", err)
	}

	sessionByTable := make(map[uuid.UUID]db.TableSession, len(sessions))
	for _, sess := range sessions {
		sessionByTable[sess.TableID] = sess
	}

	openCalls, callsErr := s.queries.ListOpenTableServiceCallsByOutlet(ctx, outletID)
	callsCountByTable := make(map[uuid.UUID]int)
	if callsErr == nil {
		for _, c := range openCalls {
			callsCountByTable[c.TableID]++
		}
	}

	views := make([]POSTableView, 0, len(tables))
	for _, tbl := range tables {
		tableStatus := "AVAILABLE"
		if tbl.CleaningStatus == "NEEDS_CLEANING" {
			tableStatus = "NEEDS_CLEANING"
		}
		view := POSTableView{
			Table:          tbl,
			Status:         tableStatus,
			ActiveOrders:   []OrderDetailView{},
			OpenCallsCount: callsCountByTable[tbl.ID],
		}
		if sess, ok := sessionByTable[tbl.ID]; ok {
			sessCopy := sess
			view.Status = "OCCUPIED"
			view.ActiveSession = &sessCopy
			if sess.DownPaymentIdr > sess.DpAppliedIdr {
				view.UnappliedDPIDR = sess.DownPaymentIdr - sess.DpAppliedIdr
			}

			sessID := sess.ID
			orders, oErr := s.queries.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
				OutletID:       outletID,
				TableSessionID: &sessID,
			})
			if oErr != nil {
				return nil, fmt.Errorf("order.ListPOSTables: list session orders: %w", oErr)
			}
			for _, ord := range orders {
				detail, dErr := s.loadOrderDetail(ctx, s.queries, outletID, ord)
				if dErr != nil {
					return nil, fmt.Errorf("order.ListPOSTables: load order detail: %w", dErr)
				}
				view.ActiveOrders = append(view.ActiveOrders, *detail)
				due := ord.GrandTotalIdr - ord.PaidTotalIdr
				if due > 0 {
					view.TotalDueIDR += due
				}
			}
			if view.UnappliedDPIDR > 0 {
				if view.TotalDueIDR > view.UnappliedDPIDR {
					view.TotalDueIDR -= view.UnappliedDPIDR
				} else {
					view.TotalDueIDR = 0
				}
			}
		}
		views = append(views, view)
	}
	return views, nil
}

// ListActivePOSOrders returns all open/uncompleted orders for the POS active bills drawer.
func (s *Service) ListActivePOSOrders(ctx context.Context, outletID uuid.UUID) ([]OrderDetailView, error) {
	orders, err := s.queries.ListActivePOSOrdersByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.ListActivePOSOrders: list: %w", err)
	}
	out := make([]OrderDetailView, 0, len(orders))
	for _, ord := range orders {
		detail, err := s.loadOrderDetail(ctx, s.queries, outletID, ord)
		if err != nil {
			return nil, fmt.Errorf("order.ListActivePOSOrders: detail %s: %w", ord.ID, err)
		}
		out = append(out, *detail)
	}
	return out, nil
}

// OpenTableSession opens an active dining session with dynamic QR token and 4-digit PIN.
func (s *Service) OpenTableSession(
	ctx context.Context,
	outletID, tableID, openedByUserID uuid.UUID,
	guestCount int32,
) (db.TableSession, error) {
	return s.OpenTableSessionWithOptions(ctx, outletID, tableID, openedByUserID, guestCount, 0, "")
}

// OpenTableSessionWithOptions opens an active Saung/table session with optional Reservation DP and notes.
func (s *Service) OpenTableSessionWithOptions(
	ctx context.Context,
	outletID, tableID, openedByUserID uuid.UUID,
	guestCount int32,
	downPaymentIDR int64,
	guestNotes string,
) (db.TableSession, error) {
	if guestCount <= 0 {
		guestCount = 1
	}
	if downPaymentIDR < 0 {
		downPaymentIDR = 0
	}

	if _, err := s.queries.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
		OutletID: outletID,
		ID:       tableID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.TableSession{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Meja tidak ditemukan.", nil, err)
		}
		return db.TableSession{}, fmt.Errorf("order.OpenTableSession: lookup table: %w", err)
	}

	if _, err := s.queries.GetOpenTableSessionByTableID(ctx, db.GetOpenTableSessionByTableIDParams{
		OutletID: outletID,
		TableID:  tableID,
	}); err == nil {
		return db.TableSession{}, response.NewAppError(http.StatusConflict, "TABLE_ALREADY_OCCUPIED", "Meja ini masih memiliki sesi Open Bill yang aktif.", nil, nil)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return db.TableSession{}, fmt.Errorf("order.OpenTableSession: check open session: %w", err)
	}

	tokenBytes := make([]byte, 12)
	if _, err := rand.Read(tokenBytes); err != nil {
		return db.TableSession{}, fmt.Errorf("order.OpenTableSession: rand token: %w", err)
	}
	pinNum, err := rand.Int(rand.Reader, big.NewInt(9000))
	if err != nil {
		return db.TableSession{}, fmt.Errorf("order.OpenTableSession: rand pin: %w", err)
	}
	pinCode := fmt.Sprintf("%04d", 1000+pinNum.Int64())

	var expiresAt *time.Time
	if cfg, cfgErr := s.outletSvc.GetSettings(ctx, outletID); cfgErr == nil && cfg.AYCERules.Enabled && cfg.AYCERules.SessionDurationMinutes > 0 {
		t := time.Now().UTC().Add(time.Duration(cfg.AYCERules.SessionDurationMinutes) * time.Minute)
		expiresAt = &t
	}

	uid := openedByUserID
	created, err := s.queries.CreateTableSession(ctx, db.CreateTableSessionParams{
		OutletID:       outletID,
		TableID:        tableID,
		SessionToken:   "sess_" + hex.EncodeToString(tokenBytes),
		PinCode:        pinCode,
		GuestCount:     guestCount,
		OpenedByUserID: &uid,
		ExpiresAt:      expiresAt,
	})
	if err != nil {
		return db.TableSession{}, fmt.Errorf("order.OpenTableSession: insert: %w", err)
	}

	// Automatically reset cleaning_status when seating a new party.
	if _, clErr := s.queries.SetDiningTableCleaningStatus(ctx, db.SetDiningTableCleaningStatusParams{
		OutletID:       outletID,
		ID:             tableID,
		CleaningStatus: "CLEAN",
	}); clErr != nil {
		return db.TableSession{}, fmt.Errorf("order.OpenTableSession: reset cleaning status: %w", clErr)
	}

	cleanNotes := strings.TrimSpace(guestNotes)
	if downPaymentIDR > 0 || cleanNotes != "" {
		updated, dErr := s.queries.UpdateTableSessionDeposit(ctx, db.UpdateTableSessionDepositParams{
			OutletID:       outletID,
			ID:             created.ID,
			DownPaymentIdr: downPaymentIDR,
			GuestNotes:     cleanNotes,
		})
		if dErr != nil {
			return db.TableSession{}, fmt.Errorf("order.OpenTableSession: set deposit: %w", dErr)
		}
		created = updated
	}
	return created, nil
}

// MoveTableSession moves an open session and all of its active orders to an available target table.
func (s *Service) MoveTableSession(
	ctx context.Context,
	outletID, sessionID, targetTableID uuid.UUID,
) (db.TableSession, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.TableSession{}, fmt.Errorf("order.MoveTableSession: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.MoveTableSession: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	if _, err := qtx.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
		OutletID: outletID,
		ID:       targetTableID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.TableSession{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Meja tujuan tidak ditemukan.", nil, err)
		}
		return db.TableSession{}, fmt.Errorf("order.MoveTableSession: lookup target table: %w", err)
	}

	if _, err := qtx.GetOpenTableSessionByTableID(ctx, db.GetOpenTableSessionByTableIDParams{
		OutletID: outletID,
		TableID:  targetTableID,
	}); err == nil {
		return db.TableSession{}, response.NewAppError(http.StatusConflict, "TABLE_ALREADY_OCCUPIED", "Meja tujuan sedang terisi.", nil, nil)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return db.TableSession{}, fmt.Errorf("order.MoveTableSession: check target occupied: %w", err)
	}

	moved, err := qtx.MoveTableSession(ctx, db.MoveTableSessionParams{
		OutletID: outletID,
		ID:       sessionID,
		TableID:  targetTableID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.TableSession{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Sesi meja aktif tidak ditemukan.", nil, err)
		}
		return db.TableSession{}, fmt.Errorf("order.MoveTableSession: update session: %w", err)
	}

	sid := sessionID
	tid := targetTableID
	if err := qtx.UpdateOrdersTableForSession(ctx, db.UpdateOrdersTableForSessionParams{
		OutletID:       outletID,
		TableSessionID: &sid,
		TableID:        &tid,
	}); err != nil {
		return db.TableSession{}, fmt.Errorf("order.MoveTableSession: update orders table: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return db.TableSession{}, fmt.Errorf("order.MoveTableSession: commit tx: %w", err)
	}
	return moved, nil
}

// MergeTableSessions consolidates active open-bill items from sourceSessionIDs into targetSessionID.
func (s *Service) MergeTableSessions(
	ctx context.Context,
	outletID, targetSessionID uuid.UUID,
	sourceSessionIDs []uuid.UUID,
) (*OrderDetailView, error) {
	if len(sourceSessionIDs) == 0 {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Pilih minimal 1 sesi meja sumber untuk digabung.", nil, nil)
	}

	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.MergeTableSessions: load settings: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.MergeTableSessions: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.MergeTableSessions: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	targetSession, err := qtx.GetTableSessionByIDAndOutlet(ctx, db.GetTableSessionByIDAndOutletParams{
		OutletID: outletID,
		ID:       targetSessionID,
	})
	if err != nil || targetSession.Status != "OPEN" {
		return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Sesi meja tujuan aktif tidak ditemukan.", nil, err)
	}

	targetSessPtr := targetSession.ID
	targetOrder, err := qtx.GetOpenOrderByTableSession(ctx, db.GetOpenOrderByTableSessionParams{
		OutletID:       outletID,
		TableSessionID: &targetSessPtr,
	})
	hasTargetOrder := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("order.MergeTableSessions: lookup target order: %w", err)
	}

	for _, srcID := range sourceSessionIDs {
		if srcID == targetSessionID {
			continue
		}
		srcSess, err := qtx.GetTableSessionByIDAndOutlet(ctx, db.GetTableSessionByIDAndOutletParams{
			OutletID: outletID,
			ID:       srcID,
		})
		if err != nil || srcSess.Status != "OPEN" {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Salah satu sesi meja sumber tidak aktif.", nil, err)
		}

		srcSessPtr := srcSess.ID
		srcOrders, err := qtx.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
			OutletID:       outletID,
			TableSessionID: &srcSessPtr,
		})
		if err != nil {
			return nil, fmt.Errorf("order.MergeTableSessions: list source orders: %w", err)
		}

		for _, srcOrd := range srcOrders {
			if !hasTargetOrder {
				// Promote first source order directly into target session and table.
				tid := targetSession.TableID
				if err := qtx.MoveOrderToTableSession(ctx, db.MoveOrderToTableSessionParams{
					OutletID:       outletID,
					ID:             srcOrd.ID,
					TableSessionID: &targetSessPtr,
					TableID:        &tid,
				}); err != nil {
					return nil, fmt.Errorf("order.MergeTableSessions: repoint promoted order: %w", err)
				}
				srcOrd.TableSessionID = &targetSessPtr
				srcOrd.TableID = &tid
				targetOrder = srcOrd
				hasTargetOrder = true
				continue
			}

			if err := qtx.ReassignOrderItemsToOrder(ctx, db.ReassignOrderItemsToOrderParams{
				OutletID:  outletID,
				OrderID:   srcOrd.ID,
				OrderID_2: targetOrder.ID,
			}); err != nil {
				return nil, fmt.Errorf("order.MergeTableSessions: reassign items: %w", err)
			}
			if _, err := qtx.CancelOrderByOutlet(ctx, db.CancelOrderByOutletParams{
				OutletID: outletID,
				ID:       srcOrd.ID,
			}); err != nil {
				return nil, fmt.Errorf("order.MergeTableSessions: close merged order: %w", err)
			}
		}

		if _, err := qtx.MarkTableSessionMerged(ctx, db.MarkTableSessionMergedParams{
			OutletID:            outletID,
			ID:                  srcID,
			MergedIntoSessionID: &targetSessPtr,
		}); err != nil {
			return nil, fmt.Errorf("order.MergeTableSessions: mark session merged: %w", err)
		}
	}

	var detail *OrderDetailView
	if hasTargetOrder {
		updatedOrder, err := recalculateOrderTotalsTx(ctx, qtx, targetOrder, settingsCfg)
		if err != nil {
			return nil, fmt.Errorf("order.MergeTableSessions: recalculate merged totals: %w", err)
		}
		detail, err = s.loadOrderDetail(ctx, qtx, outletID, updatedOrder)
		if err != nil {
			return nil, fmt.Errorf("order.MergeTableSessions: load detail: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.MergeTableSessions: commit tx: %w", err)
	}
	return detail, nil
}

// CreatePOSOrder creates a POS transaction (either OPEN_BILL hold/reorder or PAY_NOW settlement).
func (s *Service) CreatePOSOrder(
	ctx context.Context,
	outletID, cashierUserID uuid.UUID,
	idempotencyKey string,
	in CreatePOSOrderInput,
) (*CheckoutOutcome, error) {
	cleanKey := strings.TrimSpace(idempotencyKey)
	if cleanKey == "" {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Header Idempotency-Key wajib diisi.", nil, nil)
	}
	if in.Action == "PAY_NOW" && in.PaymentMethod == "" {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "payment_method wajib diisi untuk aksi PAY_NOW.", nil, nil)
	}

	reqHash, err := hashRequest(in)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: hash request: %w", err)
	}

	outletRow, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: lookup outlet: %w", err)
	}
	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: load settings: %w", err)
	}

	normalizedPhone := ""
	if strings.TrimSpace(in.CustomerPhone) != "" {
		norm, ok := validator.NormalizeIndonesianPhone(in.CustomerPhone)
		if !ok {
			return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format nomor WhatsApp tidak valid.", nil, nil)
		}
		normalizedPhone = norm
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.CreatePOSOrder: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	inserted, err := qtx.InsertIdempotencyKeyIfAbsent(ctx, db.InsertIdempotencyKeyIfAbsentParams{
		OutletID:    outletID,
		Key:         cleanKey,
		RequestHash: reqHash,
		ExpiresAt:   time.Now().UTC().Add(24 * time.Hour),
	})
	if err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: acquire idempotency key: %w", err)
	}
	if inserted == 0 {
		return replayIdempotencyTx(ctx, qtx, outletID, cleanKey, reqHash)
	}

	// Attach active cashier shift if open.
	var activeShiftID *uuid.UUID
	if sh, shErr := qtx.GetActiveShiftByCashierAndOutlet(ctx, db.GetActiveShiftByCashierAndOutletParams{
		OutletID:      outletID,
		CashierUserID: cashierUserID,
	}); shErr == nil {
		sid := sh.ID
		activeShiftID = &sid
	}

	// Resolve table / session for Dine-in Open Bill.
	tableID := in.TableID
	tableSessionID := in.TableSessionID
	if tableSessionID != nil {
		sess, err := qtx.GetTableSessionByIDAndOutlet(ctx, db.GetTableSessionByIDAndOutletParams{
			OutletID: outletID,
			ID:       *tableSessionID,
		})
		if err != nil || sess.Status != "OPEN" {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Sesi meja aktif tidak ditemukan.", nil, err)
		}
		tid := sess.TableID
		tableID = &tid
	} else if tableID != nil && in.Action == "OPEN_BILL" {
		if sess, sErr := qtx.GetOpenTableSessionByTableID(ctx, db.GetOpenTableSessionByTableIDParams{
			OutletID: outletID,
			TableID:  *tableID,
		}); sErr == nil {
			sid := sess.ID
			tableSessionID = &sid
		}
	}

	// Validate products, modifiers, and decrement stock atomically.
	prepared, subtotalIDR, anyTrackedStock, err := prepareAndDecrementItemsTx(ctx, qtx, outletID, in.Items)
	if err != nil {
		return nil, err
	}

	posDiscountIDR := in.DiscountIDR
	if posDiscountIDR > subtotalIDR {
		posDiscountIDR = subtotalIDR
	}
	// Require 6-digit Manager PIN if manual POS discount exceeds 20% of subtotal.
	if posDiscountIDR > 0 && subtotalIDR > 0 && (posDiscountIDR*10000)/subtotalIDR > 2000 {
		if strings.TrimSpace(in.ManagerPin) == "" {
			return nil, response.NewAppError(http.StatusForbidden, "MANAGER_PIN_REQUIRED", "Diskon manual di atas 20% memerlukan PIN Manajer 6 digit.", nil, nil)
		}
		managers, mErr := qtx.ListManagersWithPinByOutlet(ctx, &outletID)
		if mErr != nil {
			return nil, fmt.Errorf("order.CreatePOSOrder: list managers: %w", mErr)
		}
		pinMatched := false
		for _, mgr := range managers {
			if mgr.ManagerPinHash.Valid && bcrypt.CompareHashAndPassword([]byte(mgr.ManagerPinHash.String), []byte(strings.TrimSpace(in.ManagerPin))) == nil {
				pinMatched = true
				break
			}
		}
		if !pinMatched {
			return nil, response.NewAppError(http.StatusForbidden, "INVALID_MANAGER_PIN", "PIN Manajer untuk otorisasi diskon tidak valid.", nil, nil)
		}
	}

	totals := money.CalculateOrderTotals(money.OrderCalcInput{
		SubtotalIDR:      subtotalIDR,
		DiscountIDR:      posDiscountIDR,
		ServiceChargeBPS: settingsCfg.ServiceChargeBPS,
		TaxPB1BPS:        settingsCfg.TaxPB1BPS,
		TaxInclusive:     settingsCfg.TaxInclusive,
		RoundingUnit:     settingsCfg.RoundingUnit,
	})

	var orderRow db.Order
	var batchNo int16 = 1
	appendingToOpenBill := false

	if in.Action == "OPEN_BILL" && tableSessionID != nil {
		if existingOpen, openErr := qtx.GetOpenOrderByTableSession(ctx, db.GetOpenOrderByTableSessionParams{
			OutletID:       outletID,
			TableSessionID: tableSessionID,
		}); openErr == nil {
			maxBatch, bErr := qtx.GetMaxBatchNoByOrder(ctx, db.GetMaxBatchNoByOrderParams{
				OutletID: outletID,
				OrderID:  existingOpen.ID,
			})
			if bErr != nil {
				return nil, fmt.Errorf("order.CreatePOSOrder: max batch: %w", bErr)
			}
			orderRow = existingOpen
			batchNo = maxBatch + 1
			appendingToOpenBill = true
		} else if !errors.Is(openErr, pgx.ErrNoRows) {
			return nil, fmt.Errorf("order.CreatePOSOrder: lookup open bill: %w", openErr)
		}
	}

	if !appendingToOpenBill {
		loc, locErr := time.LoadLocation(outletRow.Timezone)
		if locErr != nil {
			loc = time.FixedZone("WIB", 7*3600)
		}
		nowLocal := time.Now().In(loc)
		businessDate := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 0, 0, 0, 0, time.UTC)

		queueNumber, err := qtx.NextOutletQueueNumber(ctx, db.NextOutletQueueNumberParams{
			OutletID:     outletID,
			BusinessDate: businessDate,
		})
		if err != nil {
			return nil, fmt.Errorf("order.CreatePOSOrder: next queue number: %w", err)
		}
		orderNumber, err := generateOrderNumber(nowLocal, queueNumber)
		if err != nil {
			return nil, fmt.Errorf("order.CreatePOSOrder: generate order number: %w", err)
		}

		billingMode := "PAY_FIRST"
		status := "AWAITING_PAYMENT"
		if in.Action == "OPEN_BILL" {
			billingMode = "OPEN_BILL"
			status = "OPEN"
		}

		uid := cashierUserID
		orderRow, err = qtx.CreateOrder(ctx, db.CreateOrderParams{
			OutletID:         outletID,
			OrderNumber:      orderNumber,
			QueueNumber:      queueNumber,
			OrderChannel:     in.OrderChannel,
			BillingMode:      billingMode,
			Status:           status,
			PaymentStatus:    "UNPAID",
			TableID:          tableID,
			TableSessionID:   tableSessionID,
			ShiftID:          activeShiftID,
			CustomerName:     strings.TrimSpace(in.CustomerName),
			CustomerPhone:    normalizedPhone,
			SubtotalIdr:      totals.SubtotalIDR,
			DiscountIdr:      totals.DiscountIDR,
			ServiceChargeIdr: totals.ServiceChargeIDR,
			TaxPb1Idr:        totals.TaxPB1IDR,
			RoundingIdr:      totals.RoundingIDR,
			GrandTotalIdr:    totals.GrandTotalIDR,
			PaidTotalIdr:     0,
			OfflineClientID:  pgtype.Text{Valid: false},
			CreatedByUserID:  &uid,
		})
		if err != nil {
			return nil, fmt.Errorf("order.CreatePOSOrder: create order: %w", err)
		}
	}

	insertedItems, err := insertPreparedItemsTx(ctx, qtx, outletID, orderRow.ID, batchNo, prepared)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: insert items: %w", err)
	}

	if appendingToOpenBill {
		orderRow, err = recalculateOrderTotalsTx(ctx, qtx, orderRow, settingsCfg)
		if err != nil {
			return nil, fmt.Errorf("order.CreatePOSOrder: recalculate open bill: %w", err)
		}
	}

	var createdTicketCards []kitchen.TicketCardView
	var loyaltyReceipt *crm.SendWahaReceiptPayload

	if in.Action == "OPEN_BILL" {
		tickets, err := createKitchenTicketsForItemsTx(ctx, qtx, orderRow, insertedItems, batchNo)
		if err != nil {
			return nil, fmt.Errorf("order.CreatePOSOrder: open bill tickets: %w", err)
		}
		createdTicketCards, err = kitchen.BuildTicketCardsForOrder(ctx, qtx, orderRow, tickets)
		if err != nil {
			return nil, fmt.Errorf("order.CreatePOSOrder: build ticket cards: %w", err)
		}
		if s.printingSvc != nil {
			if err := s.printingSvc.EnqueueKitchenTicketsOnlyTx(ctx, qtx, orderRow, tickets); err != nil {
				return nil, fmt.Errorf("order.CreatePOSOrder: enqueue print jobs: %w", err)
			}
		}
	} else {
		// PAY_NOW flow
		if in.PaymentMethod == "QRIS_DYNAMIC" {
			chargeRes, err := s.paymentSvc.CreateDynamicQRISWithQuerier(ctx, qtx, outletID, payment.QRISChargeRequest{
				OrderNumber:   orderRow.OrderNumber,
				AmountIDR:     orderRow.GrandTotalIdr,
				ExpiryMinutes: settingsCfg.QRISExpiryMinutes,
				MerchantName:  outletRow.Name,
			})
			if err != nil {
				return nil, fmt.Errorf("order.CreatePOSOrder: create qris: %w", err)
			}
			exp := chargeRes.ExpiresAt
			if _, err := qtx.CreatePayment(ctx, db.CreatePaymentParams{
				OutletID:            outletID,
				OrderID:             orderRow.ID,
				ShiftID:             activeShiftID,
				Method:              "QRIS_DYNAMIC",
				Provider:            chargeRes.Provider,
				Status:              "PENDING",
				AmountIdr:           orderRow.GrandTotalIdr,
				ExternalReferenceID: chargeRes.ExternalReferenceID,
				QrisString:          chargeRes.QRISString,
				QrisExpiresAt:       &exp,
			}); err != nil {
				return nil, fmt.Errorf("order.CreatePOSOrder: insert qris payment: %w", err)
			}
		} else {
			// Immediate settlement: CASH, EDC, or TRANSFER
			var cashReceived, cashChange pgtype.Int8
			if in.PaymentMethod == "CASH" {
				if in.CashReceivedIDR < orderRow.GrandTotalIdr {
					return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Uang tunai diterima kurang dari total tagihan.", nil, nil)
				}
				cashReceived = pgtype.Int8{Int64: in.CashReceivedIDR, Valid: true}
				cashChange = pgtype.Int8{Int64: in.CashReceivedIDR - orderRow.GrandTotalIdr, Valid: true}
			}
			payRow, err := qtx.CreatePayment(ctx, db.CreatePaymentParams{
				OutletID:        outletID,
				OrderID:         orderRow.ID,
				ShiftID:         activeShiftID,
				Method:          in.PaymentMethod,
				Provider:        "MANUAL",
				Status:          "PAID",
				AmountIdr:       orderRow.GrandTotalIdr,
				CashReceivedIdr: cashReceived,
				CashChangeIdr:   cashChange,
				ManualRefNumber: strings.TrimSpace(in.ManualRefNumber),
			})
			if err != nil {
				return nil, fmt.Errorf("order.CreatePOSOrder: insert manual payment: %w", err)
			}

			orderRow, err = qtx.MarkOrderPaid(ctx, db.MarkOrderPaidParams{
				OutletID:     outletID,
				ID:           orderRow.ID,
				PaidTotalIdr: orderRow.GrandTotalIdr,
			})
			if err != nil {
				return nil, fmt.Errorf("order.CreatePOSOrder: mark order paid: %w", err)
			}

			if settingsCfg.FoodcourtRules.Enabled || settingsCfg.OperationMode == "FOODCOURT_MULTI_TENANT" {
				if err := foodcourt.RecordOrderLedgersTx(
					ctx, qtx, outletID, orderRow, payRow.ID, settingsCfg.FoodcourtRules.DefaultCommissionBPS,
				); err != nil {
					return nil, fmt.Errorf("order.CreatePOSOrder: record foodcourt ledger: %w", err)
				}
			}

			tickets, err := createKitchenTicketsForItemsTx(ctx, qtx, orderRow, insertedItems, batchNo)
			if err != nil {
				return nil, fmt.Errorf("order.CreatePOSOrder: create kitchen tickets: %w", err)
			}
			createdTicketCards, err = kitchen.BuildTicketCardsForOrder(ctx, qtx, orderRow, tickets)
			if err != nil {
				return nil, fmt.Errorf("order.CreatePOSOrder: build ticket cards: %w", err)
			}
			if s.printingSvc != nil {
				if err := s.printingSvc.EnqueuePaidOrderJobsTx(ctx, qtx, orderRow, settingsCfg.ReceiptFooterText, tickets); err != nil {
					return nil, fmt.Errorf("order.CreatePOSOrder: enqueue print jobs: %w", err)
				}
			}
			if s.crmSvc != nil && orderRow.CustomerPhone != "" {
				earned, balance, lErr := s.crmSvc.AwardLoyaltyPointsTx(
					ctx, qtx, outletRow.TenantID, outletID, orderRow.ID,
					orderRow.CustomerPhone, orderRow.CustomerName, orderRow.GrandTotalIdr,
				)
				if lErr != nil {
					return nil, fmt.Errorf("order.CreatePOSOrder: award loyalty: %w", lErr)
				}
				if earned > 0 {
					loyaltyReceipt = &crm.SendWahaReceiptPayload{
						OutletID:      outletID,
						OutletName:    outletRow.Name,
						PhoneE164:     orderRow.CustomerPhone,
						OrderNumber:   orderRow.OrderNumber,
						QueueNumber:   orderRow.QueueNumber,
						GrandTotalIDR: orderRow.GrandTotalIdr,
						PointsEarned:  earned,
						PointsBalance: balance,
					}
				}
			}
		}
	}

	detail, err := s.loadOrderDetail(ctx, qtx, outletID, orderRow)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: load detail: %w", err)
	}

	envelopeBytes, err := json.Marshal(response.SuccessEnvelope{Data: detail, Meta: response.Meta{}})
	if err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: marshal idempotency: %w", err)
	}
	if err := qtx.CompleteIdempotencyKey(ctx, db.CompleteIdempotencyKeyParams{
		OutletID:           outletID,
		Key:                cleanKey,
		ResponseStatusCode: pgtype.Int4{Int32: http.StatusCreated, Valid: true},
		ResponseBody:       envelopeBytes,
	}); err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: complete idempotency: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.CreatePOSOrder: commit tx: %w", err)
	}

	if anyTrackedStock && s.catalogSvc != nil {
		s.catalogSvc.InvalidateCache(ctx, outletID)
	}
	if len(createdTicketCards) > 0 {
		s.broadcastCreatedTickets(outletID, createdTicketCards)
		if s.printingSvc != nil {
			go s.printingSvc.DispatchPendingForOutlet(context.Background(), outletID)
		}
	}
	if s.crmSvc != nil && loyaltyReceipt != nil {
		s.crmSvc.EnqueueReceiptNotification(context.Background(), *loyaltyReceipt)
	}

	return &CheckoutOutcome{StatusCode: http.StatusCreated, Order: detail}, nil
}

// PayPOSOrder settles an OPEN_BILL or unpaid order (full or partial payment).
func (s *Service) PayPOSOrder(
	ctx context.Context,
	outletID, orderID, cashierUserID uuid.UUID,
	idempotencyKey string,
	in PayPOSOrderInput,
) (*CheckoutOutcome, error) {
	cleanKey := strings.TrimSpace(idempotencyKey)
	if cleanKey == "" {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Header Idempotency-Key wajib diisi.", nil, nil)
	}
	reqHash, err := hashRequest(struct {
		OrderID uuid.UUID
		Input   PayPOSOrderInput
	}{OrderID: orderID, Input: in})
	if err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: hash: %w", err)
	}

	outletRow, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: lookup outlet: %w", err)
	}
	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: load settings: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.PayPOSOrder: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	inserted, err := qtx.InsertIdempotencyKeyIfAbsent(ctx, db.InsertIdempotencyKeyIfAbsentParams{
		OutletID:    outletID,
		Key:         cleanKey,
		RequestHash: reqHash,
		ExpiresAt:   time.Now().UTC().Add(24 * time.Hour),
	})
	if err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: acquire idempotency: %w", err)
	}
	if inserted == 0 {
		return replayIdempotencyTx(ctx, qtx, outletID, cleanKey, reqHash)
	}

	orderRow, err := qtx.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.PayPOSOrder: lookup order: %w", err)
	}
	if orderRow.PaymentStatus == "PAID" {
		return nil, response.NewAppError(http.StatusConflict, "ALREADY_PAID", "Tagihan order ini sudah lunas.", nil, nil)
	}

	var activeShiftID *uuid.UUID
	if sh, shErr := qtx.GetActiveShiftByCashierAndOutlet(ctx, db.GetActiveShiftByCashierAndOutletParams{
		OutletID:      outletID,
		CashierUserID: cashierUserID,
	}); shErr == nil {
		sid := sh.ID
		activeShiftID = &sid
	}

	// Optional final settlement Voucher or Manual Discount (common at Saung/Resto checkout).
	if strings.TrimSpace(in.VoucherCode) != "" || in.DiscountIDR > 0 {
		extraDiscount := in.DiscountIDR
		var voucherAppliedCode string
		var voucherAppliedID *uuid.UUID
		if strings.TrimSpace(in.VoucherCode) != "" && s.promoSvc != nil {
			applied, vErr := s.promoSvc.ApplyVoucherTx(ctx, qtx, outletID, outletRow.Timezone, in.VoucherCode, orderRow.SubtotalIdr)
			if vErr != nil {
				return nil, vErr
			}
			if applied != nil {
				extraDiscount += applied.DiscountIDR
				vid := applied.VoucherID
				voucherAppliedID = &vid
				voucherAppliedCode = applied.Code
			}
		}
		newDiscount := orderRow.DiscountIdr + extraDiscount
		if newDiscount > orderRow.SubtotalIdr {
			newDiscount = orderRow.SubtotalIdr
		}
		// Enforce 6-digit Manager PIN when manual cashier discount exceeds 20% of subtotal.
		if in.DiscountIDR > 0 && orderRow.SubtotalIdr > 0 && (in.DiscountIDR*10000)/orderRow.SubtotalIdr > 2000 {
			if strings.TrimSpace(in.ManagerPin) == "" {
				return nil, response.NewAppError(http.StatusForbidden, "MANAGER_PIN_REQUIRED", "Diskon manual di atas 20% memerlukan PIN Manajer 6 digit.", nil, nil)
			}
			managers, mErr := qtx.ListManagersWithPinByOutlet(ctx, &outletID)
			if mErr != nil {
				return nil, fmt.Errorf("order.PayPOSOrder: list managers: %w", mErr)
			}
			var authManagerID uuid.UUID
			for _, mgr := range managers {
				if mgr.ManagerPinHash.Valid && bcrypt.CompareHashAndPassword([]byte(mgr.ManagerPinHash.String), []byte(strings.TrimSpace(in.ManagerPin))) == nil {
					authManagerID = mgr.ID
					break
				}
			}
			if authManagerID == uuid.Nil {
				return nil, response.NewAppError(http.StatusForbidden, "INVALID_MANAGER_PIN", "PIN Manajer untuk otorisasi diskon tidak valid.", nil, nil)
			}
			if _, audErr := qtx.CreateVoidAudit(ctx, db.CreateVoidAuditParams{
				OutletID:              outletID,
				OrderID:               orderRow.ID,
				ActionType:            "MANUAL_DISCOUNT",
				AmountIdr:             in.DiscountIDR,
				Reason:                "Diskon akhir tagihan di kasir (>20%)",
				RequestedByUserID:     cashierUserID,
				AuthorizedByManagerID: authManagerID,
			}); audErr != nil {
				return nil, fmt.Errorf("order.PayPOSOrder: record manual discount audit: %w", audErr)
			}
		}

		recalc := money.CalculateOrderTotals(money.OrderCalcInput{
			SubtotalIDR:      orderRow.SubtotalIdr,
			DiscountIDR:      newDiscount,
			ServiceChargeBPS: settingsCfg.ServiceChargeBPS,
			TaxPB1BPS:        settingsCfg.TaxPB1BPS,
			TaxInclusive:     settingsCfg.TaxInclusive,
			RoundingUnit:     settingsCfg.RoundingUnit,
		})
		orderRow, err = qtx.UpdateOrderTotals(ctx, db.UpdateOrderTotalsParams{
			OutletID:         outletID,
			ID:               orderRow.ID,
			SubtotalIdr:      recalc.SubtotalIDR,
			DiscountIdr:      recalc.DiscountIDR,
			ServiceChargeIdr: recalc.ServiceChargeIDR,
			TaxPb1Idr:        recalc.TaxPB1IDR,
			RoundingIdr:      recalc.RoundingIDR,
			GrandTotalIdr:    recalc.GrandTotalIDR,
		})
		if err != nil {
			return nil, fmt.Errorf("order.PayPOSOrder: update totals with discount: %w", err)
		}
		if voucherAppliedID != nil {
			if err := qtx.UpdateOrderPromoMetadata(ctx, db.UpdateOrderPromoMetadataParams{
				OutletID:              outletID,
				ID:                    orderRow.ID,
				VoucherID:             voucherAppliedID,
				VoucherCode:           voucherAppliedCode,
				LoyaltyPointsRedeemed: orderRow.LoyaltyPointsRedeemed,
				LoyaltyDiscountIdr:    orderRow.LoyaltyDiscountIdr,
			}); err != nil {
				return nil, fmt.Errorf("order.PayPOSOrder: update voucher metadata: %w", err)
			}
		}
	}

	remaining := orderRow.GrandTotalIdr - orderRow.PaidTotalIdr
	if remaining <= 0 {
		return nil, response.NewAppError(http.StatusConflict, "ALREADY_PAID", "Tidak ada sisa tagihan untuk dibayar.", nil, nil)
	}

	// Credit unapplied Reservation Down Payment (DP) as a real DEPOSIT_DP payment row
	// so PBJT tax & Service Charge remain 100% compliant with UU HKPD!
	var appliedDPPaymentRow *db.Payment
	if (in.ApplySessionDP || in.Method == "DEPOSIT_DP") && orderRow.TableSessionID != nil && remaining > 0 {
		sess, sErr := qtx.GetTableSessionByIDAndOutlet(ctx, db.GetTableSessionByIDAndOutletParams{
			OutletID: outletID,
			ID:       *orderRow.TableSessionID,
		})
		if sErr == nil && sess.DownPaymentIdr > sess.DpAppliedIdr {
			availDP := sess.DownPaymentIdr - sess.DpAppliedIdr
			dpToUse := availDP
			if dpToUse > remaining {
				dpToUse = remaining
			}
			if in.Method == "DEPOSIT_DP" && in.AmountIDR > 0 && in.AmountIDR < dpToUse {
				dpToUse = in.AmountIDR
			}
			if dpToUse > 0 {
				dpPay, dpErr := qtx.CreatePayment(ctx, db.CreatePaymentParams{
					OutletID:        outletID,
					OrderID:         orderRow.ID,
					ShiftID:         activeShiftID,
					Method:          "DEPOSIT_DP",
					Provider:        "MANUAL",
					Status:          "PAID",
					AmountIdr:       dpToUse,
					ManualRefNumber: "DP-RESERVASI",
				})
				if dpErr != nil {
					return nil, fmt.Errorf("order.PayPOSOrder: insert deposit payment: %w", dpErr)
				}
				appliedDPPaymentRow = &dpPay
				if _, incErr := qtx.IncrementTableSessionDPApplied(ctx, db.IncrementTableSessionDPAppliedParams{
					OutletID:   outletID,
					ID:         sess.ID,
					DeltaDpIdr: dpToUse,
				}); incErr != nil {
					return nil, fmt.Errorf("order.PayPOSOrder: increment dp applied: %w", incErr)
				}
				newPaid := orderRow.PaidTotalIdr + dpToUse
				dpPayStatus := "PARTIALLY_PAID"
				dpOrdStatus := orderRow.Status
				if newPaid >= orderRow.GrandTotalIdr {
					dpPayStatus = "PAID"
					if dpOrdStatus == "OPEN" || dpOrdStatus == "AWAITING_PAYMENT" {
						dpOrdStatus = "COMPLETED"
					}
				}
				orderRow, err = qtx.RecordOrderPaymentProgress(ctx, db.RecordOrderPaymentProgressParams{
					OutletID:      outletID,
					ID:            orderRow.ID,
					PaidTotalIdr:  newPaid,
					PaymentStatus: dpPayStatus,
					Status:        dpOrdStatus,
				})
				if err != nil {
					return nil, fmt.Errorf("order.PayPOSOrder: record DP progress: %w", err)
				}
				remaining = orderRow.GrandTotalIdr - orderRow.PaidTotalIdr
			}
		}
	}

	payAmount := in.AmountIDR
	if in.Method == "DEPOSIT_DP" {
		payAmount = 0
	} else if payAmount <= 0 || payAmount > remaining {
		payAmount = remaining
	}

	var loyaltyReceipt *crm.SendWahaReceiptPayload
	var createdTicketCards []kitchen.TicketCardView

	if payAmount == 0 && orderRow.PaymentStatus == "PAID" && appliedDPPaymentRow != nil {
		// Reservation DP covered 100% of remaining bill — finalize session & receipt!
		if settingsCfg.FoodcourtRules.Enabled || settingsCfg.OperationMode == "FOODCOURT_MULTI_TENANT" {
			if err := foodcourt.RecordOrderLedgersTx(
				ctx, qtx, outletID, orderRow, appliedDPPaymentRow.ID, settingsCfg.FoodcourtRules.DefaultCommissionBPS,
			); err != nil {
				return nil, fmt.Errorf("order.PayPOSOrder: record DP foodcourt ledger: %w", err)
			}
		}
		if orderRow.TableSessionID != nil {
			sessOrders, sErr := qtx.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
				OutletID:       outletID,
				TableSessionID: orderRow.TableSessionID,
			})
			allPaid := true
			if sErr == nil {
				for _, so := range sessOrders {
					if so.PaymentStatus != "PAID" {
						allPaid = false
						break
					}
				}
			}
			if allPaid {
				if closedSess, cErr := qtx.CloseTableSession(ctx, db.CloseTableSessionParams{
					OutletID: outletID,
					ID:       *orderRow.TableSessionID,
				}); cErr == nil && (orderRow.BillingMode == "OPEN_BILL" || settingsCfg.OperationMode == "RESTO_OPEN_BILL") {
					if _, clErr := qtx.SetDiningTableCleaningStatus(ctx, db.SetDiningTableCleaningStatusParams{
						OutletID:       outletID,
						ID:             closedSess.TableID,
						CleaningStatus: "NEEDS_CLEANING",
					}); clErr != nil {
						return nil, fmt.Errorf("order.PayPOSOrder: mark table cleaning after DP: %w", clErr)
					}
				}
			}
		}
		if s.printingSvc != nil {
			if err := s.printingSvc.EnqueuePaidOrderJobsTx(ctx, qtx, orderRow, settingsCfg.ReceiptFooterText, nil); err != nil {
				return nil, fmt.Errorf("order.PayPOSOrder: enqueue DP receipt print: %w", err)
			}
		}
	} else if in.Method == "DEPOSIT_DP" && appliedDPPaymentRow == nil {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "NO_AVAILABLE_DP", "Tidak ada saldo DP reservasi tersisa pada sesi saung ini.", nil, nil)
	} else if payAmount > 0 && in.Method == "QRIS_DYNAMIC" {
		chargeRes, err := s.paymentSvc.CreateDynamicQRISWithQuerier(ctx, qtx, outletID, payment.QRISChargeRequest{
			OrderNumber:   orderRow.OrderNumber,
			AmountIDR:     payAmount,
			ExpiryMinutes: settingsCfg.QRISExpiryMinutes,
			MerchantName:  outletRow.Name,
		})
		if err != nil {
			return nil, fmt.Errorf("order.PayPOSOrder: create qris: %w", err)
		}
		exp := chargeRes.ExpiresAt
		if _, err := qtx.CreatePayment(ctx, db.CreatePaymentParams{
			OutletID:            outletID,
			OrderID:             orderRow.ID,
			ShiftID:             activeShiftID,
			Method:              "QRIS_DYNAMIC",
			Provider:            chargeRes.Provider,
			Status:              "PENDING",
			AmountIdr:           payAmount,
			ExternalReferenceID: chargeRes.ExternalReferenceID,
			QrisString:          chargeRes.QRISString,
			QrisExpiresAt:       &exp,
		}); err != nil {
			return nil, fmt.Errorf("order.PayPOSOrder: insert qris payment: %w", err)
		}
	} else if payAmount > 0 {
		var cashReceived, cashChange pgtype.Int8
		if in.Method == "CASH" {
			received := in.CashReceivedIDR
			if received == 0 {
				received = payAmount
			}
			if received < payAmount {
				return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Uang tunai kurang dari jumlah bayar.", nil, nil)
			}
			cashReceived = pgtype.Int8{Int64: received, Valid: true}
			cashChange = pgtype.Int8{Int64: received - payAmount, Valid: true}
		}

		payRow, err := qtx.CreatePayment(ctx, db.CreatePaymentParams{
			OutletID:        outletID,
			OrderID:         orderRow.ID,
			ShiftID:         activeShiftID,
			Method:          in.Method,
			Provider:        "MANUAL",
			Status:          "PAID",
			AmountIdr:       payAmount,
			CashReceivedIdr: cashReceived,
			CashChangeIdr:   cashChange,
			ManualRefNumber: strings.TrimSpace(in.ManualRefNumber),
		})
		if err != nil {
			return nil, fmt.Errorf("order.PayPOSOrder: insert payment: %w", err)
		}

		newPaidTotal := orderRow.PaidTotalIdr + payAmount
		nextPayStatus := "PARTIALLY_PAID"
		nextOrderStatus := orderRow.Status
		if newPaidTotal >= orderRow.GrandTotalIdr {
			nextPayStatus = "PAID"
			if nextOrderStatus == "AWAITING_PAYMENT" && orderRow.BillingMode == "PAY_FIRST" {
				nextOrderStatus = "IN_PROGRESS"
			} else if nextOrderStatus == "OPEN" {
				nextOrderStatus = "COMPLETED"
			}
		}

		orderRow, err = qtx.RecordOrderPaymentProgress(ctx, db.RecordOrderPaymentProgressParams{
			OutletID:      outletID,
			ID:            orderRow.ID,
			PaidTotalIdr:  newPaidTotal,
			PaymentStatus: nextPayStatus,
			Status:        nextOrderStatus,
		})
		if err != nil {
			return nil, fmt.Errorf("order.PayPOSOrder: update order payment progress: %w", err)
		}

		if nextPayStatus == "PAID" {
			if settingsCfg.FoodcourtRules.Enabled || settingsCfg.OperationMode == "FOODCOURT_MULTI_TENANT" {
				if err := foodcourt.RecordOrderLedgersTx(
					ctx, qtx, outletID, orderRow, payRow.ID, settingsCfg.FoodcourtRules.DefaultCommissionBPS,
				); err != nil {
					return nil, fmt.Errorf("order.PayPOSOrder: record foodcourt ledger: %w", err)
				}
			}
			// If no kitchen tickets were dispatched yet (e.g., Pay-First order paid manually at cashier), dispatch now.
			existingTickets, tErr := qtx.ListKitchenTicketsByOrder(ctx, db.ListKitchenTicketsByOrderParams{
				OutletID: outletID,
				OrderID:  orderRow.ID,
			})
			if tErr == nil && len(existingTickets) == 0 && orderRow.BillingMode == "PAY_FIRST" {
				tickets, err := createKitchenTicketsForOrderTx(ctx, qtx, orderRow)
				if err != nil {
					return nil, fmt.Errorf("order.PayPOSOrder: dispatch tickets: %w", err)
				}
				createdTicketCards, err = kitchen.BuildTicketCardsForOrder(ctx, qtx, orderRow, tickets)
				if err != nil {
					return nil, fmt.Errorf("order.PayPOSOrder: build ticket cards: %w", err)
				}
			}

			// Close table session automatically when all active orders in that session are paid.
			if orderRow.TableSessionID != nil {
				sessOrders, sErr := qtx.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
					OutletID:       outletID,
					TableSessionID: orderRow.TableSessionID,
				})
				allPaid := true
				if sErr == nil {
					for _, so := range sessOrders {
						if so.PaymentStatus != "PAID" {
							allPaid = false
							break
						}
					}
				}
				if allPaid {
					if closedSess, cErr := qtx.CloseTableSession(ctx, db.CloseTableSessionParams{
						OutletID: outletID,
						ID:       *orderRow.TableSessionID,
					}); cErr != nil && !errors.Is(cErr, pgx.ErrNoRows) {
						return nil, fmt.Errorf("order.PayPOSOrder: close table session: %w", cErr)
					} else if cErr == nil && (orderRow.BillingMode == "OPEN_BILL" || settingsCfg.OperationMode == "RESTO_OPEN_BILL") {
						if _, clErr := qtx.SetDiningTableCleaningStatus(ctx, db.SetDiningTableCleaningStatusParams{
							OutletID:       outletID,
							ID:             closedSess.TableID,
							CleaningStatus: "NEEDS_CLEANING",
						}); clErr != nil {
							return nil, fmt.Errorf("order.PayPOSOrder: mark table needs cleaning: %w", clErr)
						}
					}
				}
			}

			if s.printingSvc != nil {
				if err := s.printingSvc.EnqueuePaidOrderJobsTx(ctx, qtx, orderRow, settingsCfg.ReceiptFooterText, nil); err != nil {
					return nil, fmt.Errorf("order.PayPOSOrder: enqueue receipt print: %w", err)
				}
			}
			if s.crmSvc != nil && orderRow.CustomerPhone != "" {
				earned, balance, lErr := s.crmSvc.AwardLoyaltyPointsTx(
					ctx, qtx, outletRow.TenantID, outletID, orderRow.ID,
					orderRow.CustomerPhone, orderRow.CustomerName, orderRow.GrandTotalIdr,
				)
				if lErr != nil {
					return nil, fmt.Errorf("order.PayPOSOrder: award loyalty: %w", lErr)
				}
				if earned > 0 {
					loyaltyReceipt = &crm.SendWahaReceiptPayload{
						OutletID:      outletID,
						OutletName:    outletRow.Name,
						PhoneE164:     orderRow.CustomerPhone,
						OrderNumber:   orderRow.OrderNumber,
						QueueNumber:   orderRow.QueueNumber,
						GrandTotalIDR: orderRow.GrandTotalIdr,
						PointsEarned:  earned,
						PointsBalance: balance,
					}
				}
			}
		}
	}

	detail, err := s.loadOrderDetail(ctx, qtx, outletID, orderRow)
	if err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: load detail: %w", err)
	}

	envelopeBytes, err := json.Marshal(response.SuccessEnvelope{Data: detail, Meta: response.Meta{}})
	if err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: marshal idempotency: %w", err)
	}
	if err := qtx.CompleteIdempotencyKey(ctx, db.CompleteIdempotencyKeyParams{
		OutletID:           outletID,
		Key:                cleanKey,
		ResponseStatusCode: pgtype.Int4{Int32: http.StatusOK, Valid: true},
		ResponseBody:       envelopeBytes,
	}); err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: complete idempotency: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.PayPOSOrder: commit tx: %w", err)
	}

	if len(createdTicketCards) > 0 {
		s.broadcastCreatedTickets(outletID, createdTicketCards)
	}
	if s.hub != nil && orderRow.PaymentStatus == "PAID" {
		evt := ws.Event{
			Type:     ws.EventOrderPaymentPaid,
			OutletID: outletID,
			Payload: map[string]any{
				"order_id":       orderRow.ID.String(),
				"order_number":   orderRow.OrderNumber,
				"queue_number":   orderRow.QueueNumber,
				"status":         orderRow.Status,
				"payment_status": orderRow.PaymentStatus,
				"paid_total_idr": orderRow.PaidTotalIdr,
			},
		}
		s.hub.BroadcastOrder(outletRow.Slug, orderRow.OrderNumber, evt)
		s.hub.BroadcastOutlet(outletID, nil, evt)
	}
	if s.printingSvc != nil {
		go s.printingSvc.DispatchPendingForOutlet(context.Background(), outletID)
	}
	if s.crmSvc != nil && loyaltyReceipt != nil {
		s.crmSvc.EnqueueReceiptNotification(context.Background(), *loyaltyReceipt)
	}
	return &CheckoutOutcome{StatusCode: http.StatusOK, Order: detail}, nil
}

// SplitPOSOrder splits an unpaid order into a child order either by item selection or fixed IDR amount.
func (s *Service) SplitPOSOrder(
	ctx context.Context,
	outletID, orderID, cashierUserID uuid.UUID,
	in SplitPOSOrderInput,
) (*SplitPOSOrderResult, error) {
	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.SplitPOSOrder: load settings: %w", err)
	}
	outletRow, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.SplitPOSOrder: lookup outlet: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.SplitPOSOrder: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.SplitPOSOrder: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	parent, err := qtx.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.SplitPOSOrder: lookup parent: %w", err)
	}
	if parent.PaymentStatus == "PAID" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Order yang sudah lunas tidak dapat di-split.", nil, nil)
	}

	loc, locErr := time.LoadLocation(outletRow.Timezone)
	if locErr != nil {
		loc = time.FixedZone("WIB", 7*3600)
	}
	childOrderNumber, err := generateOrderNumber(time.Now().In(loc), parent.QueueNumber)
	if err != nil {
		return nil, fmt.Errorf("order.SplitPOSOrder: child order number: %w", err)
	}

	parentID := parent.ID
	uid := cashierUserID

	var updatedParent db.Order
	var childOrder db.Order

	switch in.Mode {
	case "BY_ITEMS":
		if len(in.ItemIDs) == 0 {
			return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Pilih minimal 1 item untuk dipisah.", nil, nil)
		}
		allItems, err := qtx.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
			OutletID: outletID,
			OrderID:  parent.ID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.SplitPOSOrder: list parent items: %w", err)
		}
		activeCount := 0
		for _, it := range allItems {
			if it.Status == "ACTIVE" {
				activeCount++
			}
		}
		if len(in.ItemIDs) >= activeCount {
			return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Sisakan minimal 1 item aktif di tagihan utama saat Split Bill.", nil, nil)
		}

		childOrder, err = qtx.CreateOrder(ctx, db.CreateOrderParams{
			OutletID:        outletID,
			OrderNumber:     childOrderNumber,
			QueueNumber:     parent.QueueNumber,
			OrderChannel:    parent.OrderChannel,
			BillingMode:     parent.BillingMode,
			Status:          "OPEN",
			PaymentStatus:   "UNPAID",
			TableID:         parent.TableID,
			TableSessionID:  parent.TableSessionID,
			ShiftID:         parent.ShiftID,
			ParentOrderID:   &parentID,
			CustomerName:    parent.CustomerName,
			CustomerPhone:   parent.CustomerPhone,
			OfflineClientID: pgtype.Text{Valid: false},
			CreatedByUserID: &uid,
		})
		if err != nil {
			return nil, fmt.Errorf("order.SplitPOSOrder: create child order: %w", err)
		}

		movedRows, err := qtx.MoveSpecificOrderItemsToOrder(ctx, db.MoveSpecificOrderItemsToOrderParams{
			OutletID:  outletID,
			OrderID:   parent.ID,
			OrderID_2: childOrder.ID,
			ItemIds:   in.ItemIDs,
		})
		if err != nil {
			return nil, fmt.Errorf("order.SplitPOSOrder: move items: %w", err)
		}
		if movedRows == 0 {
			return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Item yang dipilih tidak ditemukan pada tagihan utama.", nil, nil)
		}

		updatedParent, err = recalculateOrderTotalsTx(ctx, qtx, parent, settingsCfg)
		if err != nil {
			return nil, fmt.Errorf("order.SplitPOSOrder: recalc parent: %w", err)
		}
		childOrder, err = recalculateOrderTotalsTx(ctx, qtx, childOrder, settingsCfg)
		if err != nil {
			return nil, fmt.Errorf("order.SplitPOSOrder: recalc child: %w", err)
		}

	case "BY_AMOUNT":
		remaining := parent.GrandTotalIdr - parent.PaidTotalIdr
		if in.AmountIDR <= 0 || in.AmountIDR >= remaining {
			return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nominal split harus lebih dari Rp0 dan lebih kecil dari sisa tagihan.", nil, nil)
		}
		childOrder, err = qtx.CreateOrder(ctx, db.CreateOrderParams{
			OutletID:        outletID,
			OrderNumber:     childOrderNumber,
			QueueNumber:     parent.QueueNumber,
			OrderChannel:    parent.OrderChannel,
			BillingMode:     parent.BillingMode,
			Status:          "OPEN",
			PaymentStatus:   "UNPAID",
			TableID:         parent.TableID,
			TableSessionID:  parent.TableSessionID,
			ShiftID:         parent.ShiftID,
			ParentOrderID:   &parentID,
			CustomerName:    parent.CustomerName,
			CustomerPhone:   parent.CustomerPhone,
			SubtotalIdr:     in.AmountIDR,
			GrandTotalIdr:   in.AmountIDR,
			OfflineClientID: pgtype.Text{Valid: false},
			CreatedByUserID: &uid,
		})
		if err != nil {
			return nil, fmt.Errorf("order.SplitPOSOrder: create amount child: %w", err)
		}
		newParentGrand := parent.GrandTotalIdr - in.AmountIDR
		newParentSub := parent.SubtotalIdr - in.AmountIDR
		if newParentSub < 0 {
			newParentSub = newParentGrand
		}
		updatedParent, err = qtx.UpdateOrderTotals(ctx, db.UpdateOrderTotalsParams{
			OutletID:         outletID,
			ID:               parent.ID,
			SubtotalIdr:      newParentSub,
			DiscountIdr:      parent.DiscountIdr,
			ServiceChargeIdr: parent.ServiceChargeIdr,
			TaxPb1Idr:        parent.TaxPb1Idr,
			RoundingIdr:      parent.RoundingIdr,
			GrandTotalIdr:    newParentGrand,
		})
		if err != nil {
			return nil, fmt.Errorf("order.SplitPOSOrder: update parent amount: %w", err)
		}
	}

	parentDetail, err := s.loadOrderDetail(ctx, qtx, outletID, updatedParent)
	if err != nil {
		return nil, fmt.Errorf("order.SplitPOSOrder: load parent detail: %w", err)
	}
	childDetail, err := s.loadOrderDetail(ctx, qtx, outletID, childOrder)
	if err != nil {
		return nil, fmt.Errorf("order.SplitPOSOrder: load child detail: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.SplitPOSOrder: commit tx: %w", err)
	}

	return &SplitPOSOrderResult{
		ParentOrder: parentDetail,
		ChildOrder:  childDetail,
	}, nil
}

// VoidPOSOrderOrItem enforces Manager PIN verification, restores stock atomically,
// recalculates totals, and inserts an immutable audit trail into void_audits.
func (s *Service) VoidPOSOrderOrItem(
	ctx context.Context,
	outletID, orderID, requestedByUserID uuid.UUID,
	in VoidPOSOrderInput,
) (*OrderDetailView, error) {
	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.VoidPOSOrderOrItem: load settings: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.VoidPOSOrderOrItem: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.VoidPOSOrderOrItem: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	// 1. Verify Manager PIN via bcrypt against outlet managers/owners.
	oid := outletID
	managers, err := qtx.ListManagersWithPinByOutlet(ctx, &oid)
	if err != nil {
		return nil, fmt.Errorf("order.VoidPOSOrderOrItem: list managers: %w", err)
	}
	var authorizedManagerID *uuid.UUID
	for _, mgr := range managers {
		if !mgr.ManagerPinHash.Valid || mgr.ManagerPinHash.String == "" {
			continue
		}
		if bcrypt.CompareHashAndPassword([]byte(mgr.ManagerPinHash.String), []byte(in.ManagerPIN)) == nil {
			id := mgr.ID
			authorizedManagerID = &id
			break
		}
	}
	if authorizedManagerID == nil {
		return nil, response.NewAppError(http.StatusForbidden, "INVALID_MANAGER_PIN", "PIN otorisasi Manajer salah.", nil, nil)
	}

	orderRow, err := qtx.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.VoidPOSOrderOrItem: lookup order: %w", err)
	}

	var voidedAmountIDR int64
	var auditedItemID *uuid.UUID

	switch in.ActionType {
	case "VOID_ITEM":
		if in.OrderItemID == nil {
			return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "order_item_id wajib diisi untuk VOID_ITEM.", nil, nil)
		}
		voidedItem, err := qtx.VoidOrderItemByID(ctx, db.VoidOrderItemByIDParams{
			OutletID: outletID,
			OrderID:  orderID,
			ID:       *in.OrderItemID,
		})
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Item aktif tidak ditemukan atau sudah di-void.", nil, err)
			}
			return nil, fmt.Errorf("order.VoidPOSOrderOrItem: void item: %w", err)
		}
		voidedAmountIDR = voidedItem.LineTotalIdr
		itemID := voidedItem.ID
		auditedItemID = &itemID

		if _, err := qtx.IncrementProductStockAtomic(ctx, db.IncrementProductStockAtomicParams{
			OutletID:  outletID,
			ProductID: voidedItem.ProductID,
			Qty:       voidedItem.Quantity,
		}); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("order.VoidPOSOrderOrItem: restore stock: %w", err)
		}

		orderRow, err = recalculateOrderTotalsTx(ctx, qtx, orderRow, settingsCfg)
		if err != nil {
			return nil, fmt.Errorf("order.VoidPOSOrderOrItem: recalculate totals: %w", err)
		}

	case "VOID_ORDER":
		voidedItems, err := qtx.VoidAllActiveOrderItems(ctx, db.VoidAllActiveOrderItemsParams{
			OutletID: outletID,
			OrderID:  orderID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.VoidPOSOrderOrItem: void all items: %w", err)
		}
		voidedAmountIDR = orderRow.GrandTotalIdr
		for _, vi := range voidedItems {
			if _, err := qtx.IncrementProductStockAtomic(ctx, db.IncrementProductStockAtomicParams{
				OutletID:  outletID,
				ProductID: vi.ProductID,
				Qty:       vi.Quantity,
			}); err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return nil, fmt.Errorf("order.VoidPOSOrderOrItem: restore stock %s: %w", vi.ProductID, err)
			}
		}
		orderRow, err = qtx.CancelOrderByOutlet(ctx, db.CancelOrderByOutletParams{
			OutletID: outletID,
			ID:       orderID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.VoidPOSOrderOrItem: cancel order: %w", err)
		}
		if orderRow.TableSessionID != nil {
			remainingOrders, rErr := qtx.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
				OutletID:       outletID,
				TableSessionID: orderRow.TableSessionID,
			})
			if rErr == nil && len(remainingOrders) == 0 {
				if _, cErr := qtx.CloseTableSession(ctx, db.CloseTableSessionParams{
					OutletID: outletID,
					ID:       *orderRow.TableSessionID,
				}); cErr != nil && !errors.Is(cErr, pgx.ErrNoRows) {
					return nil, fmt.Errorf("order.VoidPOSOrderOrItem: close session: %w", cErr)
				}
			}
		}
	}

	if _, err := qtx.CreateVoidAudit(ctx, db.CreateVoidAuditParams{
		OutletID:              outletID,
		OrderID:               orderID,
		OrderItemID:           auditedItemID,
		ActionType:            in.ActionType,
		AmountIdr:             voidedAmountIDR,
		Reason:                strings.TrimSpace(in.Reason),
		RequestedByUserID:     requestedByUserID,
		AuthorizedByManagerID: *authorizedManagerID,
	}); err != nil {
		return nil, fmt.Errorf("order.VoidPOSOrderOrItem: create audit: %w", err)
	}

	detail, err := s.loadOrderDetail(ctx, qtx, outletID, orderRow)
	if err != nil {
		return nil, fmt.Errorf("order.VoidPOSOrderOrItem: load detail: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.VoidPOSOrderOrItem: commit tx: %w", err)
	}

	if s.catalogSvc != nil {
		s.catalogSvc.InvalidateCache(ctx, outletID)
	}
	return detail, nil
}

// SyncOfflineCashOrders deduplicates and persists offline POS cash orders from IndexedDB.
func (s *Service) SyncOfflineCashOrders(
	ctx context.Context,
	outletID, cashierUserID uuid.UUID,
	in SyncOfflineOrdersInput,
) ([]SyncOfflineOrderEntry, error) {
	outletRow, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.SyncOfflineCashOrders: lookup outlet: %w", err)
	}
	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.SyncOfflineCashOrders: load settings: %w", err)
	}

	results := make([]SyncOfflineOrderEntry, 0, len(in.Orders))

	for _, item := range in.Orders {
		entry, err := s.syncSingleOfflineOrder(ctx, outletRow, settingsCfg, cashierUserID, item)
		if err != nil {
			results = append(results, SyncOfflineOrderEntry{
				OfflineClientID: item.OfflineClientID,
				Error:           err.Error(),
			})
			continue
		}
		results = append(results, entry)
	}
	return results, nil
}

func (s *Service) syncSingleOfflineOrder(
	ctx context.Context,
	outletRow db.Outlet,
	settingsCfg outlet.SettingsConfig,
	cashierUserID uuid.UUID,
	in OfflineCashOrderItem,
) (SyncOfflineOrderEntry, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.syncSingleOfflineOrder: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	// Deduplicate by (outlet_id, offline_client_id).
	if existing, err := qtx.GetOrderByOfflineClientID(ctx, db.GetOrderByOfflineClientIDParams{
		OutletID:        outletRow.ID,
		OfflineClientID: pgtype.Text{String: in.OfflineClientID, Valid: true},
	}); err == nil {
		detail, dErr := s.loadOrderDetail(ctx, qtx, outletRow.ID, existing)
		if dErr != nil {
			return SyncOfflineOrderEntry{}, fmt.Errorf("load existing offline order: %w", dErr)
		}
		return SyncOfflineOrderEntry{
			OfflineClientID: in.OfflineClientID,
			AlreadySynced:   true,
			Order:           detail,
		}, nil
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return SyncOfflineOrderEntry{}, fmt.Errorf("check offline client id: %w", err)
	}

	prepared, subtotalIDR, anyTrackedStock, err := prepareAndDecrementItemsTx(ctx, qtx, outletRow.ID, in.Items)
	if err != nil {
		return SyncOfflineOrderEntry{}, err
	}

	totals := money.CalculateOrderTotals(money.OrderCalcInput{
		SubtotalIDR:      subtotalIDR,
		ServiceChargeBPS: settingsCfg.ServiceChargeBPS,
		TaxPB1BPS:        settingsCfg.TaxPB1BPS,
		TaxInclusive:     settingsCfg.TaxInclusive,
		RoundingUnit:     settingsCfg.RoundingUnit,
	})

	loc, locErr := time.LoadLocation(outletRow.Timezone)
	if locErr != nil {
		loc = time.FixedZone("WIB", 7*3600)
	}
	nowLocal := time.Now().In(loc)
	businessDate := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 0, 0, 0, 0, time.UTC)

	queueNumber, err := qtx.NextOutletQueueNumber(ctx, db.NextOutletQueueNumberParams{
		OutletID:     outletRow.ID,
		BusinessDate: businessDate,
	})
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("next queue number: %w", err)
	}
	orderNumber, err := generateOrderNumber(nowLocal, queueNumber)
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("generate order number: %w", err)
	}

	var activeShiftID *uuid.UUID
	if sh, shErr := qtx.GetActiveShiftByCashierAndOutlet(ctx, db.GetActiveShiftByCashierAndOutletParams{
		OutletID:      outletRow.ID,
		CashierUserID: cashierUserID,
	}); shErr == nil {
		sid := sh.ID
		activeShiftID = &sid
	}

	normalizedPhone := ""
	if norm, ok := validator.NormalizeIndonesianPhone(in.CustomerPhone); ok {
		normalizedPhone = norm
	}

	uid := cashierUserID
	orderRow, err := qtx.CreateOrder(ctx, db.CreateOrderParams{
		OutletID:         outletRow.ID,
		OrderNumber:      orderNumber,
		QueueNumber:      queueNumber,
		OrderChannel:     in.OrderChannel,
		BillingMode:      "PAY_FIRST",
		Status:           "IN_PROGRESS",
		PaymentStatus:    "PAID",
		ShiftID:          activeShiftID,
		CustomerName:     strings.TrimSpace(in.CustomerName),
		CustomerPhone:    normalizedPhone,
		SubtotalIdr:      totals.SubtotalIDR,
		ServiceChargeIdr: totals.ServiceChargeIDR,
		TaxPb1Idr:        totals.TaxPB1IDR,
		RoundingIdr:      totals.RoundingIDR,
		GrandTotalIdr:    totals.GrandTotalIDR,
		PaidTotalIdr:     totals.GrandTotalIDR,
		OfflineClientID:  pgtype.Text{String: in.OfflineClientID, Valid: true},
		CreatedByUserID:  &uid,
	})
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("create offline order: %w", err)
	}

	insertedItems, err := insertPreparedItemsTx(ctx, qtx, outletRow.ID, orderRow.ID, 1, prepared)
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("insert offline items: %w", err)
	}

	received := in.CashReceivedIDR
	if received < totals.GrandTotalIDR {
		received = totals.GrandTotalIDR
	}
	payRow, err := qtx.CreatePayment(ctx, db.CreatePaymentParams{
		OutletID:        outletRow.ID,
		OrderID:         orderRow.ID,
		ShiftID:         activeShiftID,
		Method:          "CASH",
		Provider:        "MANUAL",
		Status:          "PAID",
		AmountIdr:       totals.GrandTotalIDR,
		CashReceivedIdr: pgtype.Int8{Int64: received, Valid: true},
		CashChangeIdr:   pgtype.Int8{Int64: received - totals.GrandTotalIDR, Valid: true},
		ManualRefNumber: "OFFLINE-SYNC",
	})
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("create offline cash payment: %w", err)
	}

	if settingsCfg.FoodcourtRules.Enabled || settingsCfg.OperationMode == "FOODCOURT_MULTI_TENANT" {
		if err := foodcourt.RecordOrderLedgersTx(
			ctx, qtx, outletRow.ID, orderRow, payRow.ID, settingsCfg.FoodcourtRules.DefaultCommissionBPS,
		); err != nil {
			return SyncOfflineOrderEntry{}, fmt.Errorf("record foodcourt ledger: %w", err)
		}
	}

	tickets, err := createKitchenTicketsForItemsTx(ctx, qtx, orderRow, insertedItems, 1)
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("dispatch tickets: %w", err)
	}
	ticketCards, err := kitchen.BuildTicketCardsForOrder(ctx, qtx, orderRow, tickets)
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("build ticket cards: %w", err)
	}

	detail, err := s.loadOrderDetail(ctx, qtx, outletRow.ID, orderRow)
	if err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("load detail: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return SyncOfflineOrderEntry{}, fmt.Errorf("commit tx: %w", err)
	}

	if anyTrackedStock && s.catalogSvc != nil {
		s.catalogSvc.InvalidateCache(ctx, outletRow.ID)
	}
	if len(ticketCards) > 0 {
		s.broadcastCreatedTickets(outletRow.ID, ticketCards)
	}

	return SyncOfflineOrderEntry{
		OfflineClientID: in.OfflineClientID,
		AlreadySynced:   false,
		Order:           detail,
	}, nil
}

// ReprintPOSOrder re-enqueues a RECEIPT or OPEN_BILL_CHECK print job and dispatches to Print Agent.
func (s *Service) ReprintPOSOrder(ctx context.Context, outletID, orderID uuid.UUID) error {
	if s.printingSvc == nil {
		return nil
	}
	orderRow, err := s.queries.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return fmt.Errorf("order.ReprintPOSOrder: lookup order: %w", err)
	}
	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return fmt.Errorf("order.ReprintPOSOrder: load settings: %w", err)
	}
	if err := s.printingSvc.EnqueuePaidOrderJobsTx(ctx, s.queries, orderRow, settingsCfg.ReceiptFooterText, nil); err != nil {
		return fmt.Errorf("order.ReprintPOSOrder: enqueue print: %w", err)
	}
	go s.printingSvc.DispatchPendingForOutlet(context.Background(), outletID)
	return nil
}

// ListVoidAudits returns void/discount authorization audit logs for Back-Office Admin.
func (s *Service) ListVoidAudits(ctx context.Context, outletID uuid.UUID) ([]db.ListVoidAuditsByOutletRow, error) {
	rows, err := s.queries.ListVoidAuditsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.ListVoidAudits: %w", err)
	}
	return rows, nil
}

// ============================================================================
// Shared Transactional Helpers
// ============================================================================

type preparedCheckoutItem struct {
	product          db.Product
	quantity         int32
	weightGrams      int32
	weightConfirmed  bool
	notes            string
	modifierTotalIDR int64
	lineTotalIDR     int64
	modifiers        []db.GetModifiersByIDsRow
}

func prepareAndDecrementItemsTx(
	ctx context.Context,
	qtx *db.Queries,
	outletID uuid.UUID,
	items []CheckoutItemInput,
) ([]preparedCheckoutItem, int64, bool, error) {
	productIDSet := make(map[uuid.UUID]struct{}, len(items))
	modifierIDSet := make(map[uuid.UUID]struct{})
	qtyByProduct := make(map[uuid.UUID]int32, len(items))

	for _, item := range items {
		productIDSet[item.ProductID] = struct{}{}
		qtyByProduct[item.ProductID] += item.Quantity
		for _, mid := range item.ModifierIDs {
			modifierIDSet[mid] = struct{}{}
		}
	}

	productIDs := make([]uuid.UUID, 0, len(productIDSet))
	for pid := range productIDSet {
		productIDs = append(productIDs, pid)
	}
	sort.Slice(productIDs, func(i, j int) bool {
		return productIDs[i].String() < productIDs[j].String()
	})

	products, err := qtx.GetProductsByIDs(ctx, db.GetProductsByIDsParams{
		OutletID: outletID,
		Ids:      productIDs,
	})
	if err != nil {
		return nil, 0, false, fmt.Errorf("prepareAndDecrementItemsTx: load products: %w", err)
	}
	productMap := make(map[uuid.UUID]db.Product, len(products))
	for _, p := range products {
		productMap[p.ID] = p
	}
	for _, pid := range productIDs {
		if _, ok := productMap[pid]; !ok {
			return nil, 0, false, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Produk tidak ditemukan di outlet ini.", map[string]any{"product_id": pid.String()}, nil)
		}
	}

	modifierMap := make(map[uuid.UUID]db.GetModifiersByIDsRow, len(modifierIDSet))
	if len(modifierIDSet) > 0 {
		modIDs := make([]uuid.UUID, 0, len(modifierIDSet))
		for mid := range modifierIDSet {
			modIDs = append(modIDs, mid)
		}
		modRows, err := qtx.GetModifiersByIDs(ctx, db.GetModifiersByIDsParams{
			OutletID: outletID,
			Ids:      modIDs,
		})
		if err != nil {
			return nil, 0, false, fmt.Errorf("prepareAndDecrementItemsTx: load modifiers: %w", err)
		}
		for _, mr := range modRows {
			modifierMap[mr.ID] = mr
		}
	}

	prepared := make([]preparedCheckoutItem, 0, len(items))
	var subtotalIDR int64

	for _, item := range items {
		prod := productMap[item.ProductID]
		seenMods := make(map[uuid.UUID]struct{}, len(item.ModifierIDs))
		selectedMods := make([]db.GetModifiersByIDsRow, 0, len(item.ModifierIDs))
		var modDeltaSum int64

		for _, mid := range item.ModifierIDs {
			if _, dup := seenMods[mid]; dup {
				continue
			}
			seenMods[mid] = struct{}{}
			mr, ok := modifierMap[mid]
			if !ok {
				return nil, 0, false, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Modifier tidak valid atau sedang habis.", nil, nil)
			}
			modDeltaSum += mr.PriceDeltaIdr
			selectedMods = append(selectedMods, mr)
		}

		weightGrams, weightConfirmed, wErr := resolveItemWeight(prod, item, true)
		if wErr != nil {
			return nil, 0, false, wErr
		}
		lineTotal := money.CalculateItemLineTotalIDR(prod.PricingUnit, prod.PriceIdr, modDeltaSum, item.Quantity, weightGrams)
		subtotalIDR += lineTotal

		prepared = append(prepared, preparedCheckoutItem{
			product:          prod,
			quantity:         item.Quantity,
			weightGrams:      weightGrams,
			weightConfirmed:  weightConfirmed,
			notes:            strings.TrimSpace(item.Notes),
			modifierTotalIDR: modDeltaSum,
			lineTotalIDR:     lineTotal,
			modifiers:        selectedMods,
		})
	}

	anyTrackedStock := false
	for _, pid := range productIDs {
		prod := productMap[pid]
		qty := qtyByProduct[pid]
		if prod.TrackStock {
			anyTrackedStock = true
		}
		if _, err := qtx.DecrementProductStockAtomic(ctx, db.DecrementProductStockAtomicParams{
			OutletID:  outletID,
			ProductID: pid,
			Qty:       qty,
		}); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, 0, false, response.NewAppError(
					http.StatusConflict,
					"OUT_OF_STOCK",
					fmt.Sprintf("Stok '%s' tidak mencukupi atau sedang habis.", prod.Name),
					map[string]any{"product_id": prod.ID.String()},
					err,
				)
			}
			return nil, 0, false, fmt.Errorf("prepareAndDecrementItemsTx: decrement stock %s: %w", pid, err)
		}
	}

	return prepared, subtotalIDR, anyTrackedStock, nil
}

func insertPreparedItemsTx(
	ctx context.Context,
	qtx *db.Queries,
	outletID, orderID uuid.UUID,
	batchNo int16,
	prepared []preparedCheckoutItem,
) ([]db.OrderItem, error) {
	inserted := make([]db.OrderItem, 0, len(prepared))
	for _, pi := range prepared {
		oiRow, err := qtx.CreateOrderItem(ctx, db.CreateOrderItemParams{
			OutletID:            outletID,
			OrderID:             orderID,
			ProductID:           pi.product.ID,
			StationID:           pi.product.StationID,
			VendorID:            pi.product.VendorID,
			BatchNo:             batchNo,
			ProductNameSnapshot: pi.product.Name,
			UnitPriceIdr:        pi.product.PriceIdr,
			ModifierTotalIdr:    pi.modifierTotalIDR,
			Quantity:            pi.quantity,
			LineTotalIdr:        pi.lineTotalIDR,
			Notes:               pi.notes,
			PricingUnitSnapshot: pi.product.PricingUnit,
			WeightGrams:         pi.weightGrams,
			WeightConfirmed:     pi.weightConfirmed,
		})
		if err != nil {
			return nil, fmt.Errorf("create order item: %w", err)
		}
		for _, mr := range pi.modifiers {
			if _, err := qtx.CreateOrderItemModifier(ctx, db.CreateOrderItemModifierParams{
				OutletID:                  outletID,
				OrderItemID:               oiRow.ID,
				ModifierID:                mr.ID,
				ModifierGroupNameSnapshot: mr.GroupName,
				ModifierNameSnapshot:      mr.Name,
				PriceDeltaIdr:             mr.PriceDeltaIdr,
			}); err != nil {
				return nil, fmt.Errorf("create order item modifier: %w", err)
			}
		}
		inserted = append(inserted, oiRow)
	}
	return inserted, nil
}

func recalculateOrderTotalsTx(
	ctx context.Context,
	qtx *db.Queries,
	orderRow db.Order,
	settingsCfg outlet.SettingsConfig,
) (db.Order, error) {
	items, err := qtx.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return db.Order{}, fmt.Errorf("recalculateOrderTotalsTx: list items: %w", err)
	}
	var subtotal int64
	for _, it := range items {
		if it.Status == "ACTIVE" {
			subtotal += it.LineTotalIdr
		}
	}
	totals := money.CalculateOrderTotals(money.OrderCalcInput{
		SubtotalIDR:      subtotal,
		DiscountIDR:      orderRow.DiscountIdr,
		ServiceChargeBPS: settingsCfg.ServiceChargeBPS,
		TaxPB1BPS:        settingsCfg.TaxPB1BPS,
		TaxInclusive:     settingsCfg.TaxInclusive,
		RoundingUnit:     settingsCfg.RoundingUnit,
	})
	updated, err := qtx.UpdateOrderTotals(ctx, db.UpdateOrderTotalsParams{
		OutletID:         orderRow.OutletID,
		ID:               orderRow.ID,
		SubtotalIdr:      totals.SubtotalIDR,
		DiscountIdr:      totals.DiscountIDR,
		ServiceChargeIdr: totals.ServiceChargeIDR,
		TaxPb1Idr:        totals.TaxPB1IDR,
		RoundingIdr:      totals.RoundingIDR,
		GrandTotalIdr:    totals.GrandTotalIDR,
	})
	if err != nil {
		return db.Order{}, fmt.Errorf("recalculateOrderTotalsTx: update order: %w", err)
	}
	return updated, nil
}

func createKitchenTicketsForItemsTx(
	ctx context.Context,
	qtx *db.Queries,
	orderRow db.Order,
	items []db.OrderItem,
	batchNo int16,
) ([]db.KitchenTicket, error) {
	if len(items) == 0 {
		return nil, nil
	}

	tableLabel := "Takeaway / Pickup"
	if orderRow.TableID != nil {
		if tbl, tblErr := qtx.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
			OutletID: orderRow.OutletID,
			ID:       *orderRow.TableID,
		}); tblErr == nil {
			tableLabel = tbl.Label
		}
	}

	var fallbackStationID *uuid.UUID
	stations, err := qtx.ListKitchenStationsByOutlet(ctx, orderRow.OutletID)
	if err == nil && len(stations) > 0 {
		sid := stations[0].ID
		fallbackStationID = &sid
	}

	grouped := make(map[uuid.UUID][]db.OrderItem)
	stationOrder := make([]uuid.UUID, 0)
	for _, item := range items {
		if item.Status != "ACTIVE" {
			continue
		}
		sid := item.StationID
		if sid == nil {
			sid = fallbackStationID
		}
		if sid == nil {
			continue
		}
		if _, exists := grouped[*sid]; !exists {
			stationOrder = append(stationOrder, *sid)
		}
		grouped[*sid] = append(grouped[*sid], item)
	}

	created := make([]db.KitchenTicket, 0, len(stationOrder))
	for _, sid := range stationOrder {
		stationItems := grouped[sid]
		seqID, err := qtx.NextOutletEventSequence(ctx, orderRow.OutletID)
		if err != nil {
			return nil, fmt.Errorf("next event sequence: %w", err)
		}
		ticket, err := qtx.CreateKitchenTicket(ctx, db.CreateKitchenTicketParams{
			OutletID:    orderRow.OutletID,
			OrderID:     orderRow.ID,
			StationID:   sid,
			VendorID:    stationItems[0].VendorID,
			BatchNo:     batchNo,
			QueueNumber: orderRow.QueueNumber,
			TableLabel:  tableLabel,
			Status:      "QUEUED",
			SequenceID:  seqID,
		})
		if err != nil {
			return nil, fmt.Errorf("create kitchen ticket: %w", err)
		}
		for _, item := range stationItems {
			if err := qtx.CreateKitchenTicketItem(ctx, db.CreateKitchenTicketItemParams{
				OutletID:        orderRow.OutletID,
				KitchenTicketID: ticket.ID,
				OrderItemID:     item.ID,
			}); err != nil {
				return nil, fmt.Errorf("create kitchen ticket item: %w", err)
			}
		}
		created = append(created, ticket)
	}
	return created, nil
}

func replayIdempotencyTx(
	ctx context.Context,
	qtx *db.Queries,
	outletID uuid.UUID,
	cleanKey, reqHash string,
) (*CheckoutOutcome, error) {
	existing, err := qtx.GetIdempotencyKey(ctx, db.GetIdempotencyKeyParams{
		OutletID: outletID,
		Key:      cleanKey,
	})
	if err != nil {
		return nil, fmt.Errorf("replayIdempotencyTx: lookup: %w", err)
	}
	if existing.RequestHash != reqHash {
		return nil, response.NewAppError(http.StatusConflict, "IDEMPOTENCY_PAYLOAD_MISMATCH", "Idempotency-Key yang sama digunakan untuk payload berbeda.", nil, nil)
	}
	if existing.Status == "IN_PROGRESS" {
		return nil, response.NewAppError(http.StatusConflict, "IDEMPOTENCY_IN_PROGRESS", "Permintaan sedang diproses.", nil, nil)
	}
	statusCode := http.StatusCreated
	if existing.ResponseStatusCode.Valid {
		statusCode = int(existing.ResponseStatusCode.Int32)
	}
	return &CheckoutOutcome{
		StatusCode:   statusCode,
		Replayed:     true,
		ReplayedBody: existing.ResponseBody,
	}, nil
}

func (s *Service) broadcastCreatedTickets(outletID uuid.UUID, cards []kitchen.TicketCardView) {
	if s.hub == nil {
		return
	}
	now := time.Now().UTC()
	for _, card := range cards {
		sid := card.StationID
		s.hub.BroadcastOutlet(outletID, &sid, ws.Event{
			Type:       ws.EventKDSTicketCreated,
			OutletID:   outletID,
			SequenceID: card.SequenceID,
			Timestamp:  now,
			Payload:    card,
		})
	}
}

func (s *Service) loadOrderDetail(
	ctx context.Context,
	q db.Querier,
	outletID uuid.UUID,
	orderRow db.Order,
) (*OrderDetailView, error) {
	items, err := q.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: outletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("list items: %w", err)
	}
	itemMods, err := q.ListOrderItemModifiersByOrder(ctx, db.ListOrderItemModifiersByOrderParams{
		OutletID: outletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("list item modifiers: %w", err)
	}
	modsByItem := make(map[uuid.UUID][]OrderItemModifierView)
	for _, m := range itemMods {
		modsByItem[m.OrderItemID] = append(modsByItem[m.OrderItemID], OrderItemModifierView{
			ID:                m.ID,
			ModifierID:        m.ModifierID,
			ModifierGroupName: m.ModifierGroupNameSnapshot,
			ModifierName:      m.ModifierNameSnapshot,
			PriceDeltaIDR:     m.PriceDeltaIdr,
		})
	}

	itemViews := make([]OrderItemView, 0, len(items))
	for _, it := range items {
		mList := modsByItem[it.ID]
		if mList == nil {
			mList = []OrderItemModifierView{}
		}
		itemViews = append(itemViews, OrderItemView{
			ID:               it.ID,
			ProductID:        it.ProductID,
			ProductName:      it.ProductNameSnapshot,
			BatchNo:          it.BatchNo,
			PricingUnit:      it.PricingUnitSnapshot,
			WeightGrams:      it.WeightGrams,
			WeightConfirmed:  it.WeightConfirmed,
			UnitPriceIDR:     it.UnitPriceIdr,
			ModifierTotalIDR: it.ModifierTotalIdr,
			Quantity:         it.Quantity,
			LineTotalIDR:     it.LineTotalIdr,
			Notes:            it.Notes,
			Status:           it.Status,
			ServedAt:         it.ServedAt,
			Modifiers:        mList,
		})
	}

	payments, err := q.ListPaymentsByOrder(ctx, db.ListPaymentsByOrderParams{
		OutletID: outletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("list payments: %w", err)
	}
	latestPayment := selectPrimaryPaymentView(payments, orderRow.PaymentStatus)

	tickets, err := q.ListKitchenTicketsByOrder(ctx, db.ListKitchenTicketsByOrderParams{
		OutletID: outletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("list tickets: %w", err)
	}
	ticketViews := make([]KitchenTicketView, 0, len(tickets))
	for _, tk := range tickets {
		ticketViews = append(ticketViews, KitchenTicketView{
			ID:          tk.ID,
			StationID:   tk.StationID,
			StationName: tk.StationName,
			StationCode: tk.StationCode,
			Status:      tk.Status,
			SequenceID:  tk.SequenceID,
			QueuedAt:    tk.QueuedAt,
			ReadyAt:     tk.ReadyAt,
		})
	}

	tableLabel := ""
	if orderRow.TableID != nil {
		if tbl, tblErr := q.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
			OutletID: outletID,
			ID:       *orderRow.TableID,
		}); tblErr == nil {
			tableLabel = tbl.Label
		}
	}

	return &OrderDetailView{
		ID:               orderRow.ID,
		OutletID:         orderRow.OutletID,
		OrderNumber:      orderRow.OrderNumber,
		QueueNumber:      orderRow.QueueNumber,
		OrderChannel:     orderRow.OrderChannel,
		BillingMode:      orderRow.BillingMode,
		Status:           orderRow.Status,
		PaymentStatus:    orderRow.PaymentStatus,
		TableLabel:       tableLabel,
		CustomerName:     orderRow.CustomerName,
		CustomerPhone:    orderRow.CustomerPhone,
		PickupETAAt:      orderRow.PickupEtaAt,
		SubtotalIDR:      orderRow.SubtotalIdr,
		DiscountIDR:      orderRow.DiscountIdr,
		ServiceChargeIDR: orderRow.ServiceChargeIdr,
		TaxPB1IDR:        orderRow.TaxPb1Idr,
		RoundingIDR:      orderRow.RoundingIdr,
		GrandTotalIDR:    orderRow.GrandTotalIdr,
		PaidTotalIDR:     orderRow.PaidTotalIdr,
		CreatedAt:        orderRow.CreatedAt,
		PaidAt:           orderRow.PaidAt,
		Items:            itemViews,
		Payment:          latestPayment,
		KitchenTickets:   ticketViews,
	}, nil
}

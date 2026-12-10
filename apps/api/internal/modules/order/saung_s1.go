package order

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
	"qsr-o2o/api/internal/ws"
)

// UpdateTableSessionDepositInput records or updates Reservation DP & notes on an open table session.
type UpdateTableSessionDepositInput struct {
	DownPaymentIDR int64  `json:"down_payment_idr" validate:"gte=0"`
	GuestNotes     string `json:"guest_notes" validate:"max=250"`
}

// CreatePublicTableCallInput lets a guest at a Saung summon staff / request bill / request utensils.
type CreatePublicTableCallInput struct {
	TableToken   string `json:"table_token" validate:"max=120"`
	SessionToken string `json:"session_token" validate:"max=120"`
	CallType     string `json:"call_type" validate:"required,oneof=CALL_WAITER REQUEST_BILL CUTLERY_REFILL CLEAR_TABLE"`
	Note         string `json:"note" validate:"max=160"`
}

// PayPublicTableBillQRISInput allows a Saung Open Bill guest to pay their running bill via QRIS directly from the table.
type PayPublicTableBillQRISInput struct {
	TableToken   string     `json:"table_token" validate:"max=120"`
	SessionToken string     `json:"session_token" validate:"max=120"`
	OrderID      *uuid.UUID `json:"order_id"`
}

// PrintProformaResult reports queued proforma bill status and anti-fraud print count.
type PrintProformaResult struct {
	Queued     bool  `json:"queued"`
	PrintCount int32 `json:"print_count"`
}

// TableServiceCallView represents a real-time Saung service bell request.
type TableServiceCallView struct {
	ID             uuid.UUID  `json:"id"`
	OutletID       uuid.UUID  `json:"outlet_id"`
	TableID        uuid.UUID  `json:"table_id"`
	TableSessionID *uuid.UUID `json:"table_session_id,omitempty"`
	TableLabel     string     `json:"table_label"`
	CallType       string     `json:"call_type"`
	Note           string     `json:"note"`
	Status         string     `json:"status"`
	CreatedAt      time.Time  `json:"created_at"`
	ResolvedAt     *time.Time `json:"resolved_at,omitempty"`
}

func toTableServiceCallView(row db.TableServiceCall) TableServiceCallView {
	return TableServiceCallView{
		ID:             row.ID,
		OutletID:       row.OutletID,
		TableID:        row.TableID,
		TableSessionID: row.TableSessionID,
		TableLabel:     row.TableLabel,
		CallType:       row.CallType,
		Note:           row.Note,
		Status:         row.Status,
		CreatedAt:      row.CreatedAt,
		ResolvedAt:     row.ResolvedAt,
	}
}

// MarkTableClean transitions a Saung / dining table from NEEDS_CLEANING back to CLEAN.
func (s *Service) MarkTableClean(ctx context.Context, outletID, tableID uuid.UUID) (db.DiningTable, error) {
	tbl, err := s.queries.SetDiningTableCleaningStatus(ctx, db.SetDiningTableCleaningStatusParams{
		OutletID:       outletID,
		ID:             tableID,
		CleaningStatus: "CLEAN",
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.DiningTable{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Meja / saung tidak ditemukan.", nil, err)
		}
		return db.DiningTable{}, fmt.Errorf("order.MarkTableClean: %w", err)
	}
	return tbl, nil
}

// CancelTableSession cancels an empty mistakenly-opened table session so the Saung is freed immediately.
func (s *Service) CancelTableSession(ctx context.Context, outletID, sessionID, actorUserID uuid.UUID) (db.TableSession, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.TableSession{}, fmt.Errorf("order.CancelTableSession: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.CancelTableSession: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	sess, err := qtx.GetTableSessionByIDAndOutlet(ctx, db.GetTableSessionByIDAndOutletParams{
		OutletID: outletID,
		ID:       sessionID,
	})
	if err != nil || sess.Status != "OPEN" {
		return db.TableSession{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Sesi meja aktif tidak ditemukan.", nil, err)
	}

	sid := sess.ID
	activeOrders, err := qtx.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
		OutletID:       outletID,
		TableSessionID: &sid,
	})
	if err != nil {
		return db.TableSession{}, fmt.Errorf("order.CancelTableSession: list session orders: %w", err)
	}
	if len(activeOrders) > 0 {
		return db.TableSession{}, response.NewAppError(
			http.StatusConflict,
			"SESSION_HAS_ACTIVE_ORDERS",
			"Sesi saung sudah memiliki pesanan aktif. Selesaikan pembayaran atau lakukan Void dengan PIN Manajer terlebih dahulu.",
			nil,
			nil,
		)
	}

	cancelled, err := qtx.CancelTableSession(ctx, db.CancelTableSessionParams{
		OutletID: outletID,
		ID:       sessionID,
	})
	if err != nil {
		return db.TableSession{}, fmt.Errorf("order.CancelTableSession: cancel: %w", err)
	}

	if _, err := qtx.SetDiningTableCleaningStatus(ctx, db.SetDiningTableCleaningStatusParams{
		OutletID:       outletID,
		ID:             sess.TableID,
		CleaningStatus: "CLEAN",
	}); err != nil {
		return db.TableSession{}, fmt.Errorf("order.CancelTableSession: reset cleaning status: %w", err)
	}

	uid := actorUserID
	if err := qtx.ResolveAllTableServiceCallsByTable(ctx, db.ResolveAllTableServiceCallsByTableParams{
		OutletID:         outletID,
		TableID:          sess.TableID,
		ResolvedByUserID: &uid,
	}); err != nil {
		return db.TableSession{}, fmt.Errorf("order.CancelTableSession: resolve table calls: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return db.TableSession{}, fmt.Errorf("order.CancelTableSession: commit: %w", err)
	}
	return cancelled, nil
}

// UpdateTableSessionDeposit stores Reservation Down Payment (DP) & guest notes on an active Saung session.
func (s *Service) UpdateTableSessionDeposit(
	ctx context.Context,
	outletID, sessionID uuid.UUID,
	in UpdateTableSessionDepositInput,
) (db.TableSession, error) {
	updated, err := s.queries.UpdateTableSessionDeposit(ctx, db.UpdateTableSessionDepositParams{
		OutletID:       outletID,
		ID:             sessionID,
		DownPaymentIdr: in.DownPaymentIDR,
		GuestNotes:     strings.TrimSpace(in.GuestNotes),
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.TableSession{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Sesi meja aktif tidak ditemukan.", nil, err)
		}
		return db.TableSession{}, fmt.Errorf("order.UpdateTableSessionDeposit: %w", err)
	}
	return updated, nil
}

// PrintProformaBill increments anti-fraud counter and queues a watermarked Nota Sementara (PROFORMA_BILL).
func (s *Service) PrintProformaBill(ctx context.Context, outletID, orderID uuid.UUID) (*PrintProformaResult, error) {
	orderRow, err := s.queries.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.PrintProformaBill: lookup order: %w", err)
	}

	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.PrintProformaBill: load settings: %w", err)
	}

	var unappliedDP int64
	if orderRow.TableSessionID != nil {
		if sess, sErr := s.queries.GetTableSessionByIDAndOutlet(ctx, db.GetTableSessionByIDAndOutletParams{
			OutletID: outletID,
			ID:       *orderRow.TableSessionID,
		}); sErr == nil && sess.DownPaymentIdr > sess.DpAppliedIdr {
			unappliedDP = sess.DownPaymentIdr - sess.DpAppliedIdr
		}
	}

	printCount, err := s.queries.IncrementOrderPrebillPrintCount(ctx, db.IncrementOrderPrebillPrintCountParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		return nil, fmt.Errorf("order.PrintProformaBill: increment counter: %w", err)
	}

	if s.printingSvc != nil {
		if err := s.printingSvc.EnqueueProformaBill(
			ctx,
			orderRow,
			settingsCfg.EffectiveTaxLabel(),
			settingsCfg.ReceiptFooterText,
			unappliedDP,
			printCount,
		); err != nil {
			return nil, err
		}
	}

	return &PrintProformaResult{
		Queued:     true,
		PrintCount: printCount,
	}, nil
}

// PrintCheckerSlip manually prints a consolidated runner/expediter tray checklist for an order.
func (s *Service) PrintCheckerSlip(ctx context.Context, outletID, orderID uuid.UUID, batchNo int16) error {
	orderRow, err := s.queries.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletID,
		ID:       orderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Order tidak ditemukan.", nil, err)
		}
		return fmt.Errorf("order.PrintCheckerSlip: lookup order: %w", err)
	}
	if s.printingSvc == nil {
		return nil
	}
	return s.printingSvc.EnqueueCheckerSlip(ctx, orderRow, batchNo)
}

// CreatePublicTableCall lets guests at a Saung summon staff, request bill, or request cutlery/sambal.
func (s *Service) CreatePublicTableCall(
	ctx context.Context,
	slug string,
	in CreatePublicTableCallInput,
) (*TableServiceCallView, error) {
	o, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.CreatePublicTableCall: lookup outlet: %w", err)
	}

	var tableRow db.DiningTable
	var hasTable bool
	var sessionID *uuid.UUID

	if tok := strings.TrimSpace(in.SessionToken); tok != "" {
		sess, sErr := s.queries.GetActiveTableSessionByToken(ctx, db.GetActiveTableSessionByTokenParams{
			OutletID:     o.ID,
			SessionToken: tok,
		})
		if sErr == nil {
			sid := sess.ID
			sessionID = &sid
			tbl, tErr := s.queries.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
				OutletID: o.ID,
				ID:       sess.TableID,
			})
			if tErr == nil {
				tableRow = tbl
				hasTable = true
			}
		} else if !errors.Is(sErr, pgx.ErrNoRows) {
			return nil, fmt.Errorf("order.CreatePublicTableCall: lookup session: %w", sErr)
		}
	}

	if !hasTable {
		if tok := strings.TrimSpace(in.TableToken); tok != "" {
			tbl, tErr := s.queries.GetDiningTableByStaticToken(ctx, db.GetDiningTableByStaticTokenParams{
				OutletID:      o.ID,
				StaticQrToken: tok,
			})
			if tErr == nil {
				tableRow = tbl
				hasTable = true
				if sess, sErr := s.queries.GetOpenTableSessionByTableID(ctx, db.GetOpenTableSessionByTableIDParams{
					OutletID: o.ID,
					TableID:  tbl.ID,
				}); sErr == nil {
					sid := sess.ID
					sessionID = &sid
				}
			} else if !errors.Is(tErr, pgx.ErrNoRows) {
				return nil, fmt.Errorf("order.CreatePublicTableCall: lookup table: %w", tErr)
			}
		}
	}

	if !hasTable {
		return nil, response.NewAppError(http.StatusBadRequest, "TABLE_REQUIRED", "Scan QR meja/saung terlebih dahulu untuk memanggil pelayan.", nil, nil)
	}

	created, err := s.queries.CreateTableServiceCall(ctx, db.CreateTableServiceCallParams{
		OutletID:       o.ID,
		TableID:        tableRow.ID,
		TableSessionID: sessionID,
		TableLabel:     tableRow.Label,
		CallType:       in.CallType,
		Note:           strings.TrimSpace(in.Note),
	})
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicTableCall: insert call: %w", err)
	}

	view := toTableServiceCallView(created)
	if s.hub != nil {
		s.hub.BroadcastOutlet(o.ID, nil, ws.Event{
			Type:      ws.EventTableCallCreated,
			OutletID:  o.ID,
			Timestamp: time.Now().UTC(),
			Payload:   view,
		})
	}
	return &view, nil
}

// ListOpenTableCalls returns unresolved Saung service bell calls for POS / Waiter / KDS.
func (s *Service) ListOpenTableCalls(ctx context.Context, outletID uuid.UUID) ([]TableServiceCallView, error) {
	rows, err := s.queries.ListOpenTableServiceCallsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("order.ListOpenTableCalls: %w", err)
	}
	out := make([]TableServiceCallView, 0, len(rows))
	for _, r := range rows {
		out = append(out, toTableServiceCallView(r))
	}
	return out, nil
}

// ResolveTableCall marks a Saung service bell call as handled.
func (s *Service) ResolveTableCall(
	ctx context.Context,
	outletID, callID, actorUserID uuid.UUID,
) (*TableServiceCallView, error) {
	uid := actorUserID
	row, err := s.queries.ResolveTableServiceCall(ctx, db.ResolveTableServiceCallParams{
		OutletID:         outletID,
		ID:               callID,
		ResolvedByUserID: &uid,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Panggilan meja tidak ditemukan atau sudah diselesaikan.", nil, err)
		}
		return nil, fmt.Errorf("order.ResolveTableCall: %w", err)
	}
	view := toTableServiceCallView(row)
	if s.hub != nil {
		s.hub.BroadcastOutlet(outletID, nil, ws.Event{
			Type:      ws.EventTableCallResolved,
			OutletID:  outletID,
			Timestamp: time.Now().UTC(),
			Payload:   view,
		})
	}
	return &view, nil
}

// PayPublicTableBillQRIS generates a dynamic QRIS payment directly from the guest's Saung Table Bill
// so families do not have to queue at the front cashier counter.
func (s *Service) PayPublicTableBillQRIS(
	ctx context.Context,
	slug string,
	in PayPublicTableBillQRISInput,
) (*OrderDetailView, error) {
	o, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.PayPublicTableBillQRIS: lookup outlet: %w", err)
	}
	settingsCfg, err := s.outletSvc.GetSettings(ctx, o.ID)
	if err != nil {
		return nil, fmt.Errorf("order.PayPublicTableBillQRIS: load settings: %w", err)
	}

	// Resolve active table session.
	var sess db.TableSession
	var hasSess bool
	if tok := strings.TrimSpace(in.SessionToken); tok != "" {
		if found, sErr := s.queries.GetActiveTableSessionByToken(ctx, db.GetActiveTableSessionByTokenParams{
			OutletID:     o.ID,
			SessionToken: tok,
		}); sErr == nil {
			sess = found
			hasSess = true
		}
	}
	if !hasSess {
		if tok := strings.TrimSpace(in.TableToken); tok != "" {
			if tbl, tErr := s.queries.GetDiningTableByStaticToken(ctx, db.GetDiningTableByStaticTokenParams{
				OutletID:      o.ID,
				StaticQrToken: tok,
			}); tErr == nil {
				if found, sErr := s.queries.GetOpenTableSessionByTableID(ctx, db.GetOpenTableSessionByTableIDParams{
					OutletID: o.ID,
					TableID:  tbl.ID,
				}); sErr == nil {
					sess = found
					hasSess = true
				}
			}
		}
	}
	if !hasSess {
		return nil, response.NewAppError(http.StatusNotFound, "NO_ACTIVE_SESSION", "Tidak ditemukan sesi Open Bill aktif pada meja/saung ini.", nil, nil)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.PayPublicTableBillQRIS: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.PayPublicTableBillQRIS: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	sid := sess.ID
	orders, err := qtx.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
		OutletID:       o.ID,
		TableSessionID: &sid,
	})
	if err != nil {
		return nil, fmt.Errorf("order.PayPublicTableBillQRIS: list session orders: %w", err)
	}

	var target *db.Order
	for i := range orders {
		ord := orders[i]
		if ord.PaymentStatus == "PAID" {
			continue
		}
		if in.OrderID != nil {
			if ord.ID == *in.OrderID {
				ordCopy := ord
				target = &ordCopy
				break
			}
			continue
		}
		ordCopy := ord
		target = &ordCopy
		break
	}
	if target == nil {
		return nil, response.NewAppError(http.StatusConflict, "ALREADY_PAID", "Seluruh tagihan pada saung ini sudah lunas.", nil, nil)
	}

	// Automatically credit any unapplied Reservation DP on the session before generating QRIS for the remaining balance!
	remaining := target.GrandTotalIdr - target.PaidTotalIdr
	if sess.DownPaymentIdr > sess.DpAppliedIdr && remaining > 0 {
		availDP := sess.DownPaymentIdr - sess.DpAppliedIdr
		applyDP := availDP
		if applyDP > remaining {
			applyDP = remaining
		}
		if applyDP > 0 {
			if _, pErr := qtx.CreatePayment(ctx, db.CreatePaymentParams{
				OutletID:        o.ID,
				OrderID:         target.ID,
				Method:          "DEPOSIT_DP",
				Provider:        "MANUAL",
				Status:          "PAID",
				AmountIdr:       applyDP,
				ManualRefNumber: "DP-RESERVASI",
			}); pErr != nil {
				return nil, fmt.Errorf("order.PayPublicTableBillQRIS: apply DP: %w", pErr)
			}
			if _, dErr := qtx.IncrementTableSessionDPApplied(ctx, db.IncrementTableSessionDPAppliedParams{
				OutletID:   o.ID,
				ID:         sess.ID,
				DeltaDpIdr: applyDP,
			}); dErr != nil {
				return nil, fmt.Errorf("order.PayPublicTableBillQRIS: increment dp applied: %w", dErr)
			}
			newPaid := target.PaidTotalIdr + applyDP
			nextPayStatus := "PARTIALLY_PAID"
			nextOrdStatus := target.Status
			if newPaid >= target.GrandTotalIdr {
				nextPayStatus = "PAID"
				nextOrdStatus = "COMPLETED"
			}
			updatedOrd, uErr := qtx.RecordOrderPaymentProgress(ctx, db.RecordOrderPaymentProgressParams{
				OutletID:      o.ID,
				ID:            target.ID,
				PaidTotalIdr:  newPaid,
				PaymentStatus: nextPayStatus,
				Status:        nextOrdStatus,
			})
			if uErr != nil {
				return nil, fmt.Errorf("order.PayPublicTableBillQRIS: record DP progress: %w", uErr)
			}
			*target = updatedOrd
			remaining = target.GrandTotalIdr - target.PaidTotalIdr
		}
	}

	if remaining <= 0 {
		// DP covered 100% of the bill!
		detail, err := s.loadOrderDetail(ctx, qtx, o.ID, *target)
		if err != nil {
			return nil, fmt.Errorf("order.PayPublicTableBillQRIS: load detail: %w", err)
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, fmt.Errorf("order.PayPublicTableBillQRIS: commit DP settled: %w", err)
		}
		return detail, nil
	}

	// Reuse active unexpired PENDING QRIS for the exact same remaining amount if present.
	existingPayments, err := qtx.ListPaymentsByOrder(ctx, db.ListPaymentsByOrderParams{
		OutletID: o.ID,
		OrderID:  target.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("order.PayPublicTableBillQRIS: list payments: %w", err)
	}
	now := time.Now().UTC()
	hasValidPendingQRIS := false
	for _, p := range existingPayments {
		if p.Method == "QRIS_DYNAMIC" && p.Status == "PENDING" && p.AmountIdr == remaining && p.QrisString != "" {
			if p.QrisExpiresAt == nil || p.QrisExpiresAt.After(now.Add(30*time.Second)) {
				hasValidPendingQRIS = true
				break
			}
		}
	}

	if !hasValidPendingQRIS {
		chargeRes, err := s.paymentSvc.CreateDynamicQRISWithQuerier(ctx, qtx, o.ID, payment.QRISChargeRequest{
			OrderNumber:   target.OrderNumber,
			AmountIDR:     remaining,
			ExpiryMinutes: settingsCfg.QRISExpiryMinutes,
			MerchantName:  o.Name,
		})
		if err != nil {
			return nil, fmt.Errorf("order.PayPublicTableBillQRIS: create qris: %w", err)
		}
		exp := chargeRes.ExpiresAt
		if _, err := qtx.CreatePayment(ctx, db.CreatePaymentParams{
			OutletID:            o.ID,
			OrderID:             target.ID,
			Method:              "QRIS_DYNAMIC",
			Provider:            chargeRes.Provider,
			Status:              "PENDING",
			AmountIdr:           remaining,
			ExternalReferenceID: chargeRes.ExternalReferenceID,
			QrisString:          chargeRes.QRISString,
			QrisExpiresAt:       &exp,
		}); err != nil {
			return nil, fmt.Errorf("order.PayPublicTableBillQRIS: insert payment: %w", err)
		}
	}

	// Transition OPEN -> AWAITING_PAYMENT so OrderTrackerClient renders the QRIS frame immediately.
	if target.Status == "OPEN" {
		updatedOrd, uErr := qtx.RecordOrderPaymentProgress(ctx, db.RecordOrderPaymentProgressParams{
			OutletID:      o.ID,
			ID:            target.ID,
			PaidTotalIdr:  target.PaidTotalIdr,
			PaymentStatus: target.PaymentStatus,
			Status:        "AWAITING_PAYMENT",
		})
		if uErr != nil {
			return nil, fmt.Errorf("order.PayPublicTableBillQRIS: mark awaiting payment: %w", uErr)
		}
		*target = updatedOrd
	}

	detail, err := s.loadOrderDetail(ctx, qtx, o.ID, *target)
	if err != nil {
		return nil, fmt.Errorf("order.PayPublicTableBillQRIS: load detail: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.PayPublicTableBillQRIS: commit: %w", err)
	}
	return detail, nil
}

// ============================================================================
// HTTP Handlers (Saung / Lesehan Fase S1)
// ============================================================================

// MarkTableClean handles POST /api/v1/outlets/:outlet_id/pos/tables/:table_id/mark-clean.
func (h *Handler) MarkTableClean(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	tableID, err := uuid.Parse(chi.URLParam(r, "table_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format table_id tidak valid.", nil, err))
		return
	}
	tbl, err := h.svc.MarkTableClean(r.Context(), outletID, tableID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, tbl)
}

// CancelTableSession handles POST /api/v1/outlets/:outlet_id/pos/table-sessions/:session_id/cancel.
func (h *Handler) CancelTableSession(w http.ResponseWriter, r *http.Request) {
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
	sessionID, err := uuid.Parse(chi.URLParam(r, "session_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format session_id tidak valid.", nil, err))
		return
	}
	cancelled, err := h.svc.CancelTableSession(r.Context(), outletID, sessionID, claims.UserID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, cancelled)
}

// UpdateTableSessionDeposit handles PATCH /api/v1/outlets/:outlet_id/pos/table-sessions/:session_id/deposit.
func (h *Handler) UpdateTableSessionDeposit(w http.ResponseWriter, r *http.Request) {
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
	req, err := validator.DecodeAndValidate[UpdateTableSessionDepositInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	updated, err := h.svc.UpdateTableSessionDeposit(r.Context(), outletID, sessionID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated)
}

// PrintProformaBill handles POST /api/v1/outlets/:outlet_id/pos/orders/:order_id/print-proforma.
func (h *Handler) PrintProformaBill(w http.ResponseWriter, r *http.Request) {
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
	res, err := h.svc.PrintProformaBill(r.Context(), outletID, orderID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusAccepted, res)
}

// PrintCheckerSlip handles POST /api/v1/outlets/:outlet_id/pos/orders/:order_id/print-checker.
func (h *Handler) PrintCheckerSlip(w http.ResponseWriter, r *http.Request) {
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
	if err := h.svc.PrintCheckerSlip(r.Context(), outletID, orderID, 0); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusAccepted, map[string]bool{"queued": true})
}

// CreatePublicTableCall handles POST /api/v1/public/outlets/:slug/table-calls.
func (h *Handler) CreatePublicTableCall(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	req, err := validator.DecodeAndValidate[CreatePublicTableCallInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	res, err := h.svc.CreatePublicTableCall(r.Context(), slug, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, res)
}

// ListOpenTableCalls handles GET /api/v1/outlets/:outlet_id/pos/table-calls.
func (h *Handler) ListOpenTableCalls(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	calls, err := h.svc.ListOpenTableCalls(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, calls)
}

// ResolveTableCall handles POST /api/v1/outlets/:outlet_id/pos/table-calls/:call_id/resolve.
func (h *Handler) ResolveTableCall(w http.ResponseWriter, r *http.Request) {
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
	callID, err := uuid.Parse(chi.URLParam(r, "call_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format call_id tidak valid.", nil, err))
		return
	}
	res, err := h.svc.ResolveTableCall(r.Context(), outletID, callID, claims.UserID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

// PayPublicTableBillQRIS handles POST /api/v1/public/outlets/:slug/table-bill/pay-qris.
func (h *Handler) PayPublicTableBillQRIS(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	req, err := validator.DecodeAndValidate[PayPublicTableBillQRISInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	detail, err := h.svc.PayPublicTableBillQRIS(r.Context(), slug, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, detail)
}

// selectPrimaryPaymentView picks the most relevant payment for OrderDetailView.
// When an order is still awaiting payment (e.g. partial DEPOSIT_DP + pending QRIS created in the same Tx),
// it prioritizes the active PENDING QRIS payment so the customer tracker always displays the scannable QR code.
func selectPrimaryPaymentView(payments []db.Payment, orderPaymentStatus string) *PaymentView {
	if len(payments) == 0 {
		return nil
	}
	chosen := payments[0]
	if orderPaymentStatus != "PAID" {
		foundQRIS := false
		for _, p := range payments {
			if p.Status == "PENDING" && p.Method == "QRIS_DYNAMIC" && p.QrisString != "" {
				chosen = p
				foundQRIS = true
				break
			}
		}
		if !foundQRIS {
			for _, p := range payments {
				if p.Status == "PENDING" {
					chosen = p
					break
				}
			}
		}
	}
	return &PaymentView{
		ID:                  chosen.ID,
		Method:              chosen.Method,
		Provider:            chosen.Provider,
		Status:              chosen.Status,
		AmountIDR:           chosen.AmountIdr,
		ExternalReferenceID: chosen.ExternalReferenceID,
		QRISString:          chosen.QrisString,
		QRISExpiresAt:       chosen.QrisExpiresAt,
		PaidAt:              chosen.PaidAt,
	}
}

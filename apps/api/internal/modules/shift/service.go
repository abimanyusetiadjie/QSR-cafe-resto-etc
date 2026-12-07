package shift

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/pkg/response"
)

// ShiftSummaryView enriches a shift row with live integer IDR cash totals.
type ShiftSummaryView struct {
	ID              uuid.UUID              `json:"id"`
	OutletID        uuid.UUID              `json:"outlet_id"`
	CashierUserID   uuid.UUID              `json:"cashier_user_id"`
	Status          string                 `json:"status"`
	OpeningCashIDR  int64                  `json:"opening_cash_idr"`
	CashSalesIDR    int64                  `json:"cash_sales_idr"`
	CashInIDR       int64                  `json:"cash_in_idr"`
	CashOutIDR      int64                  `json:"cash_out_idr"`
	ExpectedCashIDR int64                  `json:"expected_cash_idr"`
	ActualCashIDR   *int64                 `json:"actual_cash_idr,omitempty"`
	VarianceCashIDR *int64                 `json:"variance_cash_idr,omitempty"`
	Notes           string                 `json:"notes"`
	OpenedAt        time.Time              `json:"opened_at"`
	ClosedAt        *time.Time             `json:"closed_at,omitempty"`
	Movements       []db.ShiftCashMovement `json:"movements"`
}

// ShiftSummaryPrinter enqueues SHIFT_SUMMARY thermal print jobs upon shift close.
type ShiftSummaryPrinter interface {
	EnqueueShiftSummaryJobTx(
		ctx context.Context,
		qtx *db.Queries,
		outletID uuid.UUID,
		cashierName string,
		openingIDR, cashSalesIDR, cashInIDR, cashOutIDR, expectedIDR, actualIDR, varianceIDR int64,
		notes string,
	) error
	DispatchPendingForOutlet(ctx context.Context, outletID uuid.UUID)
}

// Service manages cashier shift opening, cash in/out movements, and shift closing reconciliation.
type Service struct {
	pool        *pgxpool.Pool
	queries     *db.Queries
	printingSvc ShiftSummaryPrinter
	log         *slog.Logger
}

// NewService creates a shift Service.
func NewService(pool *pgxpool.Pool, log *slog.Logger) *Service {
	var q *db.Queries
	if pool != nil {
		q = db.New(pool)
	}
	return &Service{pool: pool, queries: q, log: log}
}

// SetPrinting wires optional thermal SHIFT_SUMMARY printing upon shift close.
func (s *Service) SetPrinting(p ShiftSummaryPrinter) {
	s.printingSvc = p
}

// GetActiveShift returns the open shift for cashierUserID at outletID, or nil if none is open.
func (s *Service) GetActiveShift(ctx context.Context, outletID, cashierUserID uuid.UUID) (*ShiftSummaryView, error) {
	row, err := s.queries.GetActiveShiftByCashierAndOutlet(ctx, db.GetActiveShiftByCashierAndOutletParams{
		OutletID:      outletID,
		CashierUserID: cashierUserID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, fmt.Errorf("shift.GetActiveShift: lookup: %w", err)
	}
	return s.buildSummary(ctx, s.queries, row)
}

// OpenShift opens a new shift with openingCashIDR. Returns 409 SHIFT_ALREADY_OPEN if cashier already has one open.
func (s *Service) OpenShift(
	ctx context.Context,
	outletID, cashierUserID uuid.UUID,
	openingCashIDR int64,
	notes string,
) (*ShiftSummaryView, error) {
	if openingCashIDR < 0 {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Modal awal kas tidak boleh negatif.", nil, nil)
	}

	_, err := s.queries.GetActiveShiftByCashierAndOutlet(ctx, db.GetActiveShiftByCashierAndOutletParams{
		OutletID:      outletID,
		CashierUserID: cashierUserID,
	})
	if err == nil {
		return nil, response.NewAppError(http.StatusConflict, "SHIFT_ALREADY_OPEN", "Anda masih memiliki shift kasir yang terbuka.", nil, nil)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("shift.OpenShift: check active shift: %w", err)
	}

	created, err := s.queries.CreateShift(ctx, db.CreateShiftParams{
		OutletID:       outletID,
		CashierUserID:  cashierUserID,
		OpeningCashIdr: openingCashIDR,
		Notes:          strings.TrimSpace(notes),
	})
	if err != nil {
		return nil, fmt.Errorf("shift.OpenShift: insert shift: %w", err)
	}

	return s.buildSummary(ctx, s.queries, created)
}

// AddCashMovement records a CASH_IN or CASH_OUT drawer adjustment inside an open shift.
func (s *Service) AddCashMovement(
	ctx context.Context,
	outletID, shiftID, actorUserID uuid.UUID,
	movementType string,
	amountIDR int64,
	reason string,
) (*ShiftSummaryView, error) {
	cleanType := strings.ToUpper(strings.TrimSpace(movementType))
	if cleanType != "CASH_IN" && cleanType != "CASH_OUT" {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "movement_type harus CASH_IN atau CASH_OUT.", nil, nil)
	}
	if amountIDR <= 0 {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nominal kas masuk/keluar harus lebih besar dari 0.", nil, nil)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("shift.AddCashMovement: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("shift.AddCashMovement: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)
	shiftRow, err := qtx.GetShiftByIDAndOutlet(ctx, db.GetShiftByIDAndOutletParams{
		OutletID: outletID,
		ID:       shiftID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Shift tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("shift.AddCashMovement: lookup shift: %w", err)
	}
	if shiftRow.Status != "OPEN" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Shift sudah ditutup.", nil, nil)
	}

	if _, err := qtx.CreateShiftCashMovement(ctx, db.CreateShiftCashMovementParams{
		OutletID:        outletID,
		ShiftID:         shiftID,
		MovementType:    cleanType,
		AmountIdr:       amountIDR,
		Reason:          strings.TrimSpace(reason),
		CreatedByUserID: actorUserID,
	}); err != nil {
		return nil, fmt.Errorf("shift.AddCashMovement: insert movement: %w", err)
	}

	summary, err := s.buildSummary(ctx, qtx, shiftRow)
	if err != nil {
		return nil, fmt.Errorf("shift.AddCashMovement: build summary: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("shift.AddCashMovement: commit tx: %w", err)
	}
	return summary, nil
}

// CloseShift reconciles expected vs actual cash strictly in int64 and closes the shift.
func (s *Service) CloseShift(
	ctx context.Context,
	outletID, shiftID uuid.UUID,
	actualCashIDR int64,
	notes string,
) (*ShiftSummaryView, error) {
	if actualCashIDR < 0 {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Kas aktual tidak boleh negatif.", nil, nil)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("shift.CloseShift: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("shift.CloseShift: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)
	shiftRow, err := qtx.GetShiftByIDAndOutlet(ctx, db.GetShiftByIDAndOutletParams{
		OutletID: outletID,
		ID:       shiftID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Shift tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("shift.CloseShift: lookup shift: %w", err)
	}
	if shiftRow.Status != "OPEN" {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Shift ini sudah ditutup sebelumnya.", nil, nil)
	}

	cashSales, err := qtx.SumPaidCashPaymentsByShift(ctx, db.SumPaidCashPaymentsByShiftParams{
		OutletID: outletID,
		ShiftID:  &shiftID,
	})
	if err != nil {
		return nil, fmt.Errorf("shift.CloseShift: sum cash sales: %w", err)
	}

	mvSum, err := qtx.SumShiftCashMovementsByType(ctx, db.SumShiftCashMovementsByTypeParams{
		OutletID: outletID,
		ShiftID:  shiftID,
	})
	if err != nil {
		return nil, fmt.Errorf("shift.CloseShift: sum movements: %w", err)
	}

	expectedCash := shiftRow.OpeningCashIdr + cashSales + mvSum.TotalCashInIdr - mvSum.TotalCashOutIdr
	varianceCash := actualCashIDR - expectedCash

	finalNotes := strings.TrimSpace(notes)
	if finalNotes == "" {
		finalNotes = shiftRow.Notes
	}

	closedRow, err := qtx.CloseShift(ctx, db.CloseShiftParams{
		OutletID:        outletID,
		ID:              shiftID,
		ExpectedCashIdr: expectedCash,
		ActualCashIdr:   pgtype.Int8{Int64: actualCashIDR, Valid: true},
		VarianceCashIdr: pgtype.Int8{Int64: varianceCash, Valid: true},
		Notes:           finalNotes,
	})
	if err != nil {
		return nil, fmt.Errorf("shift.CloseShift: update shift: %w", err)
	}

	summary, err := s.buildSummary(ctx, qtx, closedRow)
	if err != nil {
		return nil, fmt.Errorf("shift.CloseShift: build summary: %w", err)
	}

	if s.printingSvc != nil {
		cashierName := closedRow.CashierUserID.String()[:8]
		if u, uErr := qtx.GetUserByID(ctx, closedRow.CashierUserID); uErr == nil && u.FullName != "" {
			cashierName = u.FullName
		}
		if err := s.printingSvc.EnqueueShiftSummaryJobTx(
			ctx, qtx, outletID, cashierName,
			shiftRow.OpeningCashIdr, cashSales, mvSum.TotalCashInIdr, mvSum.TotalCashOutIdr,
			expectedCash, actualCashIDR, varianceCash, finalNotes,
		); err != nil {
			return nil, fmt.Errorf("shift.CloseShift: enqueue shift print: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("shift.CloseShift: commit tx: %w", err)
	}
	if s.printingSvc != nil {
		go s.printingSvc.DispatchPendingForOutlet(context.Background(), outletID)
	}
	return summary, nil
}

// ListShifts returns recent shifts for admin reporting.
func (s *Service) ListShifts(ctx context.Context, outletID uuid.UUID) ([]db.ListShiftsByOutletRow, error) {
	rows, err := s.queries.ListShiftsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("shift.ListShifts: %w", err)
	}
	return rows, nil
}

func (s *Service) buildSummary(ctx context.Context, q db.Querier, row db.Shift) (*ShiftSummaryView, error) {
	sid := row.ID
	cashSales, err := q.SumPaidCashPaymentsByShift(ctx, db.SumPaidCashPaymentsByShiftParams{
		OutletID: row.OutletID,
		ShiftID:  &sid,
	})
	if err != nil {
		return nil, fmt.Errorf("sum cash payments: %w", err)
	}
	mvSum, err := q.SumShiftCashMovementsByType(ctx, db.SumShiftCashMovementsByTypeParams{
		OutletID: row.OutletID,
		ShiftID:  row.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("sum cash movements: %w", err)
	}
	movements, err := q.ListShiftCashMovements(ctx, db.ListShiftCashMovementsParams{
		OutletID: row.OutletID,
		ShiftID:  row.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("list movements: %w", err)
	}

	expected := row.OpeningCashIdr + cashSales + mvSum.TotalCashInIdr - mvSum.TotalCashOutIdr
	var actualPtr, variancePtr *int64
	if row.ActualCashIdr.Valid {
		v := row.ActualCashIdr.Int64
		actualPtr = &v
	}
	if row.VarianceCashIdr.Valid {
		v := row.VarianceCashIdr.Int64
		variancePtr = &v
	}

	return &ShiftSummaryView{
		ID:              row.ID,
		OutletID:        row.OutletID,
		CashierUserID:   row.CashierUserID,
		Status:          row.Status,
		OpeningCashIDR:  row.OpeningCashIdr,
		CashSalesIDR:    cashSales,
		CashInIDR:       mvSum.TotalCashInIdr,
		CashOutIDR:      mvSum.TotalCashOutIdr,
		ExpectedCashIDR: expected,
		ActualCashIDR:   actualPtr,
		VarianceCashIDR: variancePtr,
		Notes:           row.Notes,
		OpenedAt:        row.OpenedAt,
		ClosedAt:        row.ClosedAt,
		Movements:       movements,
	}, nil
}

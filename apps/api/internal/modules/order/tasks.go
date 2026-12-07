package order

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/catalog"
)

// TaskTypeExpireQRIS is the Asynq task identifier for expiring unpaid QRIS orders.
const TaskTypeExpireQRIS = "order:expire_qris"

// ExpireQRISPayload holds identifiers required to expire an unpaid order and restore stock.
type ExpireQRISPayload struct {
	OutletID uuid.UUID `json:"outlet_id"`
	OrderID  uuid.UUID `json:"order_id"`
}

// NewExpireQRISTask builds an Asynq task for QRIS expiration.
func NewExpireQRISTask(outletID, orderID uuid.UUID) (*asynq.Task, error) {
	payload, err := json.Marshal(ExpireQRISPayload{
		OutletID: outletID,
		OrderID:  orderID,
	})
	if err != nil {
		return nil, fmt.Errorf("order.NewExpireQRISTask: marshal payload: %w", err)
	}
	return asynq.NewTask(TaskTypeExpireQRIS, payload), nil
}

// ExpireQRISHandler processes delayed QRIS expiration jobs and restores tracked product stock atomically.
type ExpireQRISHandler struct {
	pool       *pgxpool.Pool
	queries    *db.Queries
	catalogSvc *catalog.Service
	log        *slog.Logger
}

// NewExpireQRISHandler creates a worker handler for order:expire_qris tasks.
func NewExpireQRISHandler(pool *pgxpool.Pool, catalogSvc *catalog.Service, log *slog.Logger) *ExpireQRISHandler {
	return &ExpireQRISHandler{
		pool:       pool,
		queries:    db.New(pool),
		catalogSvc: catalogSvc,
		log:        log,
	}
}

// ProcessTask marks an unpaid AWAITING_PAYMENT order EXPIRED and restores daily_stock inside pgx.Tx.
func (h *ExpireQRISHandler) ProcessTask(ctx context.Context, t *asynq.Task) error {
	var p ExpireQRISPayload
	if err := json.Unmarshal(t.Payload(), &p); err != nil {
		return fmt.Errorf("order.ExpireQRISHandler: unmarshal payload: %w", err)
	}

	tx, err := h.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("order.ExpireQRISHandler: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && h.log != nil {
			h.log.Error("order.ExpireQRISHandler: rollback failed", "err", rbErr)
		}
	}()

	qtx := h.queries.WithTx(tx)

	orderRow, err := qtx.MarkOrderExpiredIfAwaitingPayment(ctx, db.MarkOrderExpiredIfAwaitingPaymentParams{
		OutletID: p.OutletID,
		ID:       p.OrderID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// Order was already paid, cancelled, or expired. Nothing to do.
			return nil
		}
		return fmt.Errorf("order.ExpireQRISHandler: mark order expired: %w", err)
	}

	if err := qtx.MarkPendingPaymentsExpiredByOrder(ctx, db.MarkPendingPaymentsExpiredByOrderParams{
		OutletID: p.OutletID,
		OrderID:  p.OrderID,
	}); err != nil {
		return fmt.Errorf("order.ExpireQRISHandler: expire pending payments: %w", err)
	}

	items, err := qtx.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: p.OutletID,
		OrderID:  p.OrderID,
	})
	if err != nil {
		return fmt.Errorf("order.ExpireQRISHandler: list order items: %w", err)
	}

	// Restore stock atomically for every active item in the expired order.
	for _, item := range items {
		if item.Status != "ACTIVE" {
			continue
		}
		if _, err := qtx.IncrementProductStockAtomic(ctx, db.IncrementProductStockAtomicParams{
			OutletID:  p.OutletID,
			ProductID: item.ProductID,
			Qty:       item.Quantity,
		}); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("order.ExpireQRISHandler: restore stock for product %s: %w", item.ProductID, err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("order.ExpireQRISHandler: commit tx: %w", err)
	}

	if h.catalogSvc != nil {
		h.catalogSvc.InvalidateCache(ctx, p.OutletID)
	}
	if h.log != nil {
		h.log.Info("order_qris_expired",
			"outlet_id", p.OutletID,
			"order_id", orderRow.ID,
			"order_number", orderRow.OrderNumber,
			"expired_at", time.Now().UTC(),
		)
	}
	return nil
}

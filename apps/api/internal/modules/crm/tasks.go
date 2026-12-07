package crm

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"

	"github.com/google/uuid"
	"github.com/hibiken/asynq"
)

// TaskTypeSendWahaReceipt is the Asynq task identifier for digital receipts & loyalty updates.
const TaskTypeSendWahaReceipt = "crm:send_waha_receipt"

// SendWahaReceiptPayload carries order receipt & loyalty summary to dispatch via WAHA.
type SendWahaReceiptPayload struct {
	OutletID      uuid.UUID `json:"outlet_id"`
	OutletName    string    `json:"outlet_name"`
	PhoneE164     string    `json:"phone_e164"`
	OrderNumber   string    `json:"order_number"`
	QueueNumber   int32     `json:"queue_number"`
	GrandTotalIDR int64     `json:"grand_total_idr"`
	PointsEarned  int64     `json:"points_earned"`
	PointsBalance int64     `json:"points_balance"`
}

// NewSendWahaReceiptTask builds an Asynq task for WAHA receipt notification.
func NewSendWahaReceiptTask(p SendWahaReceiptPayload) (*asynq.Task, error) {
	raw, err := json.Marshal(p)
	if err != nil {
		return nil, fmt.Errorf("crm.NewSendWahaReceiptTask: marshal: %w", err)
	}
	return asynq.NewTask(TaskTypeSendWahaReceipt, raw), nil
}

// WahaReceiptHandler executes crm:send_waha_receipt tasks inside cmd/worker.
type WahaReceiptHandler struct {
	svc *Service
	log *slog.Logger
}

// NewWahaReceiptHandler constructs the Asynq task handler.
func NewWahaReceiptHandler(svc *Service, log *slog.Logger) *WahaReceiptHandler {
	return &WahaReceiptHandler{svc: svc, log: log}
}

// ProcessTask formats and dispatches the digital receipt via the outlet's WAHA server.
func (h *WahaReceiptHandler) ProcessTask(ctx context.Context, t *asynq.Task) error {
	var p SendWahaReceiptPayload
	if err := json.Unmarshal(t.Payload(), &p); err != nil {
		return fmt.Errorf("crm.WahaReceiptHandler: unmarshal: %w", err)
	}

	text := fmt.Sprintf(
		"Terima kasih telah memesan di *%s*!\nNo. Order: %s\nAntrean: #%03d\nTotal Bayar: Rp%d\nPoin Didapat: +%d (Total Poin: %d)",
		p.OutletName, p.OrderNumber, p.QueueNumber, p.GrandTotalIDR, p.PointsEarned, p.PointsBalance,
	)

	if err := h.svc.SendWahaText(ctx, p.OutletID, p.PhoneE164, text); err != nil {
		if h.log != nil {
			h.log.Warn("crm.WahaReceiptHandler: dispatch skipped or failed",
				"outlet_id", p.OutletID, "order_number", p.OrderNumber, "err", err)
		}
		return nil // Non-fatal if outlet has not enabled WAHA yet.
	}
	return nil
}

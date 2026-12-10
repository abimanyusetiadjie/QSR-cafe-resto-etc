package printing

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/ws"
)

// PrintLineItem represents one line item on a receipt or kitchen ticket.
type PrintLineItem struct {
	Name        string   `json:"name"`
	Quantity    int32    `json:"quantity"`
	LineTotal   int64    `json:"line_total_idr,omitempty"`
	Modifiers   []string `json:"modifiers,omitempty"`
	Notes       string   `json:"notes,omitempty"`
}

// PrintDocumentPayload is stored in print_jobs.payload and formatted into ESC/POS by print-agent.
type PrintDocumentPayload struct {
	OutletName       string          `json:"outlet_name"`
	OutletAddress    string          `json:"outlet_address,omitempty"`
	StationName      string          `json:"station_name,omitempty"`
	OrderNumber      string          `json:"order_number"`
	QueueNumber      int32           `json:"queue_number"`
	TableLabel       string          `json:"table_label,omitempty"`
	CustomerName     string          `json:"customer_name,omitempty"`
	OrderChannel     string          `json:"order_channel,omitempty"`
	BatchNo          int16           `json:"batch_no,omitempty"`
	PrintCount       int32           `json:"print_count,omitempty"`
	TaxLabel         string          `json:"tax_label,omitempty"`
	Items            []PrintLineItem `json:"items"`
	SubtotalIDR      int64           `json:"subtotal_idr,omitempty"`
	DiscountIDR      int64           `json:"discount_idr,omitempty"`
	ServiceChargeIDR int64           `json:"service_charge_idr,omitempty"`
	TaxPB1IDR        int64           `json:"tax_pb1_idr,omitempty"`
	RoundingIDR      int64           `json:"rounding_idr,omitempty"`
	GrandTotalIDR    int64           `json:"grand_total_idr,omitempty"`
	PaidTotalIDR     int64           `json:"paid_total_idr,omitempty"`
	DownPaymentIDR   int64           `json:"down_payment_idr,omitempty"`
	RemainingDueIDR  int64           `json:"remaining_due_idr,omitempty"`
	PaymentMethod    string          `json:"payment_method,omitempty"`
	FooterText       string          `json:"footer_text,omitempty"`
	CreatedAt        time.Time       `json:"created_at"`
}

// DispatchEnvelope is sent over WebSocket PRINT_JOB_DISPATCH to the local print agent.
type DispatchEnvelope struct {
	PrintJobID       uuid.UUID            `json:"print_job_id"`
	JobType          string               `json:"job_type"`
	PrinterName      string               `json:"printer_name"`
	ConnectionType   string               `json:"connection_type"`
	ConnectionTarget string               `json:"connection_target"`
	PaperWidthMM     int16                `json:"paper_width_mm"`
	Copies           int16                `json:"copies"`
	Document         PrintDocumentPayload `json:"document"`
}

// CreateAgentResult returns the one-time raw X-Agent-Key secret alongside the created agent row.
type CreateAgentResult struct {
	Agent    db.PrintAgent `json:"agent"`
	AgentKey string        `json:"agent_key"`
}

// CreatePrinterInput captures printer hardware configuration in Admin.
type CreatePrinterInput struct {
	PrintAgentID     *uuid.UUID `json:"print_agent_id"`
	StationID        *uuid.UUID `json:"station_id"`
	Name             string     `json:"name" validate:"required,min=2,max=80"`
	Role             string     `json:"role" validate:"required,oneof=CASHIER_RECEIPT KITCHEN_TICKET CUP_STICKER"`
	ConnectionType   string     `json:"connection_type" validate:"required,oneof=TCP_LAN USB"`
	ConnectionTarget string     `json:"connection_target" validate:"required,min=2,max=120"`
	PaperWidthMM     int16      `json:"paper_width_mm" validate:"required,oneof=40 50 58 80"`
	Copies           int16      `json:"copies" validate:"omitempty,gte=1,lte=5"`
}

// Service orchestrates print agents, printers, print_jobs persistence, and WSS dispatching.
type Service struct {
	queries db.Querier
	hub     *ws.Hub
	log     *slog.Logger
}

// formatPrintableItemName appends gram weight for PER_100G items on thermal receipts, KDS slips, and checker slips.
func formatPrintableItemName(it db.OrderItem) string {
	if it.PricingUnitSnapshot == "PER_100G" && it.WeightGrams > 0 {
		if !it.WeightConfirmed {
			return fmt.Sprintf("%s (%dg EST)", it.ProductNameSnapshot, it.WeightGrams)
		}
		return fmt.Sprintf("%s (%dg)", it.ProductNameSnapshot, it.WeightGrams)
	}
	return it.ProductNameSnapshot
}

// NewService creates a printing Service.
func NewService(queries db.Querier, hub *ws.Hub, log *slog.Logger) *Service {
	return &Service{
		queries: queries,
		hub:     hub,
		log:     log,
	}
}

// EnqueuePaidOrderJobsTx inserts RECEIPT and KITCHEN_TICKET print_jobs atomically inside pgx.Tx.
func (s *Service) EnqueuePaidOrderJobsTx(
	ctx context.Context,
	qtx *db.Queries,
	orderRow db.Order,
	footerText string,
	tickets []db.KitchenTicket,
) error {
	outletRow, err := qtx.GetOutletByID(ctx, orderRow.OutletID)
	if err != nil {
		return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: get outlet: %w", err)
	}

	items, err := qtx.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: list order items: %w", err)
	}

	itemMods, err := qtx.ListOrderItemModifiersByOrder(ctx, db.ListOrderItemModifiersByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: list item modifiers: %w", err)
	}
	modsByItem := make(map[uuid.UUID][]string)
	for _, m := range itemMods {
		modsByItem[m.OrderItemID] = append(modsByItem[m.OrderItemID], m.ModifierNameSnapshot)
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

	// 1. Enqueue CASHIER_RECEIPT jobs for all active receipt printers.
	receiptPrinters, err := qtx.ListActivePrintersByOutletAndRole(ctx, db.ListActivePrintersByOutletAndRoleParams{
		OutletID: orderRow.OutletID,
		Role:     "CASHIER_RECEIPT",
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: list receipt printers: %w", err)
	}
	if len(receiptPrinters) > 0 {
		receiptLines := make([]PrintLineItem, 0, len(items))
		for _, it := range items {
			if it.Status != "ACTIVE" {
				continue
			}
			receiptLines = append(receiptLines, PrintLineItem{
				Name:      formatPrintableItemName(it),
				Quantity:  it.Quantity,
				LineTotal: it.LineTotalIdr,
				Modifiers: modsByItem[it.ID],
				Notes:     it.Notes,
			})
		}

		doc := PrintDocumentPayload{
			OutletName:       outletRow.Name,
			OutletAddress:    outletRow.Address,
			OrderNumber:      orderRow.OrderNumber,
			QueueNumber:      orderRow.QueueNumber,
			TableLabel:       tableLabel,
			CustomerName:     orderRow.CustomerName,
			OrderChannel:     orderRow.OrderChannel,
			Items:            receiptLines,
			SubtotalIDR:      orderRow.SubtotalIdr,
			DiscountIDR:      orderRow.DiscountIdr,
			ServiceChargeIDR: orderRow.ServiceChargeIdr,
			TaxPB1IDR:        orderRow.TaxPb1Idr,
			RoundingIDR:      orderRow.RoundingIdr,
			GrandTotalIDR:    orderRow.GrandTotalIdr,
			PaymentMethod:    "QRIS",
			FooterText:       footerText,
			CreatedAt:        time.Now().UTC(),
		}
		payloadBytes, err := json.Marshal(doc)
		if err != nil {
			return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: marshal receipt: %w", err)
		}

		oid := orderRow.ID
		for _, pr := range receiptPrinters {
			if _, err := qtx.CreatePrintJob(ctx, db.CreatePrintJobParams{
				OutletID:  orderRow.OutletID,
				PrinterID: pr.ID,
				OrderID:   &oid,
				JobType:   "RECEIPT",
				Payload:   payloadBytes,
			}); err != nil {
				return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: create receipt print job: %w", err)
			}
		}
	}

	// 2. Enqueue KITCHEN_TICKET jobs per station printer.
	stations, err := qtx.ListKitchenStationsByOutlet(ctx, orderRow.OutletID)
	if err != nil {
		return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: list stations: %w", err)
	}
	stationNames := make(map[uuid.UUID]string, len(stations))
	for _, st := range stations {
		stationNames[st.ID] = st.Name
	}

	itemsByStationAndBatch := make(map[uuid.UUID]map[int16][]db.OrderItem)
	itemsByStation := make(map[uuid.UUID][]db.OrderItem)
	for _, it := range items {
		if it.Status != "ACTIVE" || it.StationID == nil {
			continue
		}
		sid := *it.StationID
		itemsByStation[sid] = append(itemsByStation[sid], it)
		if itemsByStationAndBatch[sid] == nil {
			itemsByStationAndBatch[sid] = make(map[int16][]db.OrderItem)
		}
		itemsByStationAndBatch[sid][it.BatchNo] = append(itemsByStationAndBatch[sid][it.BatchNo], it)
	}

	for _, tk := range tickets {
		sid := tk.StationID
		kitchenPrinters, err := qtx.ListActivePrintersByStation(ctx, db.ListActivePrintersByStationParams{
			OutletID:  orderRow.OutletID,
			StationID: &sid,
		})
		if err != nil {
			return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: list station printers: %w", err)
		}
		if len(kitchenPrinters) == 0 {
			continue
		}

		stItems := itemsByStationAndBatch[tk.StationID][tk.BatchNo]
		if len(stItems) == 0 {
			stItems = itemsByStation[tk.StationID]
		}
		if len(stItems) == 0 {
			stItems = items
		}
		lines := make([]PrintLineItem, 0, len(stItems))
		for _, it := range stItems {
			lines = append(lines, PrintLineItem{
				Name:      formatPrintableItemName(it),
				Quantity:  it.Quantity,
				Modifiers: modsByItem[it.ID],
				Notes:     it.Notes,
			})
		}

		doc := PrintDocumentPayload{
			OutletName:   outletRow.Name,
			StationName:  stationNames[tk.StationID],
			OrderNumber:  orderRow.OrderNumber,
			QueueNumber:  tk.QueueNumber,
			TableLabel:   tk.TableLabel,
			CustomerName: orderRow.CustomerName,
			OrderChannel: orderRow.OrderChannel,
			Items:        lines,
			CreatedAt:    time.Now().UTC(),
		}
		payloadBytes, err := json.Marshal(doc)
		if err != nil {
			return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: marshal kitchen ticket: %w", err)
		}

		oid := orderRow.ID
		tkID := tk.ID
		for _, pr := range kitchenPrinters {
			jobType := "KITCHEN_TICKET"
			if pr.Role == "CUP_STICKER" {
				jobType = "CUP_STICKER"
			}
			if _, err := qtx.CreatePrintJob(ctx, db.CreatePrintJobParams{
				OutletID:        orderRow.OutletID,
				PrinterID:       pr.ID,
				OrderID:         &oid,
				KitchenTicketID: &tkID,
				JobType:         jobType,
				Payload:         payloadBytes,
			}); err != nil {
				return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: create kitchen print job: %w", err)
			}
		}
	}

	// 3. Enqueue CUP_STICKER TSPL label jobs for outlet-level cup sticker printers (station_id IS NULL).
	cupPrinters, err := qtx.ListActivePrintersByOutletAndRole(ctx, db.ListActivePrintersByOutletAndRoleParams{
		OutletID: orderRow.OutletID,
		Role:     "CUP_STICKER",
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: list cup sticker printers: %w", err)
	}
	for _, pr := range cupPrinters {
		if pr.StationID != nil {
			// Already handled via per-station dispatch above.
			continue
		}
		cupLines := make([]PrintLineItem, 0, len(items))
		for _, it := range items {
			if it.Status != "ACTIVE" {
				continue
			}
			cupLines = append(cupLines, PrintLineItem{
				Name:      formatPrintableItemName(it),
				Quantity:  it.Quantity,
				Modifiers: modsByItem[it.ID],
				Notes:     it.Notes,
			})
		}
		if len(cupLines) == 0 {
			continue
		}
		doc := PrintDocumentPayload{
			OutletName:   outletRow.Name,
			OrderNumber:  orderRow.OrderNumber,
			QueueNumber:  orderRow.QueueNumber,
			TableLabel:   tableLabel,
			CustomerName: orderRow.CustomerName,
			OrderChannel: orderRow.OrderChannel,
			Items:        cupLines,
			CreatedAt:    time.Now().UTC(),
		}
		rawCup, err := json.Marshal(doc)
		if err != nil {
			return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: marshal cup sticker: %w", err)
		}
		oid := orderRow.ID
		if _, err := qtx.CreatePrintJob(ctx, db.CreatePrintJobParams{
			OutletID:  orderRow.OutletID,
			PrinterID: pr.ID,
			OrderID:   &oid,
			JobType:   "CUP_STICKER",
			Payload:   rawCup,
		}); err != nil {
			return fmt.Errorf("printing.EnqueuePaidOrderJobsTx: create cup sticker job: %w", err)
		}
	}

	return nil
}

// EnqueueKitchenTicketsOnlyTx inserts KITCHEN_TICKET print_jobs without printing a paid cashier receipt
// (used by RESTO_OPEN_BILL hold & batch reorders).
func (s *Service) EnqueueKitchenTicketsOnlyTx(
	ctx context.Context,
	qtx *db.Queries,
	orderRow db.Order,
	tickets []db.KitchenTicket,
) error {
	if len(tickets) == 0 {
		return nil
	}
	outletRow, err := qtx.GetOutletByID(ctx, orderRow.OutletID)
	if err != nil {
		return fmt.Errorf("printing.EnqueueKitchenTicketsOnlyTx: get outlet: %w", err)
	}
	items, err := qtx.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueKitchenTicketsOnlyTx: list order items: %w", err)
	}
	itemMods, err := qtx.ListOrderItemModifiersByOrder(ctx, db.ListOrderItemModifiersByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueKitchenTicketsOnlyTx: list item modifiers: %w", err)
	}
	modsByItem := make(map[uuid.UUID][]string)
	for _, m := range itemMods {
		modsByItem[m.OrderItemID] = append(modsByItem[m.OrderItemID], m.ModifierNameSnapshot)
	}
	stations, err := qtx.ListKitchenStationsByOutlet(ctx, orderRow.OutletID)
	if err != nil {
		return fmt.Errorf("printing.EnqueueKitchenTicketsOnlyTx: list stations: %w", err)
	}
	stationNames := make(map[uuid.UUID]string, len(stations))
	for _, st := range stations {
		stationNames[st.ID] = st.Name
	}

	itemsByStationAndBatch := make(map[uuid.UUID]map[int16][]db.OrderItem)
	itemsByStation := make(map[uuid.UUID][]db.OrderItem)
	for _, it := range items {
		if it.Status != "ACTIVE" || it.StationID == nil {
			continue
		}
		sid := *it.StationID
		itemsByStation[sid] = append(itemsByStation[sid], it)
		if itemsByStationAndBatch[sid] == nil {
			itemsByStationAndBatch[sid] = make(map[int16][]db.OrderItem)
		}
		itemsByStationAndBatch[sid][it.BatchNo] = append(itemsByStationAndBatch[sid][it.BatchNo], it)
	}

	for _, tk := range tickets {
		sid := tk.StationID
		kitchenPrinters, err := qtx.ListActivePrintersByStation(ctx, db.ListActivePrintersByStationParams{
			OutletID:  orderRow.OutletID,
			StationID: &sid,
		})
		if err != nil {
			return fmt.Errorf("printing.EnqueueKitchenTicketsOnlyTx: list station printers: %w", err)
		}
		if len(kitchenPrinters) == 0 {
			continue
		}

		stItems := itemsByStationAndBatch[tk.StationID][tk.BatchNo]
		if len(stItems) == 0 {
			stItems = itemsByStation[tk.StationID]
		}
		if len(stItems) == 0 {
			stItems = items
		}
		lines := make([]PrintLineItem, 0, len(stItems))
		for _, it := range stItems {
			lines = append(lines, PrintLineItem{
				Name:      formatPrintableItemName(it),
				Quantity:  it.Quantity,
				Modifiers: modsByItem[it.ID],
				Notes:     it.Notes,
			})
		}
		doc := PrintDocumentPayload{
			OutletName:   outletRow.Name,
			StationName:  stationNames[tk.StationID],
			OrderNumber:  orderRow.OrderNumber,
			QueueNumber:  tk.QueueNumber,
			TableLabel:   tk.TableLabel,
			CustomerName: orderRow.CustomerName,
			OrderChannel: orderRow.OrderChannel,
			BatchNo:      tk.BatchNo,
			Items:        lines,
			CreatedAt:    time.Now().UTC(),
		}
		payloadBytes, err := json.Marshal(doc)
		if err != nil {
			return fmt.Errorf("printing.EnqueueKitchenTicketsOnlyTx: marshal kitchen ticket: %w", err)
		}
		oid := orderRow.ID
		tkID := tk.ID
		for _, pr := range kitchenPrinters {
			jobType := "KITCHEN_TICKET"
			if pr.Role == "CUP_STICKER" {
				jobType = "CUP_STICKER"
			}
			if _, err := qtx.CreatePrintJob(ctx, db.CreatePrintJobParams{
				OutletID:        orderRow.OutletID,
				PrinterID:       pr.ID,
				OrderID:         &oid,
				KitchenTicketID: &tkID,
				JobType:         jobType,
				Payload:         payloadBytes,
			}); err != nil {
				return fmt.Errorf("printing.EnqueueKitchenTicketsOnlyTx: create kitchen print job: %w", err)
			}
		}
	}

	// Also enqueue a consolidated CHECKER_SLIP for the batch on CASHIER_RECEIPT printer(s)
	// so runners/expediters in Saung/Lesehan outlets have a master tray checklist per table.
	batchNo := tickets[0].BatchNo
	checkerLines := make([]PrintLineItem, 0, len(items))
	for _, it := range items {
		if it.Status != "ACTIVE" || it.BatchNo != batchNo {
			continue
		}
		checkerLines = append(checkerLines, PrintLineItem{
			Name:      formatPrintableItemName(it),
			Quantity:  it.Quantity,
			Modifiers: modsByItem[it.ID],
			Notes:     it.Notes,
		})
	}
	if len(checkerLines) > 0 {
		receiptPrinters, prErr := qtx.ListActivePrintersByOutletAndRole(ctx, db.ListActivePrintersByOutletAndRoleParams{
			OutletID: orderRow.OutletID,
			Role:     "CASHIER_RECEIPT",
		})
		if prErr == nil && len(receiptPrinters) > 0 {
			checkerDoc := PrintDocumentPayload{
				OutletName:   outletRow.Name,
				StationName:  "CHECKER / RUNNER",
				OrderNumber:  orderRow.OrderNumber,
				QueueNumber:  orderRow.QueueNumber,
				TableLabel:   tickets[0].TableLabel,
				CustomerName: orderRow.CustomerName,
				OrderChannel: orderRow.OrderChannel,
				BatchNo:      batchNo,
				Items:        checkerLines,
				CreatedAt:    time.Now().UTC(),
			}
			rawChecker, mErr := json.Marshal(checkerDoc)
			if mErr == nil {
				oid := orderRow.ID
				for _, pr := range receiptPrinters {
					if _, cErr := qtx.CreatePrintJob(ctx, db.CreatePrintJobParams{
						OutletID:  orderRow.OutletID,
						PrinterID: pr.ID,
						OrderID:   &oid,
						JobType:   "CHECKER_SLIP",
						Payload:   rawChecker,
					}); cErr != nil {
						return fmt.Errorf("printing.EnqueueKitchenTicketsOnlyTx: create checker slip: %w", cErr)
					}
				}
			}
		}
	}
	return nil
}

// EnqueueProformaBill queues a watermarked Nota Sementara (Pre-Bill) to cashier receipt printers.
func (s *Service) EnqueueProformaBill(
	ctx context.Context,
	orderRow db.Order,
	taxLabel, footerText string,
	downPaymentIDR int64,
	printCount int32,
) error {
	outletRow, err := s.queries.GetOutletByID(ctx, orderRow.OutletID)
	if err != nil {
		return fmt.Errorf("printing.EnqueueProformaBill: get outlet: %w", err)
	}
	receiptPrinters, err := s.queries.ListActivePrintersByOutletAndRole(ctx, db.ListActivePrintersByOutletAndRoleParams{
		OutletID: orderRow.OutletID,
		Role:     "CASHIER_RECEIPT",
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueProformaBill: list printers: %w", err)
	}
	if len(receiptPrinters) == 0 {
		return response.NewAppError(http.StatusUnprocessableEntity, "NO_PRINTER_CONFIGURED", "Belum ada printer kasir aktif untuk mencetak Nota Sementara.", nil, nil)
	}

	items, err := s.queries.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueProformaBill: list items: %w", err)
	}
	itemMods, err := s.queries.ListOrderItemModifiersByOrder(ctx, db.ListOrderItemModifiersByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueProformaBill: list item modifiers: %w", err)
	}
	modsByItem := make(map[uuid.UUID][]string)
	for _, m := range itemMods {
		modsByItem[m.OrderItemID] = append(modsByItem[m.OrderItemID], m.ModifierNameSnapshot)
	}

	tableLabel := "Takeaway / Pickup"
	if orderRow.TableID != nil {
		if tbl, tblErr := s.queries.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
			OutletID: orderRow.OutletID,
			ID:       *orderRow.TableID,
		}); tblErr == nil {
			tableLabel = tbl.Label
		}
	}

	lines := make([]PrintLineItem, 0, len(items))
	for _, it := range items {
		if it.Status != "ACTIVE" {
			continue
		}
		lines = append(lines, PrintLineItem{
			Name:      formatPrintableItemName(it),
			Quantity:  it.Quantity,
			LineTotal: it.LineTotalIdr,
			Modifiers: modsByItem[it.ID],
			Notes:     it.Notes,
		})
	}

	remaining := orderRow.GrandTotalIdr - orderRow.PaidTotalIdr - downPaymentIDR
	if remaining < 0 {
		remaining = 0
	}
	if strings.TrimSpace(taxLabel) == "" {
		taxLabel = "PB1"
	}

	doc := PrintDocumentPayload{
		OutletName:       outletRow.Name,
		OutletAddress:    outletRow.Address,
		OrderNumber:      orderRow.OrderNumber,
		QueueNumber:      orderRow.QueueNumber,
		TableLabel:       tableLabel,
		CustomerName:     orderRow.CustomerName,
		OrderChannel:     orderRow.OrderChannel,
		PrintCount:       printCount,
		TaxLabel:         taxLabel,
		Items:            lines,
		SubtotalIDR:      orderRow.SubtotalIdr,
		DiscountIDR:      orderRow.DiscountIdr,
		ServiceChargeIDR: orderRow.ServiceChargeIdr,
		TaxPB1IDR:        orderRow.TaxPb1Idr,
		RoundingIDR:      orderRow.RoundingIdr,
		GrandTotalIDR:    orderRow.GrandTotalIdr,
		PaidTotalIDR:     orderRow.PaidTotalIdr,
		DownPaymentIDR:   downPaymentIDR,
		RemainingDueIDR:  remaining,
		FooterText:       footerText,
		CreatedAt:        time.Now().UTC(),
	}
	payloadBytes, err := json.Marshal(doc)
	if err != nil {
		return fmt.Errorf("printing.EnqueueProformaBill: marshal: %w", err)
	}

	oid := orderRow.ID
	for _, pr := range receiptPrinters {
		if _, err := s.queries.CreatePrintJob(ctx, db.CreatePrintJobParams{
			OutletID:  orderRow.OutletID,
			PrinterID: pr.ID,
			OrderID:   &oid,
			JobType:   "PROFORMA_BILL",
			Payload:   payloadBytes,
		}); err != nil {
			return fmt.Errorf("printing.EnqueueProformaBill: create job: %w", err)
		}
	}
	go s.DispatchPendingForOutlet(context.Background(), orderRow.OutletID)
	return nil
}

// EnqueueCheckerSlip manually queues a CHECKER_SLIP tray checklist for an order (all active items or specific batch).
func (s *Service) EnqueueCheckerSlip(ctx context.Context, orderRow db.Order, batchNo int16) error {
	outletRow, err := s.queries.GetOutletByID(ctx, orderRow.OutletID)
	if err != nil {
		return fmt.Errorf("printing.EnqueueCheckerSlip: get outlet: %w", err)
	}
	receiptPrinters, err := s.queries.ListActivePrintersByOutletAndRole(ctx, db.ListActivePrintersByOutletAndRoleParams{
		OutletID: orderRow.OutletID,
		Role:     "CASHIER_RECEIPT",
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueCheckerSlip: list printers: %w", err)
	}
	if len(receiptPrinters) == 0 {
		return response.NewAppError(http.StatusUnprocessableEntity, "NO_PRINTER_CONFIGURED", "Belum ada printer aktif untuk mencetak Checker Slip.", nil, nil)
	}

	items, err := s.queries.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueCheckerSlip: list items: %w", err)
	}
	itemMods, err := s.queries.ListOrderItemModifiersByOrder(ctx, db.ListOrderItemModifiersByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueCheckerSlip: list modifiers: %w", err)
	}
	modsByItem := make(map[uuid.UUID][]string)
	for _, m := range itemMods {
		modsByItem[m.OrderItemID] = append(modsByItem[m.OrderItemID], m.ModifierNameSnapshot)
	}

	tableLabel := "Takeaway / Pickup"
	if orderRow.TableID != nil {
		if tbl, tblErr := s.queries.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
			OutletID: orderRow.OutletID,
			ID:       *orderRow.TableID,
		}); tblErr == nil {
			tableLabel = tbl.Label
		}
	}

	lines := make([]PrintLineItem, 0, len(items))
	for _, it := range items {
		if it.Status != "ACTIVE" {
			continue
		}
		if batchNo > 0 && it.BatchNo != batchNo {
			continue
		}
		lines = append(lines, PrintLineItem{
			Name:      formatPrintableItemName(it),
			Quantity:  it.Quantity,
			Modifiers: modsByItem[it.ID],
			Notes:     it.Notes,
		})
	}
	if len(lines) == 0 {
		return response.NewAppError(http.StatusUnprocessableEntity, "NO_ACTIVE_ITEMS", "Tidak ada item aktif untuk dicetak pada Checker Slip.", nil, nil)
	}

	doc := PrintDocumentPayload{
		OutletName:   outletRow.Name,
		StationName:  "CHECKER / RUNNER",
		OrderNumber:  orderRow.OrderNumber,
		QueueNumber:  orderRow.QueueNumber,
		TableLabel:   tableLabel,
		CustomerName: orderRow.CustomerName,
		OrderChannel: orderRow.OrderChannel,
		BatchNo:      batchNo,
		Items:        lines,
		CreatedAt:    time.Now().UTC(),
	}
	payloadBytes, err := json.Marshal(doc)
	if err != nil {
		return fmt.Errorf("printing.EnqueueCheckerSlip: marshal: %w", err)
	}
	oid := orderRow.ID
	for _, pr := range receiptPrinters {
		if _, err := s.queries.CreatePrintJob(ctx, db.CreatePrintJobParams{
			OutletID:  orderRow.OutletID,
			PrinterID: pr.ID,
			OrderID:   &oid,
			JobType:   "CHECKER_SLIP",
			Payload:   payloadBytes,
		}); err != nil {
			return fmt.Errorf("printing.EnqueueCheckerSlip: create job: %w", err)
		}
	}
	go s.DispatchPendingForOutlet(context.Background(), orderRow.OutletID)
	return nil
}

// DispatchPendingForOutlet sends all pending/unacked print jobs to connected outlet Print Agents.
func (s *Service) DispatchPendingForOutlet(ctx context.Context, outletID uuid.UUID) {
	if s.hub == nil || !s.hub.IsPrintAgentOnline(outletID) {
		return
	}

	jobs, err := s.queries.ListPendingPrintJobsByOutlet(ctx, outletID)
	if err != nil {
		if s.log != nil {
			s.log.Warn("printing.DispatchPendingForOutlet: list pending failed", "outlet_id", outletID, "err", err)
		}
		return
	}

	for _, job := range jobs {
		var doc PrintDocumentPayload
		if err := json.Unmarshal(job.Payload, &doc); err != nil {
			if s.log != nil {
				s.log.Warn("printing.DispatchPendingForOutlet: unmarshal payload failed", "job_id", job.ID, "err", err)
			}
			continue
		}

		sent := s.hub.SendToPrintAgent(outletID, ws.Event{
			Type:     ws.EventPrintJobDispatch,
			OutletID: outletID,
			Payload: DispatchEnvelope{
				PrintJobID:       job.ID,
				JobType:          job.JobType,
				PrinterName:      job.PrinterName,
				ConnectionType:   job.ConnectionType,
				ConnectionTarget: job.ConnectionTarget,
				PaperWidthMM:     job.PaperWidthMm,
				Copies:           job.Copies,
				Document:         doc,
			},
		})
		if sent {
			if _, err := s.queries.MarkPrintJobDispatched(ctx, db.MarkPrintJobDispatchedParams{
				OutletID: outletID,
				ID:       job.ID,
			}); err != nil && s.log != nil {
				s.log.Warn("printing.DispatchPendingForOutlet: mark dispatched failed", "job_id", job.ID, "err", err)
			}
		}
	}
}

// HandleAgentAck persists PRINTED or FAILED acknowledgement from the local Print Agent.
func (s *Service) HandleAgentAck(ctx context.Context, outletID, printJobID uuid.UUID, status, lastError string) error {
	cleanStatus := strings.ToUpper(strings.TrimSpace(status))
	if cleanStatus != "PRINTED" && cleanStatus != "FAILED" {
		return fmt.Errorf("printing.HandleAgentAck: invalid status %q", status)
	}
	if _, err := s.queries.UpdatePrintJobAck(ctx, db.UpdatePrintJobAckParams{
		OutletID:  outletID,
		ID:        printJobID,
		Status:    cleanStatus,
		LastError: strings.TrimSpace(lastError),
	}); err != nil {
		return fmt.Errorf("printing.HandleAgentAck: update print job: %w", err)
	}
	return nil
}

// CreateAgent registers a new outlet Print Agent and returns its one-time raw secret key.
func (s *Service) CreateAgent(ctx context.Context, outletID uuid.UUID, name string) (*CreateAgentResult, error) {
	rawBytes := make([]byte, 24)
	if _, err := rand.Read(rawBytes); err != nil {
		return nil, fmt.Errorf("printing.CreateAgent: generate key: %w", err)
	}
	rawKey := "pa_" + hex.EncodeToString(rawBytes)
	sum := sha256.Sum256([]byte(rawKey))

	row, err := s.queries.CreatePrintAgent(ctx, db.CreatePrintAgentParams{
		OutletID:     outletID,
		Name:         strings.TrimSpace(name),
		AgentKeyHash: hex.EncodeToString(sum[:]),
	})
	if err != nil {
		return nil, fmt.Errorf("printing.CreateAgent: insert: %w", err)
	}
	return &CreateAgentResult{Agent: row, AgentKey: rawKey}, nil
}

// ListAgents returns print agents configured for an outlet.
func (s *Service) ListAgents(ctx context.Context, outletID uuid.UUID) ([]db.PrintAgent, error) {
	rows, err := s.queries.ListPrintAgentsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("printing.ListAgents: %w", err)
	}
	return rows, nil
}

// ListPrinters returns printers configured for an outlet.
func (s *Service) ListPrinters(ctx context.Context, outletID uuid.UUID) ([]db.Printer, error) {
	rows, err := s.queries.ListPrintersByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("printing.ListPrinters: %w", err)
	}
	return rows, nil
}

// CreatePrinter creates a thermal printer record for an outlet.
func (s *Service) CreatePrinter(ctx context.Context, outletID uuid.UUID, in CreatePrinterInput) (db.Printer, error) {
	copies := in.Copies
	if copies <= 0 {
		copies = 1
	}
	row, err := s.queries.CreatePrinter(ctx, db.CreatePrinterParams{
		OutletID:         outletID,
		PrintAgentID:     in.PrintAgentID,
		StationID:        in.StationID,
		Name:             strings.TrimSpace(in.Name),
		Role:             in.Role,
		ConnectionType:   in.ConnectionType,
		ConnectionTarget: strings.TrimSpace(in.ConnectionTarget),
		PaperWidthMm:     in.PaperWidthMM,
		Copies:           copies,
		IsActive:         true,
	})
	if err != nil {
		return db.Printer{}, fmt.Errorf("printing.CreatePrinter: insert: %w", err)
	}
	return row, nil
}

// EnqueueTestPrint creates and immediately dispatches a TEST_PRINT job to a printer.
func (s *Service) EnqueueTestPrint(ctx context.Context, outletID, printerID uuid.UUID) (db.PrintJob, error) {
	pr, err := s.queries.GetPrinterByID(ctx, db.GetPrinterByIDParams{
		OutletID: outletID,
		ID:       printerID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.PrintJob{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Printer tidak ditemukan.", nil, err)
		}
		return db.PrintJob{}, fmt.Errorf("printing.EnqueueTestPrint: lookup printer: %w", err)
	}

	outletRow, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		return db.PrintJob{}, fmt.Errorf("printing.EnqueueTestPrint: lookup outlet: %w", err)
	}

	jobType := "TEST_PRINT"
	footer := "Koneksi printer ESC/POS berfungsi normal."
	testItems := []PrintLineItem(nil)
	if pr.Role == "CUP_STICKER" {
		jobType = "CUP_STICKER"
		footer = "Test TSPL Cup Sticker OK"
		testItems = []PrintLineItem{
			{
				Name:      "Es Kopi Susu Gula Aren",
				Quantity:  1,
				Modifiers: []string{"Oat Milk", "Less Ice", "50% Sugar"},
				Notes:     "TEST LABEL",
			},
		}
	}

	doc := PrintDocumentPayload{
		OutletName:    outletRow.Name,
		OutletAddress: outletRow.Address,
		OrderNumber:   "TEST-PRINT",
		QueueNumber:   1,
		TableLabel:    pr.Name,
		CustomerName:  "Tamu Uji",
		Items:         testItems,
		FooterText:    footer,
		CreatedAt:     time.Now().UTC(),
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		return db.PrintJob{}, fmt.Errorf("printing.EnqueueTestPrint: marshal: %w", err)
	}

	job, err := s.queries.CreatePrintJob(ctx, db.CreatePrintJobParams{
		OutletID:  outletID,
		PrinterID: pr.ID,
		JobType:   jobType,
		Payload:   raw,
	})
	if err != nil {
		return db.PrintJob{}, fmt.Errorf("printing.EnqueueTestPrint: create job: %w", err)
	}

	go s.DispatchPendingForOutlet(context.Background(), outletID)
	return job, nil
}

// EnqueueShiftSummaryJobTx enqueues a SHIFT_SUMMARY thermal receipt to active cashier printers upon shift close.
func (s *Service) EnqueueShiftSummaryJobTx(
	ctx context.Context,
	qtx *db.Queries,
	outletID uuid.UUID,
	cashierName string,
	openingIDR, cashSalesIDR, cashInIDR, cashOutIDR, expectedIDR, actualIDR, varianceIDR int64,
	notes string,
) error {
	outletRow, err := qtx.GetOutletByID(ctx, outletID)
	if err != nil {
		return fmt.Errorf("printing.EnqueueShiftSummaryJobTx: get outlet: %w", err)
	}
	receiptPrinters, err := qtx.ListActivePrintersByOutletAndRole(ctx, db.ListActivePrintersByOutletAndRoleParams{
		OutletID: outletID,
		Role:     "CASHIER_RECEIPT",
	})
	if err != nil {
		return fmt.Errorf("printing.EnqueueShiftSummaryJobTx: list receipt printers: %w", err)
	}
	if len(receiptPrinters) == 0 {
		return nil
	}

	doc := PrintDocumentPayload{
		OutletName:    outletRow.Name,
		OutletAddress: outletRow.Address,
		OrderNumber:   "SHIFT-SUMMARY",
		TableLabel:    "TUTUP SHIFT KASIR",
		CustomerName:  cashierName,
		Items: []PrintLineItem{
			{Name: "Modal Awal", Quantity: 1, LineTotal: openingIDR},
			{Name: "Penjualan Tunai", Quantity: 1, LineTotal: cashSalesIDR},
			{Name: "Kas Masuk", Quantity: 1, LineTotal: cashInIDR},
			{Name: "Kas Keluar", Quantity: 1, LineTotal: cashOutIDR},
			{Name: "Kas Diharapkan", Quantity: 1, LineTotal: expectedIDR},
			{Name: "Kas Aktual Laci", Quantity: 1, LineTotal: actualIDR},
		},
		GrandTotalIDR: actualIDR,
		RoundingIDR:   varianceIDR,
		PaymentMethod: "SHIFT_RECONCILIATION",
		FooterText:    strings.TrimSpace(notes),
		CreatedAt:     time.Now().UTC(),
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		return fmt.Errorf("printing.EnqueueShiftSummaryJobTx: marshal: %w", err)
	}
	for _, pr := range receiptPrinters {
		if _, err := qtx.CreatePrintJob(ctx, db.CreatePrintJobParams{
			OutletID:  outletID,
			PrinterID: pr.ID,
			JobType:   "SHIFT_SUMMARY",
			Payload:   raw,
		}); err != nil {
			return fmt.Errorf("printing.EnqueueShiftSummaryJobTx: create job: %w", err)
		}
	}
	return nil
}

package kitchen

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
	"github.com/jackc/pgx/v5/pgxpool"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/ws"
)

// TicketModifierDetail highlights modifier choices on a KDS card.
type TicketModifierDetail struct {
	GroupName string `json:"group_name"`
	Name      string `json:"name"`
}

// TicketItemDetail represents one dish line inside a KDS ticket card.
type TicketItemDetail struct {
	OrderItemID     uuid.UUID              `json:"order_item_id"`
	ProductID       uuid.UUID              `json:"product_id"`
	ProductName     string                 `json:"product_name"`
	Quantity        int32                  `json:"quantity"`
	PricingUnit     string                 `json:"pricing_unit"`
	WeightGrams     int32                  `json:"weight_grams"`
	WeightConfirmed bool                   `json:"weight_confirmed"`
	ServedAt        *time.Time             `json:"served_at,omitempty"`
	Notes           string                 `json:"notes"`
	Status          string                 `json:"status"`
	Modifiers       []TicketModifierDetail `json:"modifiers"`
}

// TicketCardView is the full ticket representation rendered on the KDS screen.
type TicketCardView struct {
	ID               uuid.UUID          `json:"id"`
	OutletID         uuid.UUID          `json:"outlet_id"`
	OrderID          uuid.UUID          `json:"order_id"`
	OrderNumber      string             `json:"order_number"`
	OrderChannel     string             `json:"order_channel"`
	CustomerName     string             `json:"customer_name"`
	StationID        uuid.UUID          `json:"station_id"`
	StationName      string             `json:"station_name"`
	StationCode      string             `json:"station_code"`
	BatchNo          int16              `json:"batch_no"`
	QueueNumber      int32              `json:"queue_number"`
	TableLabel       string             `json:"table_label"`
	Status           string             `json:"status"`
	SequenceID       int64              `json:"sequence_id"`
	QueuedAt         time.Time          `json:"queued_at"`
	CookingStartedAt *time.Time         `json:"cooking_started_at,omitempty"`
	ReadyAt          *time.Time         `json:"ready_at,omitempty"`
	Items            []TicketItemDetail `json:"items"`
}

// KDSBoardResponse is returned by GET /api/v1/outlets/:outlet_id/kds/tickets.
type KDSBoardResponse struct {
	OutletID         uuid.UUID            `json:"outlet_id"`
	LatestSequenceID int64                `json:"latest_sequence_id"`
	PrintAgentOnline bool                 `json:"print_agent_online"`
	Thresholds       outlet.KDSThresholds `json:"thresholds"`
	Stations         []db.KitchenStation  `json:"stations"`
	Tickets          []TicketCardView     `json:"tickets"`
}

// QueueDisplayEntry represents one order number on the public Queue TV Display.
type QueueDisplayEntry struct {
	OrderNumber  string    `json:"order_number"`
	QueueNumber  int32     `json:"queue_number"`
	TableLabel   string    `json:"table_label,omitempty"`
	CustomerName string    `json:"customer_name,omitempty"`
	OrderChannel string    `json:"order_channel"`
	UpdatedAt    time.Time `json:"updated_at"`
}

// QueueDisplayResponse powers the two-column Queue TV Display (Sedang Disiapkan | Siap Diambil).
type QueueDisplayResponse struct {
	OutletID         uuid.UUID           `json:"outlet_id"`
	OutletName       string              `json:"outlet_name"`
	OutletSlug       string              `json:"outlet_slug"`
	LatestSequenceID int64               `json:"latest_sequence_id"`
	Preparing        []QueueDisplayEntry `json:"preparing"`
	Ready            []QueueDisplayEntry `json:"ready"`
}

// Service implements KDS state transitions, sequence tracking, and Queue Display feeds.
type Service struct {
	pool      *pgxpool.Pool
	queries   *db.Queries
	outletSvc *outlet.Service
	hub       *ws.Hub
	log       *slog.Logger
}

// NewService creates a kitchen Service.
func NewService(
	pool *pgxpool.Pool,
	outletSvc *outlet.Service,
	hub *ws.Hub,
	log *slog.Logger,
) *Service {
	var q *db.Queries
	if pool != nil {
		q = db.New(pool)
	}
	return &Service{
		pool:      pool,
		queries:   q,
		outletSvc: outletSvc,
		hub:       hub,
		log:       log,
	}
}

// IsValidStatusTransition enforces the strict KDS state machine: QUEUED -> COOKING -> READY -> SERVED.
func IsValidStatusTransition(current, next string) bool {
	switch current {
	case "QUEUED":
		return next == "COOKING" || next == "CANCELLED"
	case "COOKING":
		return next == "READY" || next == "CANCELLED"
	case "READY":
		return next == "SERVED"
	default:
		return false
	}
}

// ListTickets loads active KDS tickets (optionally filtered by station_id and since_sequence_id).
func (s *Service) ListTickets(
	ctx context.Context,
	outletID uuid.UUID,
	stationID *uuid.UUID,
	sinceSequenceID int64,
) (*KDSBoardResponse, error) {
	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("kitchen.ListTickets: load settings: %w", err)
	}

	stations, err := s.queries.ListKitchenStationsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("kitchen.ListTickets: list stations: %w", err)
	}

	type baseRow struct {
		ID               uuid.UUID
		OutletID         uuid.UUID
		OrderID          uuid.UUID
		OrderNumber      string
		OrderChannel     string
		CustomerName     string
		StationID        uuid.UUID
		StationName      string
		StationCode      string
		BatchNo          int16
		QueueNumber      int32
		TableLabel       string
		Status           string
		SequenceID       int64
		QueuedAt         time.Time
		CookingStartedAt *time.Time
		ReadyAt          *time.Time
	}

	rows := make([]baseRow, 0)
	if stationID != nil {
		raw, err := s.queries.ListActiveKitchenTicketsByStation(ctx, db.ListActiveKitchenTicketsByStationParams{
			OutletID:   outletID,
			StationID:  *stationID,
			SequenceID: sinceSequenceID,
		})
		if err != nil {
			return nil, fmt.Errorf("kitchen.ListTickets: query by station: %w", err)
		}
		for _, r := range raw {
			rows = append(rows, baseRow{
				ID: r.ID, OutletID: r.OutletID, OrderID: r.OrderID, OrderNumber: r.OrderNumber,
				OrderChannel: r.OrderChannel, CustomerName: r.CustomerName, StationID: r.StationID,
				StationName: r.StationName, StationCode: r.StationCode, BatchNo: r.BatchNo,
				QueueNumber: r.QueueNumber, TableLabel: r.TableLabel, Status: r.Status,
				SequenceID: r.SequenceID, QueuedAt: r.QueuedAt, CookingStartedAt: r.CookingStartedAt, ReadyAt: r.ReadyAt,
			})
		}
	} else {
		raw, err := s.queries.ListActiveKitchenTicketsByOutlet(ctx, db.ListActiveKitchenTicketsByOutletParams{
			OutletID:   outletID,
			SequenceID: sinceSequenceID,
		})
		if err != nil {
			return nil, fmt.Errorf("kitchen.ListTickets: query by outlet: %w", err)
		}
		for _, r := range raw {
			rows = append(rows, baseRow{
				ID: r.ID, OutletID: r.OutletID, OrderID: r.OrderID, OrderNumber: r.OrderNumber,
				OrderChannel: r.OrderChannel, CustomerName: r.CustomerName, StationID: r.StationID,
				StationName: r.StationName, StationCode: r.StationCode, BatchNo: r.BatchNo,
				QueueNumber: r.QueueNumber, TableLabel: r.TableLabel, Status: r.Status,
				SequenceID: r.SequenceID, QueuedAt: r.QueuedAt, CookingStartedAt: r.CookingStartedAt, ReadyAt: r.ReadyAt,
			})
		}
	}

	ticketIDs := make([]uuid.UUID, 0, len(rows))
	var latestSeq int64 = sinceSequenceID
	for _, r := range rows {
		ticketIDs = append(ticketIDs, r.ID)
		if r.SequenceID > latestSeq {
			latestSeq = r.SequenceID
		}
	}

	itemsByTicket := make(map[uuid.UUID][]TicketItemDetail, len(rows))
	if len(ticketIDs) > 0 {
		itemRows, err := s.queries.ListKitchenTicketItemsByTicketIDs(ctx, db.ListKitchenTicketItemsByTicketIDsParams{
			OutletID:  outletID,
			TicketIds: ticketIDs,
		})
		if err != nil {
			return nil, fmt.Errorf("kitchen.ListTickets: batch load ticket items: %w", err)
		}

		orderItemIDs := make([]uuid.UUID, 0, len(itemRows))
		for _, ir := range itemRows {
			orderItemIDs = append(orderItemIDs, ir.OrderItemID)
		}

		modsByItem := make(map[uuid.UUID][]TicketModifierDetail)
		if len(orderItemIDs) > 0 {
			modRows, err := s.queries.ListOrderItemModifiersByItemIDs(ctx, db.ListOrderItemModifiersByItemIDsParams{
				OutletID:     outletID,
				OrderItemIds: orderItemIDs,
			})
			if err != nil {
				return nil, fmt.Errorf("kitchen.ListTickets: batch load modifiers: %w", err)
			}
			for _, m := range modRows {
				modsByItem[m.OrderItemID] = append(modsByItem[m.OrderItemID], TicketModifierDetail{
					GroupName: m.ModifierGroupNameSnapshot,
					Name:      m.ModifierNameSnapshot,
				})
			}
		}

		for _, ir := range itemRows {
			mods := modsByItem[ir.OrderItemID]
			if mods == nil {
				mods = []TicketModifierDetail{}
			}
			itemsByTicket[ir.KitchenTicketID] = append(itemsByTicket[ir.KitchenTicketID], TicketItemDetail{
				OrderItemID:     ir.OrderItemID,
				ProductID:       ir.ProductID,
				ProductName:     ir.ProductNameSnapshot,
				Quantity:        ir.Quantity,
				PricingUnit:     ir.PricingUnitSnapshot,
				WeightGrams:     ir.WeightGrams,
				WeightConfirmed: ir.WeightConfirmed,
				ServedAt:        ir.ServedAt,
				Notes:           ir.Notes,
				Status:          ir.Status,
				Modifiers:       mods,
			})
		}
	}

	cards := make([]TicketCardView, 0, len(rows))
	for _, r := range rows {
		items := itemsByTicket[r.ID]
		if items == nil {
			items = []TicketItemDetail{}
		}
		cards = append(cards, TicketCardView{
			ID:               r.ID,
			OutletID:         r.OutletID,
			OrderID:          r.OrderID,
			OrderNumber:      r.OrderNumber,
			OrderChannel:     r.OrderChannel,
			CustomerName:     r.CustomerName,
			StationID:        r.StationID,
			StationName:      r.StationName,
			StationCode:      r.StationCode,
			BatchNo:          r.BatchNo,
			QueueNumber:      r.QueueNumber,
			TableLabel:       r.TableLabel,
			Status:           r.Status,
			SequenceID:       r.SequenceID,
			QueuedAt:         r.QueuedAt,
			CookingStartedAt: r.CookingStartedAt,
			ReadyAt:          r.ReadyAt,
			Items:            items,
		})
	}

	agentOnline := false
	if s.hub != nil {
		agentOnline = s.hub.IsPrintAgentOnline(outletID)
	}

	return &KDSBoardResponse{
		OutletID:         outletID,
		LatestSequenceID: latestSeq,
		PrintAgentOnline: agentOnline,
		Thresholds:       settingsCfg.KDSThresholds,
		Stations:         stations,
		Tickets:          cards,
	}, nil
}

// TransitionTicketStatus validates and applies a state transition atomically inside pgx.Tx,
// syncs the parent order status when all tickets finish, and broadcasts WebSocket updates.
func (s *Service) TransitionTicketStatus(
	ctx context.Context,
	outletID, ticketID uuid.UUID,
	nextStatus string,
) (*TicketCardView, error) {
	cleanNext := strings.ToUpper(strings.TrimSpace(nextStatus))

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("kitchen.TransitionTicketStatus: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("kitchen.TransitionTicketStatus: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	current, err := qtx.GetKitchenTicketByIDAndOutlet(ctx, db.GetKitchenTicketByIDAndOutletParams{
		OutletID: outletID,
		ID:       ticketID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Tiket dapur tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("kitchen.TransitionTicketStatus: lookup ticket: %w", err)
	}

	if !IsValidStatusTransition(current.Status, cleanNext) {
		return nil, response.NewAppError(
			http.StatusUnprocessableEntity,
			"MODE_RULE_VIOLATION",
			fmt.Sprintf("Transisi status tiket tidak diizinkan: %s -> %s.", current.Status, cleanNext),
			map[string]any{"current_status": current.Status, "requested_status": cleanNext},
			nil,
		)
	}

	nextSeq, err := qtx.NextOutletEventSequence(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("kitchen.TransitionTicketStatus: next sequence: %w", err)
	}

	updated, err := qtx.UpdateKitchenTicketStatus(ctx, db.UpdateKitchenTicketStatusParams{
		OutletID:   outletID,
		ID:         ticketID,
		Status:     cleanNext,
		SequenceID: nextSeq,
	})
	if err != nil {
		return nil, fmt.Errorf("kitchen.TransitionTicketStatus: update ticket: %w", err)
	}

	// Sync parent order status based on all tickets belonging to this order.
	siblingTickets, err := qtx.ListKitchenTicketsByOrder(ctx, db.ListKitchenTicketsByOrderParams{
		OutletID: outletID,
		OrderID:  current.OrderID,
	})
	if err != nil {
		return nil, fmt.Errorf("kitchen.TransitionTicketStatus: list order tickets: %w", err)
	}

	allReadyOrServed := len(siblingTickets) > 0
	allServed := len(siblingTickets) > 0
	for _, st := range siblingTickets {
		if st.Status != "READY" && st.Status != "SERVED" {
			allReadyOrServed = false
		}
		if st.Status != "SERVED" {
			allServed = false
		}
	}

	if allServed {
		orderRow, oErr := qtx.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
			OutletID: outletID,
			ID:       current.OrderID,
		})
		if oErr != nil {
			return nil, fmt.Errorf("kitchen.TransitionTicketStatus: lookup order: %w", oErr)
		}
		targetOrderStatus := "COMPLETED"
		// Keep unpaid OPEN_BILL orders visible in POS/Waiter/TableBill until final settlement.
		if orderRow.BillingMode == "OPEN_BILL" && orderRow.PaymentStatus != "PAID" {
			targetOrderStatus = "READY"
		}
		if _, err := qtx.UpdateOrderStatusByOutlet(ctx, db.UpdateOrderStatusByOutletParams{
			OutletID: outletID,
			ID:       current.OrderID,
			Status:   targetOrderStatus,
		}); err != nil {
			return nil, fmt.Errorf("kitchen.TransitionTicketStatus: sync order %s: %w", targetOrderStatus, err)
		}
	} else if allReadyOrServed {
		if _, err := qtx.UpdateOrderStatusByOutlet(ctx, db.UpdateOrderStatusByOutletParams{
			OutletID: outletID,
			ID:       current.OrderID,
			Status:   "READY",
		}); err != nil {
			return nil, fmt.Errorf("kitchen.TransitionTicketStatus: sync order READY: %w", err)
		}
	}

	outletRow, err := qtx.GetOutletByID(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("kitchen.TransitionTicketStatus: lookup outlet: %w", err)
	}

	// Assemble item details for the broadcast card.
	itemRows, err := qtx.ListKitchenTicketItemsByTicketIDs(ctx, db.ListKitchenTicketItemsByTicketIDsParams{
		OutletID:  outletID,
		TicketIds: []uuid.UUID{ticketID},
	})
	if err != nil {
		return nil, fmt.Errorf("kitchen.TransitionTicketStatus: list items: %w", err)
	}
	orderItemIDs := make([]uuid.UUID, 0, len(itemRows))
	for _, ir := range itemRows {
		orderItemIDs = append(orderItemIDs, ir.OrderItemID)
	}
	modsByItem := make(map[uuid.UUID][]TicketModifierDetail)
	if len(orderItemIDs) > 0 {
		modRows, err := qtx.ListOrderItemModifiersByItemIDs(ctx, db.ListOrderItemModifiersByItemIDsParams{
			OutletID:     outletID,
			OrderItemIds: orderItemIDs,
		})
		if err != nil {
			return nil, fmt.Errorf("kitchen.TransitionTicketStatus: list modifiers: %w", err)
		}
		for _, m := range modRows {
			modsByItem[m.OrderItemID] = append(modsByItem[m.OrderItemID], TicketModifierDetail{
				GroupName: m.ModifierGroupNameSnapshot,
				Name:      m.ModifierNameSnapshot,
			})
		}
	}
	itemDetails := make([]TicketItemDetail, 0, len(itemRows))
	for _, ir := range itemRows {
		mods := modsByItem[ir.OrderItemID]
		if mods == nil {
			mods = []TicketModifierDetail{}
		}
		itemDetails = append(itemDetails, TicketItemDetail{
			OrderItemID:     ir.OrderItemID,
			ProductID:       ir.ProductID,
			ProductName:     ir.ProductNameSnapshot,
			Quantity:        ir.Quantity,
			PricingUnit:     ir.PricingUnitSnapshot,
			WeightGrams:     ir.WeightGrams,
			WeightConfirmed: ir.WeightConfirmed,
			ServedAt:        ir.ServedAt,
			Notes:           ir.Notes,
			Status:          ir.Status,
			Modifiers:       mods,
		})
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("kitchen.TransitionTicketStatus: commit tx: %w", err)
	}

	card := &TicketCardView{
		ID:               updated.ID,
		OutletID:         updated.OutletID,
		OrderID:          updated.OrderID,
		OrderNumber:      current.OrderNumber,
		OrderChannel:     current.OrderChannel,
		CustomerName:     current.CustomerName,
		StationID:        updated.StationID,
		StationName:      current.StationName,
		StationCode:      current.StationCode,
		BatchNo:          updated.BatchNo,
		QueueNumber:      updated.QueueNumber,
		TableLabel:       updated.TableLabel,
		Status:           updated.Status,
		SequenceID:       updated.SequenceID,
		QueuedAt:         updated.QueuedAt,
		CookingStartedAt: updated.CookingStartedAt,
		ReadyAt:          updated.ReadyAt,
		Items:            itemDetails,
	}

	if s.hub != nil {
		evt := ws.Event{
			Type:       ws.EventKDSTicketUpdated,
			OutletID:   outletID,
			SequenceID: updated.SequenceID,
			Timestamp:  time.Now().UTC(),
			Payload:    card,
		}
		stationID := updated.StationID
		s.hub.BroadcastOutlet(outletID, &stationID, evt)
		s.hub.BroadcastOrder(outletRow.Slug, current.OrderNumber, evt)
	}

	return card, nil
}

// GetQueueDisplay returns the two-column Queue TV feed (preparing vs ready) for outletID.
func (s *Service) GetQueueDisplay(ctx context.Context, outletID uuid.UUID) (*QueueDisplayResponse, error) {
	outletRow, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("kitchen.GetQueueDisplay: lookup outlet: %w", err)
	}
	return s.buildQueueDisplay(ctx, outletRow)
}

// GetPublicQueueDisplayBySlug returns the two-column Queue TV feed by public outlet slug.
func (s *Service) GetPublicQueueDisplayBySlug(ctx context.Context, slug string) (*QueueDisplayResponse, error) {
	outletRow, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("kitchen.GetPublicQueueDisplayBySlug: lookup outlet: %w", err)
	}
	return s.buildQueueDisplay(ctx, outletRow)
}

func (s *Service) buildQueueDisplay(ctx context.Context, outletRow db.Outlet) (*QueueDisplayResponse, error) {
	rows, err := s.queries.ListQueueDisplayOrdersByOutlet(ctx, outletRow.ID)
	if err != nil {
		return nil, fmt.Errorf("kitchen.buildQueueDisplay: query: %w", err)
	}

	preparing := make([]QueueDisplayEntry, 0)
	ready := make([]QueueDisplayEntry, 0)
	var maxSeq int64

	for _, r := range rows {
		if r.MaxSequenceID > maxSeq {
			maxSeq = r.MaxSequenceID
		}
		entry := QueueDisplayEntry{
			OrderNumber:  r.OrderNumber,
			QueueNumber:  r.QueueNumber,
			TableLabel:   r.TableLabel,
			CustomerName: r.CustomerName,
			OrderChannel: r.OrderChannel,
			UpdatedAt:    r.LatestUpdatedAt,
		}
		if r.AllReady && !r.AnyPreparing {
			ready = append(ready, entry)
		} else {
			preparing = append(preparing, entry)
		}
	}

	return &QueueDisplayResponse{
		OutletID:         outletRow.ID,
		OutletName:       outletRow.Name,
		OutletSlug:       outletRow.Slug,
		LatestSequenceID: maxSeq,
		Preparing:        preparing,
		Ready:            ready,
	}, nil
}

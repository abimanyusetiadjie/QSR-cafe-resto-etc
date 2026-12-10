package kitchen

import (
	"context"
	"fmt"

	"github.com/google/uuid"

	"qsr-o2o/api/internal/db"
)

// BuildTicketCardsForOrder builds complete TicketCardView structs (with items, modifiers, notes,
// station metadata, and order info) so WebSocket KDS_TICKET_CREATED events can render instantly
// on KDS screens without waiting for an extra HTTP round-trip.
func BuildTicketCardsForOrder(
	ctx context.Context,
	q db.Querier,
	orderRow db.Order,
	tickets []db.KitchenTicket,
) ([]TicketCardView, error) {
	if len(tickets) == 0 {
		return nil, nil
	}

	stations, err := q.ListKitchenStationsByOutlet(ctx, orderRow.OutletID)
	if err != nil {
		return nil, fmt.Errorf("kitchen.BuildTicketCardsForOrder: list stations: %w", err)
	}
	stationMap := make(map[uuid.UUID]db.KitchenStation, len(stations))
	for _, st := range stations {
		stationMap[st.ID] = st
	}

	ticketIDs := make([]uuid.UUID, 0, len(tickets))
	for _, tk := range tickets {
		ticketIDs = append(ticketIDs, tk.ID)
	}

	itemRows, err := q.ListKitchenTicketItemsByTicketIDs(ctx, db.ListKitchenTicketItemsByTicketIDsParams{
		OutletID:  orderRow.OutletID,
		TicketIds: ticketIDs,
	})
	if err != nil {
		return nil, fmt.Errorf("kitchen.BuildTicketCardsForOrder: list ticket items: %w", err)
	}

	orderItemIDs := make([]uuid.UUID, 0, len(itemRows))
	for _, ir := range itemRows {
		orderItemIDs = append(orderItemIDs, ir.OrderItemID)
	}

	modsByItem := make(map[uuid.UUID][]TicketModifierDetail)
	if len(orderItemIDs) > 0 {
		modRows, err := q.ListOrderItemModifiersByItemIDs(ctx, db.ListOrderItemModifiersByItemIDsParams{
			OutletID:     orderRow.OutletID,
			OrderItemIds: orderItemIDs,
		})
		if err != nil {
			return nil, fmt.Errorf("kitchen.BuildTicketCardsForOrder: list item modifiers: %w", err)
		}
		for _, m := range modRows {
			modsByItem[m.OrderItemID] = append(modsByItem[m.OrderItemID], TicketModifierDetail{
				GroupName: m.ModifierGroupNameSnapshot,
				Name:      m.ModifierNameSnapshot,
			})
		}
	}

	itemsByTicket := make(map[uuid.UUID][]TicketItemDetail, len(tickets))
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

	cards := make([]TicketCardView, 0, len(tickets))
	for _, tk := range tickets {
		st := stationMap[tk.StationID]
		items := itemsByTicket[tk.ID]
		if items == nil {
			items = []TicketItemDetail{}
		}
		cards = append(cards, TicketCardView{
			ID:               tk.ID,
			OutletID:         tk.OutletID,
			OrderID:          tk.OrderID,
			OrderNumber:      orderRow.OrderNumber,
			OrderChannel:     orderRow.OrderChannel,
			CustomerName:     orderRow.CustomerName,
			StationID:        tk.StationID,
			StationName:      st.Name,
			StationCode:      st.Code,
			BatchNo:          tk.BatchNo,
			QueueNumber:      tk.QueueNumber,
			TableLabel:       tk.TableLabel,
			Status:           tk.Status,
			SequenceID:       tk.SequenceID,
			QueuedAt:         tk.QueuedAt,
			CookingStartedAt: tk.CookingStartedAt,
			ReadyAt:          tk.ReadyAt,
			Items:            items,
		})
	}
	return cards, nil
}

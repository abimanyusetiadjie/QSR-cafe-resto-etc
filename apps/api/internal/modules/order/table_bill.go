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
	"qsr-o2o/api/internal/pkg/response"
)

// PublicTableBillOrderSummary represents one active order on a dining table's running Open Bill.
type PublicTableBillOrderSummary struct {
	ID               uuid.UUID           `json:"id"`
	OrderNumber      string              `json:"order_number"`
	QueueNumber      int32               `json:"queue_number"`
	Status           string              `json:"status"`
	PaymentStatus    string              `json:"payment_status"`
	SubtotalIDR      int64               `json:"subtotal_idr"`
	DiscountIDR      int64               `json:"discount_idr"`
	ServiceChargeIDR int64               `json:"service_charge_idr"`
	TaxPB1IDR        int64               `json:"tax_pb1_idr"`
	RoundingIDR      int64               `json:"rounding_idr"`
	GrandTotalIDR    int64               `json:"grand_total_idr"`
	PaidTotalIDR     int64               `json:"paid_total_idr"`
	CreatedAt        time.Time           `json:"created_at"`
	Items            []OrderItemView     `json:"items"`
	KitchenTickets   []KitchenTicketView `json:"kitchen_tickets"`
}

// PublicTableBillView exposes the running Open Bill summary for a specific dining table QR or session.
type PublicTableBillView struct {
	HasActiveSession     bool                          `json:"has_active_session"`
	TableLabel           string                        `json:"table_label,omitempty"`
	TaxLabel             string                        `json:"tax_label"`
	SessionID            *uuid.UUID                    `json:"session_id,omitempty"`
	DownPaymentIDR       int64                         `json:"down_payment_idr"`
	DPAppliedIDR         int64                         `json:"dp_applied_idr"`
	GuestNotes           string                        `json:"guest_notes,omitempty"`
	TotalItemsCount      int32                         `json:"total_items_count"`
	RunningSubtotalIDR   int64                         `json:"running_subtotal_idr"`
	RunningDiscountIDR   int64                         `json:"running_discount_idr"`
	RunningServiceIDR    int64                         `json:"running_service_idr"`
	RunningTaxPB1IDR     int64                         `json:"running_tax_pb1_idr"`
	RunningGrandTotalIDR int64                         `json:"running_grand_total_idr"`
	PaidTotalIDR         int64                         `json:"paid_total_idr"`
	RemainingDueIDR      int64                         `json:"remaining_due_idr"`
	Orders               []PublicTableBillOrderSummary `json:"orders"`
}

// GetPublicTableBill returns the active Open Bill running totals for a table token or session token.
func (s *Service) GetPublicTableBill(ctx context.Context, slug, tableToken, sessionToken string) (*PublicTableBillView, error) {
	o, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.GetPublicTableBill: lookup outlet: %w", err)
	}

	var session db.TableSession
	var hasSession bool
	var resolvedTableID *uuid.UUID
	var tableLabel string

	cleanSession := strings.TrimSpace(sessionToken)
	cleanTable := strings.TrimSpace(tableToken)

	if cleanSession != "" {
		sess, sessErr := s.queries.GetActiveTableSessionByToken(ctx, db.GetActiveTableSessionByTokenParams{
			OutletID:     o.ID,
			SessionToken: cleanSession,
		})
		if sessErr == nil {
			session = sess
			hasSession = true
			tid := sess.TableID
			resolvedTableID = &tid
			if tbl, tblErr := s.queries.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
				OutletID: o.ID,
				ID:       sess.TableID,
			}); tblErr == nil {
				tableLabel = tbl.Label
			}
		} else if !errors.Is(sessErr, pgx.ErrNoRows) {
			return nil, fmt.Errorf("order.GetPublicTableBill: lookup session by token: %w", sessErr)
		}
	}

	if !hasSession && cleanTable != "" {
		tbl, tblErr := s.queries.GetDiningTableByStaticToken(ctx, db.GetDiningTableByStaticTokenParams{
			OutletID:      o.ID,
			StaticQrToken: cleanTable,
		})
		if tblErr == nil {
			tid := tbl.ID
			resolvedTableID = &tid
			tableLabel = tbl.Label
			sess, sessErr := s.queries.GetOpenTableSessionByTableID(ctx, db.GetOpenTableSessionByTableIDParams{
				OutletID: o.ID,
				TableID:  tbl.ID,
			})
			if sessErr == nil {
				session = sess
				hasSession = true
			} else if !errors.Is(sessErr, pgx.ErrNoRows) {
				return nil, fmt.Errorf("order.GetPublicTableBill: lookup session by table: %w", sessErr)
			}
		} else if !errors.Is(tblErr, pgx.ErrNoRows) {
			return nil, fmt.Errorf("order.GetPublicTableBill: lookup table by token: %w", tblErr)
		}
	}

	if !hasSession && resolvedTableID == nil {
		return &PublicTableBillView{
			HasActiveSession: false,
			TableLabel:       tableLabel,
			Orders:           []PublicTableBillOrderSummary{},
		}, nil
	}

	var activeOrders []db.Order
	var sessIDPtr *uuid.UUID
	if hasSession {
		sid := session.ID
		sessIDPtr = &sid
		activeOrders, err = s.queries.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
			OutletID:       o.ID,
			TableSessionID: &session.ID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.GetPublicTableBill: list session orders: %w", err)
		}
	}
	if len(activeOrders) == 0 && resolvedTableID != nil {
		activeOrders, err = s.queries.ListActiveUnpaidOrdersByTableID(ctx, db.ListActiveUnpaidOrdersByTableIDParams{
			OutletID: o.ID,
			TableID:  resolvedTableID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.GetPublicTableBill: list table orders: %w", err)
		}
	}

	taxLabel := "PB1"
	if settingsCfg, sErr := s.outletSvc.GetSettings(ctx, o.ID); sErr == nil {
		taxLabel = settingsCfg.EffectiveTaxLabel()
	}

	view := &PublicTableBillView{
		HasActiveSession: len(activeOrders) > 0,
		TableLabel:       tableLabel,
		TaxLabel:         taxLabel,
		SessionID:        sessIDPtr,
		DownPaymentIDR:   session.DownPaymentIdr,
		DPAppliedIDR:     session.DpAppliedIdr,
		GuestNotes:       session.GuestNotes,
		Orders:           make([]PublicTableBillOrderSummary, 0, len(activeOrders)),
	}

	for _, ord := range activeOrders {
		rawItems, err := s.queries.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
			OutletID: o.ID,
			OrderID:  ord.ID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.GetPublicTableBill: list items: %w", err)
		}
		rawMods, err := s.queries.ListOrderItemModifiersByOrder(ctx, db.ListOrderItemModifiersByOrderParams{
			OutletID: o.ID,
			OrderID:  ord.ID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.GetPublicTableBill: list item modifiers: %w", err)
		}
		modsByItem := make(map[uuid.UUID][]OrderItemModifierView, len(rawItems))
		for _, rm := range rawMods {
			modsByItem[rm.OrderItemID] = append(modsByItem[rm.OrderItemID], OrderItemModifierView{
				ID:                rm.ID,
				ModifierID:        rm.ModifierID,
				ModifierGroupName: rm.ModifierGroupNameSnapshot,
				ModifierName:      rm.ModifierNameSnapshot,
				PriceDeltaIDR:     rm.PriceDeltaIdr,
			})
		}

		itemViews := make([]OrderItemView, 0, len(rawItems))
		for _, it := range rawItems {
			if it.Status == "VOIDED" {
				continue
			}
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
			view.TotalItemsCount += it.Quantity
		}

		rawTickets, err := s.queries.ListKitchenTicketsByOrder(ctx, db.ListKitchenTicketsByOrderParams{
			OutletID: o.ID,
			OrderID:  ord.ID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.GetPublicTableBill: list tickets: %w", err)
		}
		ticketViews := make([]KitchenTicketView, 0, len(rawTickets))
		for _, tk := range rawTickets {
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

		view.RunningSubtotalIDR += ord.SubtotalIdr
		view.RunningDiscountIDR += ord.DiscountIdr
		view.RunningServiceIDR += ord.ServiceChargeIdr
		view.RunningTaxPB1IDR += ord.TaxPb1Idr
		view.RunningGrandTotalIDR += ord.GrandTotalIdr
		view.PaidTotalIDR += ord.PaidTotalIdr

		view.Orders = append(view.Orders, PublicTableBillOrderSummary{
			ID:               ord.ID,
			OrderNumber:      ord.OrderNumber,
			QueueNumber:      ord.QueueNumber,
			Status:           ord.Status,
			PaymentStatus:    ord.PaymentStatus,
			SubtotalIDR:      ord.SubtotalIdr,
			DiscountIDR:      ord.DiscountIdr,
			ServiceChargeIDR: ord.ServiceChargeIdr,
			TaxPB1IDR:        ord.TaxPb1Idr,
			RoundingIDR:      ord.RoundingIdr,
			GrandTotalIDR:    ord.GrandTotalIdr,
			PaidTotalIDR:     ord.PaidTotalIdr,
			CreatedAt:        ord.CreatedAt,
			Items:            itemViews,
			KitchenTickets:   ticketViews,
		})
	}

	unappliedDP := session.DownPaymentIdr - session.DpAppliedIdr
	if unappliedDP < 0 {
		unappliedDP = 0
	}
	remaining := view.RunningGrandTotalIDR - view.PaidTotalIDR - unappliedDP
	if remaining < 0 {
		remaining = 0
	}
	view.RemainingDueIDR = remaining
	return view, nil
}

// GetPublicTableBill handles GET /api/v1/public/outlets/:slug/table-bill.
func (h *Handler) GetPublicTableBill(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	tableToken := r.URL.Query().Get("table_token")
	sessionToken := r.URL.Query().Get("session_token")

	bill, err := h.svc.GetPublicTableBill(r.Context(), slug, tableToken, sessionToken)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, bill)
}

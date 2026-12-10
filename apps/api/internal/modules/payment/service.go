package payment

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/crm"
	"qsr-o2o/api/internal/modules/foodcourt"
	"qsr-o2o/api/internal/modules/kitchen"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/printing"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/ws"
)

// MidtransWebhookPayload models Midtrans HTTP payment notification JSON.
type MidtransWebhookPayload struct {
	TransactionID     string `json:"transaction_id"`
	OrderID           string `json:"order_id"`
	StatusCode        string `json:"status_code"`
	GrossAmount       string `json:"gross_amount"`
	TransactionStatus string `json:"transaction_status"`
	FraudStatus       string `json:"fraud_status"`
	SignatureKey      string `json:"signature_key"`
}

// XenditWebhookPayload models Xendit QR payment callback JSON.
type XenditWebhookPayload struct {
	Event string `json:"event"`
	Data  struct {
		ID          string `json:"id"`
		ReferenceID string `json:"reference_id"`
		Status      string `json:"status"`
		Amount      int64  `json:"amount"`
	} `json:"data"`
}

// WebhookResult describes the outcome of webhook processing.
type WebhookResult struct {
	Duplicate bool   `json:"duplicate"`
	Status    string `json:"status"`
	OrderID   string `json:"order_id,omitempty"`
}

// Service resolves per-outlet gateways and processes payment webhooks atomically.
type Service struct {
	pool        *pgxpool.Pool
	queries     *db.Queries
	crypto      *config.Crypto
	hub         *ws.Hub
	printingSvc *printing.Service
	crmSvc      *crm.Service
	appEnv      string
	log         *slog.Logger
}

// NewService creates a payment Service.
func NewService(pool *pgxpool.Pool, crypto *config.Crypto, appEnv string, log *slog.Logger) *Service {
	var q *db.Queries
	if pool != nil {
		q = db.New(pool)
	}
	return &Service{
		pool:    pool,
		queries: q,
		crypto:  crypto,
		appEnv:  appEnv,
		log:     log,
	}
}

// SetRealtime attaches the WebSocket Hub and Printing Service for post-settlement broadcasts.
func (s *Service) SetRealtime(hub *ws.Hub, printingSvc *printing.Service) {
	s.hub = hub
	s.printingSvc = printingSvc
}

// SetCRM attaches the WhatsApp loyalty & WAHA service.
func (s *Service) SetCRM(crmSvc *crm.Service) {
	s.crmSvc = crmSvc
}

// CreateDynamicQRIS resolves the outlet's BYO gateway config and creates a QRIS invoice.
func (s *Service) CreateDynamicQRIS(ctx context.Context, outletID uuid.UUID, req QRISChargeRequest) (*QRISChargeResult, error) {
	return s.CreateDynamicQRISWithQuerier(ctx, s.queries, outletID, req)
}

// CreateDynamicQRISWithQuerier creates a QRIS invoice using the provided Querier (such as a pgx.Tx-bound qtx)
// to prevent pgxpool connection starvation deadlocks when called inside an active DB transaction.
func (s *Service) CreateDynamicQRISWithQuerier(ctx context.Context, q db.Querier, outletID uuid.UUID, req QRISChargeRequest) (*QRISChargeResult, error) {
	if q == nil {
		q = s.queries
	}
	cfgRow, err := q.GetActiveOutletPaymentConfig(ctx, outletID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			if s.appEnv != "production" {
				sim := &SimulatorGateway{ProviderName: "MIDTRANS"}
				return sim.CreateQRIS(ctx, req)
			}
			return nil, response.NewAppError(http.StatusUnprocessableEntity, "PAYMENT_GATEWAY_NOT_CONFIGURED", "Payment gateway outlet belum dikonfigurasi.", nil, err)
		}
		return nil, fmt.Errorf("payment.CreateDynamicQRIS: load payment config: %w", err)
	}

	serverKey, err := s.crypto.Decrypt(cfgRow.EncryptedServerKey)
	if err != nil {
		return nil, fmt.Errorf("payment.CreateDynamicQRIS: decrypt server key: %w", err)
	}

	if s.appEnv != "production" && strings.HasPrefix(serverKey, "SIM-") {
		sim := &SimulatorGateway{ProviderName: cfgRow.Provider}
		return sim.CreateQRIS(ctx, req)
	}

	switch cfgRow.Provider {
	case "MIDTRANS":
		if req.Acquirer == "" {
			req.Acquirer = cfgRow.QrisAcquirer
		}
		gw := &MidtransGateway{
			ServerKey:    serverKey,
			IsProduction: cfgRow.IsProduction,
		}
		return gw.CreateQRIS(ctx, req)
	case "XENDIT":
		gw := &XenditGateway{SecretKey: serverKey}
		return gw.CreateQRIS(ctx, req)
	default:
		return nil, fmt.Errorf("payment.CreateDynamicQRIS: unsupported provider %s", cfgRow.Provider)
	}
}

// HandleMidtransWebhook verifies signature BEFORE mutating DB, deduplicates external_event_id,
// marks payment & order PAID, splits kitchen tickets, enqueues print jobs, and broadcasts WS events.
func (s *Service) HandleMidtransWebhook(ctx context.Context, outletID uuid.UUID, rawBody []byte) (*WebhookResult, error) {
	var payload MidtransWebhookPayload
	if err := json.Unmarshal(rawBody, &payload); err != nil {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Payload webhook Midtrans tidak valid.", nil, err)
	}
	if payload.OrderID == "" || payload.SignatureKey == "" {
		return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Signature webhook Midtrans tidak lengkap.", nil, nil)
	}

	cfgRow, err := s.queries.GetOutletPaymentConfigByProvider(ctx, db.GetOutletPaymentConfigByProviderParams{
		OutletID: outletID,
		Provider: "MIDTRANS",
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Konfigurasi Midtrans outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("payment.HandleMidtransWebhook: lookup config: %w", err)
	}

	serverKey, err := s.crypto.Decrypt(cfgRow.EncryptedServerKey)
	if err != nil {
		return nil, fmt.Errorf("payment.HandleMidtransWebhook: decrypt server key: %w", err)
	}

	if !VerifyMidtransSignature(payload.OrderID, payload.StatusCode, payload.GrossAmount, serverKey, payload.SignatureKey) {
		return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Signature webhook Midtrans tidak valid.", nil, nil)
	}

	eventID := payload.TransactionID
	if eventID == "" {
		eventID = payload.OrderID + ":" + payload.TransactionStatus + ":" + payload.StatusCode
	}
	isSettled := payload.TransactionStatus == "settlement" ||
		(payload.TransactionStatus == "capture" && (payload.FraudStatus == "" || payload.FraudStatus == "accept"))

	return s.recordAndSettleWebhook(ctx, outletID, "MIDTRANS", eventID, payload.OrderID, rawBody, isSettled)
}

// HandleXenditWebhook verifies x-callback-token BEFORE mutating DB, deduplicates external_event_id,
// and settles the payment inside a single pgx.Tx.
func (s *Service) HandleXenditWebhook(ctx context.Context, outletID uuid.UUID, callbackToken string, rawBody []byte) (*WebhookResult, error) {
	if strings.TrimSpace(callbackToken) == "" {
		return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Header x-callback-token wajib diisi.", nil, nil)
	}

	cfgRow, err := s.queries.GetOutletPaymentConfigByProvider(ctx, db.GetOutletPaymentConfigByProviderParams{
		OutletID: outletID,
		Provider: "XENDIT",
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Konfigurasi Xendit outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("payment.HandleXenditWebhook: lookup config: %w", err)
	}

	expectedToken, err := s.crypto.Decrypt(cfgRow.EncryptedWebhookToken)
	if err != nil {
		return nil, fmt.Errorf("payment.HandleXenditWebhook: decrypt webhook token: %w", err)
	}

	if !VerifyXenditCallbackToken(expectedToken, callbackToken) {
		return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Callback token Xendit tidak valid.", nil, nil)
	}

	var payload XenditWebhookPayload
	if err := json.Unmarshal(rawBody, &payload); err != nil {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Payload webhook Xendit tidak valid.", nil, err)
	}

	eventID := payload.Data.ID
	if eventID == "" {
		eventID = payload.Event + ":" + payload.Data.ReferenceID + ":" + payload.Data.Status
	}
	isSettled := (payload.Event == "qr.payment" || payload.Event == "qr_code.paid") &&
		(payload.Data.Status == "COMPLETED" || payload.Data.Status == "SUCCEEDED")

	return s.recordAndSettleWebhook(ctx, outletID, "XENDIT", eventID, payload.Data.ReferenceID, rawBody, isSettled)
}

func (s *Service) recordAndSettleWebhook(
	ctx context.Context,
	outletID uuid.UUID,
	provider string,
	externalEventID string,
	externalRefID string,
	rawBody []byte,
	isSettled bool,
) (*WebhookResult, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("payment.recordAndSettleWebhook: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("payment.recordAndSettleWebhook: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	inserted, err := qtx.InsertWebhookEventIdempotent(ctx, db.InsertWebhookEventIdempotentParams{
		OutletID:          outletID,
		Provider:          provider,
		ExternalEventID:   externalEventID,
		SignatureVerified: true,
		Payload:           rawBody,
	})
	if err != nil {
		return nil, fmt.Errorf("payment.recordAndSettleWebhook: insert webhook event: %w", err)
	}
	if inserted == 0 {
		return &WebhookResult{Duplicate: true, Status: "IGNORED_DUPLICATE"}, nil
	}

	res := &WebhookResult{Duplicate: false, Status: "RECORDED"}
	var settledOrder *db.Order
	var outletSlug string
	var outletName string
	var createdTicketCards []kitchen.TicketCardView
	var loyaltyReceipt *crm.SendWahaReceiptPayload

	if isSettled && externalRefID != "" {
		payRow, err := qtx.GetPaymentByExternalRef(ctx, db.GetPaymentByExternalRefParams{
			OutletID:            outletID,
			Provider:            provider,
			ExternalReferenceID: externalRefID,
		})
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				if err := qtx.MarkWebhookEventProcessed(ctx, db.MarkWebhookEventProcessedParams{
					Provider:        provider,
					ExternalEventID: externalEventID,
				}); err != nil {
					return nil, fmt.Errorf("payment.recordAndSettleWebhook: mark processed (missing ref): %w", err)
				}
				if err := tx.Commit(ctx); err != nil {
					return nil, fmt.Errorf("payment.recordAndSettleWebhook: commit (missing ref): %w", err)
				}
				return &WebhookResult{Duplicate: false, Status: "ORDER_NOT_FOUND"}, nil
			}
			return nil, fmt.Errorf("payment.recordAndSettleWebhook: lookup payment: %w", err)
		}

		if payRow.Status == "PENDING" {
			if _, err := qtx.MarkPaymentPaid(ctx, db.MarkPaymentPaidParams{
				OutletID: outletID,
				ID:       payRow.ID,
			}); err != nil {
				return nil, fmt.Errorf("payment.recordAndSettleWebhook: mark payment paid: %w", err)
			}

			orderRow, err := qtx.MarkOrderPaid(ctx, db.MarkOrderPaidParams{
				OutletID:     outletID,
				ID:           payRow.OrderID,
				PaidTotalIdr: payRow.AmountIdr,
			})
			if err != nil {
				return nil, fmt.Errorf("payment.recordAndSettleWebhook: mark order paid: %w", err)
			}

			createdTickets, err := dispatchKitchenTicketsTx(ctx, qtx, orderRow)
			if err != nil {
				return nil, fmt.Errorf("payment.recordAndSettleWebhook: dispatch kitchen tickets: %w", err)
			}

			createdTicketCards, err = kitchen.BuildTicketCardsForOrder(ctx, qtx, orderRow, createdTickets)
			if err != nil {
				return nil, fmt.Errorf("payment.recordAndSettleWebhook: build ticket cards: %w", err)
			}

			settingsCfg := outlet.DefaultQSRConfig()
			if stRow, stErr := qtx.GetOutletSettings(ctx, outletID); stErr == nil {
				if parsedCfg, pErr := outlet.ParseSettingsConfig(stRow.Config); pErr == nil {
					settingsCfg = parsedCfg
				}
			}
			if settingsCfg.FoodcourtRules.Enabled || settingsCfg.OperationMode == "FOODCOURT_MULTI_TENANT" {
				if err := foodcourt.RecordOrderLedgersTx(
					ctx, qtx, outletID, orderRow, payRow.ID, settingsCfg.FoodcourtRules.DefaultCommissionBPS,
				); err != nil {
					return nil, fmt.Errorf("payment.recordAndSettleWebhook: record foodcourt ledger: %w", err)
				}
			}

			if s.printingSvc != nil {
				if err := s.printingSvc.EnqueuePaidOrderJobsTx(ctx, qtx, orderRow, settingsCfg.ReceiptFooterText, createdTickets); err != nil {
					return nil, fmt.Errorf("payment.recordAndSettleWebhook: enqueue print jobs: %w", err)
				}
			}

			// For RESTO_OPEN_BILL orders settled via QRIS from the Saung, auto-close table session
			// when all orders in the session are PAID and mark table as NEEDS_CLEANING.
			if orderRow.TableSessionID != nil && (orderRow.BillingMode == "OPEN_BILL" || settingsCfg.OperationMode == "RESTO_OPEN_BILL") {
				sessOrders, sErr := qtx.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
					OutletID:       outletID,
					TableSessionID: orderRow.TableSessionID,
				})
				allPaid := true
				if sErr == nil {
					for _, so := range sessOrders {
						if so.ID != orderRow.ID && so.PaymentStatus != "PAID" {
							allPaid = false
							break
						}
					}
				}
				if allPaid {
					if closedSess, cErr := qtx.CloseTableSession(ctx, db.CloseTableSessionParams{
						OutletID: outletID,
						ID:       *orderRow.TableSessionID,
					}); cErr == nil {
						if _, clErr := qtx.SetDiningTableCleaningStatus(ctx, db.SetDiningTableCleaningStatusParams{
							OutletID:       outletID,
							ID:             closedSess.TableID,
							CleaningStatus: "NEEDS_CLEANING",
						}); clErr != nil {
							return nil, fmt.Errorf("payment.recordAndSettleWebhook: mark table needs cleaning: %w", clErr)
						}
					} else if !errors.Is(cErr, pgx.ErrNoRows) {
						return nil, fmt.Errorf("payment.recordAndSettleWebhook: close table session: %w", cErr)
					}
				}
			}

			if oRow, oErr := qtx.GetOutletByID(ctx, outletID); oErr == nil {
				outletSlug = oRow.Slug
				outletName = oRow.Name
				if s.crmSvc != nil && orderRow.CustomerPhone != "" {
					earned, balance, lErr := s.crmSvc.AwardLoyaltyPointsTx(
						ctx, qtx, oRow.TenantID, outletID, orderRow.ID,
						orderRow.CustomerPhone, orderRow.CustomerName, orderRow.GrandTotalIdr,
					)
					if lErr != nil {
						return nil, fmt.Errorf("payment.recordAndSettleWebhook: award loyalty: %w", lErr)
					}
					if earned > 0 {
						loyaltyReceipt = &crm.SendWahaReceiptPayload{
							OutletID:      outletID,
							OutletName:    outletName,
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

			settledOrder = &orderRow
			res.Status = "SETTLED"
			res.OrderID = orderRow.ID.String()
		} else {
			res.Status = "ALREADY_SETTLED"
			res.OrderID = payRow.OrderID.String()
		}
	}

	if err := qtx.MarkWebhookEventProcessed(ctx, db.MarkWebhookEventProcessedParams{
		Provider:        provider,
		ExternalEventID: externalEventID,
	}); err != nil {
		return nil, fmt.Errorf("payment.recordAndSettleWebhook: mark processed: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("payment.recordAndSettleWebhook: commit tx: %w", err)
	}

	// Post-commit real-time broadcasts and Print Agent dispatch.
	if settledOrder != nil {
		if s.hub != nil {
			now := time.Now().UTC()
			if outletSlug != "" {
				s.hub.BroadcastOrder(outletSlug, settledOrder.OrderNumber, ws.Event{
					Type:      ws.EventOrderPaymentPaid,
					OutletID:  outletID,
					Timestamp: now,
					Payload: map[string]any{
						"order_id":     settledOrder.ID,
						"order_number": settledOrder.OrderNumber,
						"queue_number": settledOrder.QueueNumber,
						"status":       settledOrder.Status,
					},
				})
			}
			for _, card := range createdTicketCards {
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
		if s.printingSvc != nil {
			go s.printingSvc.DispatchPendingForOutlet(context.Background(), outletID)
		}
		if s.crmSvc != nil && loyaltyReceipt != nil {
			s.crmSvc.EnqueueReceiptNotification(context.Background(), *loyaltyReceipt)
		}
	}

	return res, nil
}

// dispatchKitchenTicketsTx splits active order items by kitchen station_id into kitchen_tickets.
func dispatchKitchenTicketsTx(ctx context.Context, qtx *db.Queries, orderRow db.Order) ([]db.KitchenTicket, error) {
	items, err := qtx.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("list order items: %w", err)
	}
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
		id := stations[0].ID
		fallbackStationID = &id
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
	for _, stationID := range stationOrder {
		stationItems := grouped[stationID]
		seqID, err := qtx.NextOutletEventSequence(ctx, orderRow.OutletID)
		if err != nil {
			return nil, fmt.Errorf("next outlet event sequence: %w", err)
		}
		ticket, err := qtx.CreateKitchenTicket(ctx, db.CreateKitchenTicketParams{
			OutletID:    orderRow.OutletID,
			OrderID:     orderRow.ID,
			StationID:   stationID,
			VendorID:    stationItems[0].VendorID,
			BatchNo:     1,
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

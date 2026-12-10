package order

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
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/crm"
	"qsr-o2o/api/internal/modules/foodcourt"
	"qsr-o2o/api/internal/modules/kitchen"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/modules/printing"
	"qsr-o2o/api/internal/modules/promo"
	"qsr-o2o/api/internal/pkg/money"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
	"qsr-o2o/api/internal/ws"
)

// CheckoutItemInput describes one cart line submitted by a guest customer or staff.
type CheckoutItemInput struct {
	ProductID       uuid.UUID   `json:"product_id" validate:"required"`
	Quantity        int32       `json:"quantity" validate:"required,gte=1,lte=99"`
	WeightGrams     int32       `json:"weight_grams,omitempty" validate:"gte=0,lte=20000"`
	WeightConfirmed *bool       `json:"weight_confirmed,omitempty"`
	ModifierIDs     []uuid.UUID `json:"modifier_ids"`
	Notes           string      `json:"notes" validate:"max=250"`
}

// CreatePublicOrderInput is the POST /api/v1/public/outlets/:slug/orders payload.
type CreatePublicOrderInput struct {
	OrderChannel     string              `json:"order_channel" validate:"required,oneof=QR_DINE_IN QR_PICKUP"`
	TableToken       string              `json:"table_token"`
	SessionToken     string              `json:"session_token"`
	TableSessionPin  string              `json:"table_session_pin" validate:"omitempty,max=10"`
	CustomerName     string              `json:"customer_name" validate:"max=100"`
	CustomerPhone    string              `json:"customer_phone" validate:"max=25"`
	PickupETAMinutes int                 `json:"pickup_eta_minutes" validate:"gte=0,lte=240"`
	VoucherCode      string              `json:"voucher_code" validate:"max=40"`
	RedeemPoints     int64               `json:"redeem_points" validate:"gte=0,lte=1000000"`
	Items            []CheckoutItemInput `json:"items" validate:"required,min=1,max=50,dive"`
}

// OrderItemModifierView represents a selected modifier on an order item.
type OrderItemModifierView struct {
	ID                uuid.UUID `json:"id"`
	ModifierID        uuid.UUID `json:"modifier_id"`
	ModifierGroupName string    `json:"modifier_group_name"`
	ModifierName      string    `json:"modifier_name"`
	PriceDeltaIDR     int64     `json:"price_delta_idr"`
}

// OrderItemView represents a line item in an order response.
type OrderItemView struct {
	ID               uuid.UUID               `json:"id"`
	ProductID        uuid.UUID               `json:"product_id"`
	ProductName      string                  `json:"product_name"`
	BatchNo          int16                   `json:"batch_no"`
	PricingUnit      string                  `json:"pricing_unit"`
	WeightGrams      int32                   `json:"weight_grams"`
	WeightConfirmed  bool                    `json:"weight_confirmed"`
	UnitPriceIDR     int64                   `json:"unit_price_idr"`
	ModifierTotalIDR int64                   `json:"modifier_total_idr"`
	Quantity         int32                   `json:"quantity"`
	LineTotalIDR     int64                   `json:"line_total_idr"`
	Notes            string                  `json:"notes"`
	Status           string                  `json:"status"`
	ServedAt         *time.Time              `json:"served_at,omitempty"`
	Modifiers        []OrderItemModifierView `json:"modifiers"`
}

// PaymentView exposes payment status and QRIS string to the customer tracker.
type PaymentView struct {
	ID                  uuid.UUID  `json:"id"`
	Method              string     `json:"method"`
	Provider            string     `json:"provider"`
	Status              string     `json:"status"`
	AmountIDR           int64      `json:"amount_idr"`
	ExternalReferenceID string     `json:"external_reference_id"`
	QRISString          string     `json:"qris_string,omitempty"`
	QRISExpiresAt       *time.Time `json:"qris_expires_at,omitempty"`
	PaidAt              *time.Time `json:"paid_at,omitempty"`
}

// KitchenTicketView exposes production status per station to the customer tracker.
type KitchenTicketView struct {
	ID          uuid.UUID  `json:"id"`
	StationID   uuid.UUID  `json:"station_id"`
	StationName string     `json:"station_name"`
	StationCode string     `json:"station_code"`
	Status      string     `json:"status"`
	SequenceID  int64      `json:"sequence_id"`
	QueuedAt    time.Time  `json:"queued_at"`
	ReadyAt     *time.Time `json:"ready_at,omitempty"`
}

// OrderDetailView is the unified order response for checkout and real-time order tracking.
type OrderDetailView struct {
	ID               uuid.UUID           `json:"id"`
	OutletID         uuid.UUID           `json:"outlet_id"`
	OrderNumber      string              `json:"order_number"`
	QueueNumber      int32               `json:"queue_number"`
	OrderChannel     string              `json:"order_channel"`
	BillingMode      string              `json:"billing_mode"`
	Status           string              `json:"status"`
	PaymentStatus    string              `json:"payment_status"`
	TableLabel       string              `json:"table_label,omitempty"`
	CustomerName     string              `json:"customer_name,omitempty"`
	CustomerPhone    string              `json:"customer_phone,omitempty"`
	PickupETAAt      *time.Time          `json:"pickup_eta_at,omitempty"`
	SubtotalIDR           int64               `json:"subtotal_idr"`
	DiscountIDR           int64               `json:"discount_idr"`
	VoucherCode           string              `json:"voucher_code,omitempty"`
	LoyaltyPointsRedeemed int32               `json:"loyalty_points_redeemed,omitempty"`
	LoyaltyDiscountIDR    int64               `json:"loyalty_discount_idr,omitempty"`
	ServiceChargeIDR      int64               `json:"service_charge_idr"`
	TaxPB1IDR        int64               `json:"tax_pb1_idr"`
	RoundingIDR      int64               `json:"rounding_idr"`
	GrandTotalIDR    int64               `json:"grand_total_idr"`
	PaidTotalIDR     int64               `json:"paid_total_idr"`
	CreatedAt        time.Time           `json:"created_at"`
	PaidAt           *time.Time          `json:"paid_at,omitempty"`
	Items            []OrderItemView     `json:"items"`
	Payment          *PaymentView        `json:"payment,omitempty"`
	KitchenTickets   []KitchenTicketView `json:"kitchen_tickets"`
}

// CheckoutOutcome indicates either a freshly created order or an idempotent replay.
type CheckoutOutcome struct {
	StatusCode   int
	Order        *OrderDetailView
	Replayed     bool
	ReplayedBody []byte
}

// PaymentCreator abstracts dynamic QRIS invoice generation for dependency injection & testing.
type PaymentCreator interface {
	CreateDynamicQRIS(ctx context.Context, outletID uuid.UUID, req payment.QRISChargeRequest) (*payment.QRISChargeResult, error)
	CreateDynamicQRISWithQuerier(ctx context.Context, q db.Querier, outletID uuid.UUID, req payment.QRISChargeRequest) (*payment.QRISChargeResult, error)
}

// Service implements atomic checkout, idempotency, and order tracking.
type Service struct {
	pool        *pgxpool.Pool
	queries     *db.Queries
	outletSvc   *outlet.Service
	catalogSvc  *catalog.Service
	paymentSvc  PaymentCreator
	printingSvc *printing.Service
	crmSvc      *crm.Service
	promoSvc    *promo.Service
	hub         *ws.Hub
	asynqClient *asynq.Client
	appEnv      string
	log         *slog.Logger
}

// SetRealtime attaches WebSocket Hub and Printing Service for live KDS/Customer/Print broadcasts.
func (s *Service) SetRealtime(hub *ws.Hub, printingSvc *printing.Service) {
	s.hub = hub
	s.printingSvc = printingSvc
}

// SetCRM attaches the WhatsApp loyalty & WAHA service.
func (s *Service) SetCRM(crmSvc *crm.Service) {
	s.crmSvc = crmSvc
}

// SetPromo attaches the promo voucher service.
func (s *Service) SetPromo(promoSvc *promo.Service) {
	s.promoSvc = promoSvc
}

// NewService creates an order Service.
func NewService(
	pool *pgxpool.Pool,
	outletSvc *outlet.Service,
	catalogSvc *catalog.Service,
	paymentSvc PaymentCreator,
	asynqClient *asynq.Client,
	appEnv string,
	log *slog.Logger,
) *Service {
	return &Service{
		pool:        pool,
		queries:     db.New(pool),
		outletSvc:   outletSvc,
		catalogSvc:  catalogSvc,
		paymentSvc:  paymentSvc,
		asynqClient: asynqClient,
		appEnv:      appEnv,
		log:         log,
	}
}

// CreatePublicOrder executes the full atomic checkout pipeline inside pgx.Tx:
// idempotency lock -> mode/modifier validation -> ordered DecrementProductStockAtomic ->
// int64/bps money totals -> order + items + QRIS payment -> commit -> cache invalidation & expiry task.
func (s *Service) CreatePublicOrder(
	ctx context.Context,
	slug string,
	idempotencyKey string,
	in CreatePublicOrderInput,
) (*CheckoutOutcome, error) {
	cleanKey := strings.TrimSpace(idempotencyKey)
	if cleanKey == "" {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Header Idempotency-Key wajib diisi.", nil, nil)
	}
	if len(cleanKey) > 128 {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Header Idempotency-Key maksimal 128 karakter.", nil, nil)
	}

	outletRow, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.CreatePublicOrder: lookup outlet: %w", err)
	}

	reqHash, err := hashRequest(in)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: hash request: %w", err)
	}

	settingsCfg, err := s.outletSvc.GetSettings(ctx, outletRow.ID)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: load outlet settings: %w", err)
	}

	// Enforce manual pause switch & daily operating hours before starting DB tx.
	if storeStatus := settingsCfg.CheckOrderAvailability(time.Now(), outletRow.Timezone); !storeStatus.IsOpen {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "STORE_PAUSED_OR_CLOSED", storeStatus.Reason, nil, nil)
	}

	// Enforce channel, AYCE batch rules, and WhatsApp rules from outlet_settings.
	if in.OrderChannel == "QR_PICKUP" && !settingsCfg.AllowOrderAheadPickup {
		return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Outlet ini tidak mengaktifkan pemesanan Pick-up / Order Ahead.", nil, nil)
	}
	if settingsCfg.AYCERules.Enabled && settingsCfg.AYCERules.MaxItemsPerBatch > 0 {
		var totalBatchQty int32
		for _, item := range in.Items {
			totalBatchQty += item.Quantity
		}
		if int(totalBatchQty) > settingsCfg.AYCERules.MaxItemsPerBatch {
			return nil, response.NewAppError(
				http.StatusUnprocessableEntity,
				"MODE_RULE_VIOLATION",
				fmt.Sprintf("Batas maksimal pemesanan AYCE adalah %d item per batch.", settingsCfg.AYCERules.MaxItemsPerBatch),
				map[string]any{"max_items_per_batch": settingsCfg.AYCERules.MaxItemsPerBatch},
				nil,
			)
		}
	}

	normalizedPhone := ""
	if strings.TrimSpace(in.CustomerPhone) != "" {
		norm, ok := validator.NormalizeIndonesianPhone(in.CustomerPhone)
		if !ok {
			return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format nomor WhatsApp tidak valid (gunakan 08xx atau 628xx).", nil, nil)
		}
		normalizedPhone = norm
	} else if settingsCfg.RequireCustomerWhatsApp {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nomor WhatsApp wajib diisi untuk outlet ini.", nil, nil)
	}

	// Begin atomic database transaction.
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.CreatePublicOrder: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	// 1. Idempotency check & lock.
	inserted, err := qtx.InsertIdempotencyKeyIfAbsent(ctx, db.InsertIdempotencyKeyIfAbsentParams{
		OutletID:    outletRow.ID,
		Key:         cleanKey,
		RequestHash: reqHash,
		ExpiresAt:   time.Now().UTC().Add(24 * time.Hour),
	})
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: acquire idempotency key: %w", err)
	}
	if inserted == 0 {
		existing, err := qtx.GetIdempotencyKey(ctx, db.GetIdempotencyKeyParams{
			OutletID: outletRow.ID,
			Key:      cleanKey,
		})
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: read existing idempotency key: %w", err)
		}
		if existing.RequestHash != reqHash {
			return nil, response.NewAppError(http.StatusConflict, "IDEMPOTENCY_PAYLOAD_MISMATCH", "Idempotency-Key yang sama digunakan untuk payload berbeda.", nil, nil)
		}
		if existing.Status == "IN_PROGRESS" {
			return nil, response.NewAppError(http.StatusConflict, "IDEMPOTENCY_IN_PROGRESS", "Permintaan dengan Idempotency-Key ini sedang diproses.", nil, nil)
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

	// 2. Resolve optional dining table / table session (enforcing DYNAMIC_SESSION_QR when enabled).
	var tableID *uuid.UUID
	var tableSessionID *uuid.UUID
	tableLabel := ""
	if in.OrderChannel == "QR_DINE_IN" {
		if strings.TrimSpace(in.SessionToken) != "" {
			sess, err := qtx.GetActiveTableSessionByToken(ctx, db.GetActiveTableSessionByTokenParams{
				OutletID:     outletRow.ID,
				SessionToken: strings.TrimSpace(in.SessionToken),
			})
			if err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return nil, response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Sesi meja tidak ditemukan atau sudah ditutup.", nil, err)
				}
				return nil, fmt.Errorf("order.CreatePublicOrder: lookup session: %w", err)
			}
			sid := sess.ID
			tid := sess.TableID
			tableSessionID = &sid
			tableID = &tid
		} else if strings.TrimSpace(in.TableToken) != "" {
			tbl, err := qtx.GetDiningTableByStaticToken(ctx, db.GetDiningTableByStaticTokenParams{
				OutletID:      outletRow.ID,
				StaticQrToken: strings.TrimSpace(in.TableToken),
			})
			if err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Kode QR meja tidak valid.", nil, err)
				}
				return nil, fmt.Errorf("order.CreatePublicOrder: lookup table: %w", err)
			}
			tid := tbl.ID
			tableID = &tid
			tableLabel = tbl.Label

			if settingsCfg.TableSessionMode == "DYNAMIC_SESSION_QR" {
				sess, sErr := qtx.GetOpenTableSessionByTableID(ctx, db.GetOpenTableSessionByTableIDParams{
					OutletID: outletRow.ID,
					TableID:  tbl.ID,
				})
				if sErr != nil {
					if errors.Is(sErr, pgx.ErrNoRows) {
						return nil, response.NewAppError(
							http.StatusUnprocessableEntity,
							"DYNAMIC_SESSION_REQUIRED",
							"Meja ini memakai Sesi QR Dinamis dan belum dibuka oleh kasir. Silakan minta kasir/pramusaji membuka sesi meja terlebih dahulu.",
							nil,
							sErr,
						)
					}
					return nil, fmt.Errorf("order.CreatePublicOrder: lookup open session for table: %w", sErr)
				}
				providedPin := strings.TrimSpace(in.TableSessionPin)
				if providedPin == "" || providedPin != sess.PinCode {
					return nil, response.NewAppError(
						http.StatusUnprocessableEntity,
						"DYNAMIC_SESSION_REQUIRED",
						"Masukkan PIN Sesi Meja 4 digit yang diberikan kasir/pramusaji untuk melanjutkan pesanan.",
						map[string]any{"requires_session_pin": true},
						nil,
					)
				}
				sid := sess.ID
				tableSessionID = &sid
			}
		} else if settingsCfg.TableSessionMode == "DYNAMIC_SESSION_QR" {
			return nil, response.NewAppError(
				http.StatusUnprocessableEntity,
				"DYNAMIC_SESSION_REQUIRED",
				"Outlet ini mewajibkan QR Sesi Meja Dinamis dari kasir/pramusaji untuk pesanan Dine-In.",
				nil,
				nil,
			)
		}
		if tableID != nil && tableLabel == "" {
			if tbl, err := qtx.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
				OutletID: outletRow.ID,
				ID:       *tableID,
			}); err == nil {
				tableLabel = tbl.Label
			}
		}
	}

	// 3. Batch-load products, modifiers, and product-modifier group mappings.
	productIDSet := make(map[uuid.UUID]struct{}, len(in.Items))
	modifierIDSet := make(map[uuid.UUID]struct{})
	qtyByProduct := make(map[uuid.UUID]int32, len(in.Items))

	for _, item := range in.Items {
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
	// Deterministic sort prevents row-lock deadlocks during concurrent stock decrements.
	sort.Slice(productIDs, func(i, j int) bool {
		return productIDs[i].String() < productIDs[j].String()
	})

	products, err := qtx.GetProductsByIDs(ctx, db.GetProductsByIDsParams{
		OutletID: outletRow.ID,
		Ids:      productIDs,
	})
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: load products: %w", err)
	}
	productMap := make(map[uuid.UUID]db.Product, len(products))
	for _, p := range products {
		productMap[p.ID] = p
	}
	for _, pid := range productIDs {
		if _, ok := productMap[pid]; !ok {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Salah satu produk tidak ditemukan di outlet ini.", map[string]any{"product_id": pid.String()}, nil)
		}
	}

	modGroups, err := qtx.ListModifierGroupsByOutlet(ctx, outletRow.ID)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: list modifier groups: %w", err)
	}
	modGroupMap := make(map[uuid.UUID]db.ModifierGroup, len(modGroups))
	for _, mg := range modGroups {
		modGroupMap[mg.ID] = mg
	}

	pmLinks, err := qtx.ListProductModifierGroupsByOutlet(ctx, outletRow.ID)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: list product modifier links: %w", err)
	}
	allowedGroupsByProduct := make(map[uuid.UUID]map[uuid.UUID]db.ModifierGroup)
	for _, link := range pmLinks {
		if mg, ok := modGroupMap[link.ModifierGroupID]; ok {
			if allowedGroupsByProduct[link.ProductID] == nil {
				allowedGroupsByProduct[link.ProductID] = make(map[uuid.UUID]db.ModifierGroup)
			}
			allowedGroupsByProduct[link.ProductID][mg.ID] = mg
		}
	}

	modifierMap := make(map[uuid.UUID]db.GetModifiersByIDsRow, len(modifierIDSet))
	if len(modifierIDSet) > 0 {
		modIDs := make([]uuid.UUID, 0, len(modifierIDSet))
		for mid := range modifierIDSet {
			modIDs = append(modIDs, mid)
		}
		modRows, err := qtx.GetModifiersByIDs(ctx, db.GetModifiersByIDsParams{
			OutletID: outletRow.ID,
			Ids:      modIDs,
		})
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: load modifiers: %w", err)
		}
		for _, mr := range modRows {
			modifierMap[mr.ID] = mr
		}
	}

	// 4. Validate modifiers per item and prepare integer line totals.
	type preparedItem struct {
		product          db.Product
		quantity         int32
		weightGrams      int32
		weightConfirmed  bool
		notes            string
		modifierTotalIDR int64
		lineTotalIDR     int64
		modifiers        []db.GetModifiersByIDsRow
	}

	prepared := make([]preparedItem, 0, len(in.Items))
	var subtotalIDR int64

	for _, item := range in.Items {
		prod := productMap[item.ProductID]
		allowedGroups := allowedGroupsByProduct[prod.ID]

		countPerGroup := make(map[uuid.UUID]int32)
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
				return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Modifier tidak valid atau sedang habis.", map[string]any{"modifier_id": mid.String()}, nil)
			}
			if allowedGroups == nil {
				return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Modifier tidak berlaku untuk produk "+prod.Name+".", nil, nil)
			}
			if _, ok := allowedGroups[mr.ModifierGroupID]; !ok {
				return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Modifier tidak berlaku untuk produk "+prod.Name+".", nil, nil)
			}
			countPerGroup[mr.ModifierGroupID]++
			modDeltaSum += mr.PriceDeltaIdr
			selectedMods = append(selectedMods, mr)
		}

		// Verify required / min / max constraints on every modifier group attached to this product.
		for gid, mg := range allowedGroups {
			cnt := countPerGroup[gid]
			minReq := mg.MinSelect
			if mg.IsRequired && minReq < 1 {
				minReq = 1
			}
			if cnt < minReq {
				return nil, response.NewAppError(
					http.StatusBadRequest,
					"VALIDATION_ERROR",
					fmt.Sprintf("Pilihan '%s' untuk %s wajib dipilih minimal %d.", mg.Name, prod.Name, minReq),
					nil,
					nil,
				)
			}
			if mg.SelectionType == "SINGLE" && cnt > 1 {
				return nil, response.NewAppError(
					http.StatusBadRequest,
					"VALIDATION_ERROR",
					fmt.Sprintf("Pilihan '%s' untuk %s hanya boleh memilih 1 opsi.", mg.Name, prod.Name),
					nil,
					nil,
				)
			}
			if cnt > mg.MaxSelect {
				return nil, response.NewAppError(
					http.StatusBadRequest,
					"VALIDATION_ERROR",
					fmt.Sprintf("Pilihan '%s' untuk %s maksimal %d opsi.", mg.Name, prod.Name, mg.MaxSelect),
					nil,
					nil,
				)
			}
		}

		weightGrams, weightConfirmed, wErr := resolveItemWeight(prod, item, false)
		if wErr != nil {
			return nil, wErr
		}
		lineTotal := money.CalculateItemLineTotalIDR(prod.PricingUnit, prod.PriceIdr, modDeltaSum, item.Quantity, weightGrams)
		subtotalIDR += lineTotal

		prepared = append(prepared, preparedItem{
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

	// 5. Atomic stock decrement inside pgx.Tx (ordered by product_id).
	anyTrackedStock := false
	for _, pid := range productIDs {
		prod := productMap[pid]
		qty := qtyByProduct[pid]
		if prod.TrackStock {
			anyTrackedStock = true
		}
		_, err := qtx.DecrementProductStockAtomic(ctx, db.DecrementProductStockAtomicParams{
			OutletID:  outletRow.ID,
			ProductID: pid,
			Qty:       qty,
		})
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, response.NewAppError(
					http.StatusConflict,
					"OUT_OF_STOCK",
					fmt.Sprintf("Stok '%s' tidak mencukupi atau sedang habis.", prod.Name),
					map[string]any{"product_id": prod.ID.String(), "product_name": prod.Name},
					err,
				)
			}
			return nil, fmt.Errorf("order.CreatePublicOrder: decrement stock %s: %w", pid, err)
		}
	}

	// 6. Apply optional Voucher (or active Happy Hour Auto-Promo) + Loyalty Point Redemption & calculate exact int64 totals.
	var appliedVoucher *promo.AppliedVoucherResult
	var voucherDiscIDR int64
	if s.promoSvc != nil {
		appliedVoucher, err = s.promoSvc.ApplyVoucherTx(ctx, qtx, outletRow.ID, outletRow.Timezone, in.VoucherCode, subtotalIDR)
		if err != nil {
			return nil, err
		}
		if appliedVoucher != nil {
			voucherDiscIDR = appliedVoucher.DiscountIDR
		}
	}

	var redeemedPoints int64
	var loyaltyDiscIDR int64
	var redeemedCustomerID *uuid.UUID
	if s.crmSvc != nil && in.RedeemPoints > 0 {
		remainingBeforeLoyalty := subtotalIDR - voucherDiscIDR
		if remainingBeforeLoyalty < 0 {
			remainingBeforeLoyalty = 0
		}
		redeemedPoints, loyaltyDiscIDR, redeemedCustomerID, err = s.crmSvc.RedeemLoyaltyPointsTx(
			ctx,
			qtx,
			outletRow.TenantID,
			outletRow.ID,
			nil,
			normalizedPhone,
			in.RedeemPoints,
			settingsCfg.EffectiveLoyaltyRedeemIDR(),
			remainingBeforeLoyalty,
		)
		if err != nil {
			return nil, err
		}
	}

	totalDiscountIDR := voucherDiscIDR + loyaltyDiscIDR
	if totalDiscountIDR > subtotalIDR {
		totalDiscountIDR = subtotalIDR
	}

	totals := money.CalculateOrderTotals(money.OrderCalcInput{
		SubtotalIDR:      subtotalIDR,
		DiscountIDR:      totalDiscountIDR,
		ServiceChargeBPS: settingsCfg.ServiceChargeBPS,
		TaxPB1BPS:        settingsCfg.TaxPB1BPS,
		TaxInclusive:     settingsCfg.TaxInclusive,
		RoundingUnit:     settingsCfg.RoundingUnit,
	})

	// 7. Atomic daily queue number in outlet timezone.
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
		return nil, fmt.Errorf("order.CreatePublicOrder: next queue number: %w", err)
	}

	orderNumber, err := generateOrderNumber(nowLocal, queueNumber)
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: generate order number: %w", err)
	}

	initialStatus := "AWAITING_PAYMENT"
	if settingsCfg.BillingMode == "OPEN_BILL" {
		initialStatus = "OPEN"
	}

	var pickupETAAt *time.Time
	if in.OrderChannel == "QR_PICKUP" && in.PickupETAMinutes > 0 {
		t := time.Now().UTC().Add(time.Duration(in.PickupETAMinutes) * time.Minute)
		pickupETAAt = &t
	}

	var orderRow db.Order
	var batchNo int16 = 1
	appendingToOpenBill := false

	// In RESTO_OPEN_BILL mode with an active table session, append reorders as a new batch
	// onto the existing unpaid Open Bill order instead of creating fragmented bills.
	if settingsCfg.BillingMode == "OPEN_BILL" && tableSessionID != nil {
		if existingOpen, openErr := qtx.GetOpenOrderByTableSession(ctx, db.GetOpenOrderByTableSessionParams{
			OutletID:       outletRow.ID,
			TableSessionID: tableSessionID,
		}); openErr == nil {
			maxBatch, bErr := qtx.GetMaxBatchNoByOrder(ctx, db.GetMaxBatchNoByOrderParams{
				OutletID: outletRow.ID,
				OrderID:  existingOpen.ID,
			})
			if bErr != nil {
				return nil, fmt.Errorf("order.CreatePublicOrder: get max batch: %w", bErr)
			}
			orderRow = existingOpen
			batchNo = maxBatch + 1
			appendingToOpenBill = true
		} else if !errors.Is(openErr, pgx.ErrNoRows) {
			return nil, fmt.Errorf("order.CreatePublicOrder: lookup open bill: %w", openErr)
		}
	}

	if !appendingToOpenBill {
		orderRow, err = qtx.CreateOrder(ctx, db.CreateOrderParams{
			OutletID:         outletRow.ID,
			OrderNumber:      orderNumber,
			QueueNumber:      queueNumber,
			OrderChannel:     in.OrderChannel,
			BillingMode:      settingsCfg.BillingMode,
			Status:           initialStatus,
			PaymentStatus:    "UNPAID",
			TableID:          tableID,
			TableSessionID:   tableSessionID,
			CustomerID:       redeemedCustomerID,
			CustomerName:     strings.TrimSpace(in.CustomerName),
			CustomerPhone:    normalizedPhone,
			PickupEtaAt:      pickupETAAt,
			SubtotalIdr:      totals.SubtotalIDR,
			DiscountIdr:      totals.DiscountIDR,
			ServiceChargeIdr: totals.ServiceChargeIDR,
			TaxPb1Idr:        totals.TaxPB1IDR,
			RoundingIdr:      totals.RoundingIDR,
			GrandTotalIdr:    totals.GrandTotalIDR,
			PaidTotalIdr:     0,
			OfflineClientID:  pgtype.Text{Valid: false},
		})
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: create order: %w", err)
		}
		if appliedVoucher != nil || redeemedPoints > 0 {
			var vID *uuid.UUID
			vCode := ""
			if appliedVoucher != nil {
				idCopy := appliedVoucher.VoucherID
				vID = &idCopy
				vCode = appliedVoucher.Code
			}
			if err := qtx.UpdateOrderPromoMetadata(ctx, db.UpdateOrderPromoMetadataParams{
				OutletID:              outletRow.ID,
				ID:                    orderRow.ID,
				VoucherID:             vID,
				VoucherCode:           vCode,
				LoyaltyPointsRedeemed: int32(redeemedPoints),
				LoyaltyDiscountIdr:    loyaltyDiscIDR,
			}); err != nil {
				return nil, fmt.Errorf("order.CreatePublicOrder: update promo metadata: %w", err)
			}
			orderRow.VoucherID = vID
			orderRow.VoucherCode = vCode
			orderRow.LoyaltyPointsRedeemed = int32(redeemedPoints)
			orderRow.LoyaltyDiscountIdr = loyaltyDiscIDR
		}
	}

	insertedItems := make([]db.OrderItem, 0, len(prepared))
	itemViews := make([]OrderItemView, 0, len(prepared))
	for _, pi := range prepared {
		oiRow, err := qtx.CreateOrderItem(ctx, db.CreateOrderItemParams{
			OutletID:            outletRow.ID,
			OrderID:             orderRow.ID,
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
			return nil, fmt.Errorf("order.CreatePublicOrder: create order item: %w", err)
		}
		insertedItems = append(insertedItems, oiRow)

		modViews := make([]OrderItemModifierView, 0, len(pi.modifiers))
		for _, mr := range pi.modifiers {
			oimRow, err := qtx.CreateOrderItemModifier(ctx, db.CreateOrderItemModifierParams{
				OutletID:                  outletRow.ID,
				OrderItemID:               oiRow.ID,
				ModifierID:                mr.ID,
				ModifierGroupNameSnapshot: mr.GroupName,
				ModifierNameSnapshot:      mr.Name,
				PriceDeltaIdr:             mr.PriceDeltaIdr,
			})
			if err != nil {
				return nil, fmt.Errorf("order.CreatePublicOrder: create order item modifier: %w", err)
			}
			modViews = append(modViews, OrderItemModifierView{
				ID:                oimRow.ID,
				ModifierID:        oimRow.ModifierID,
				ModifierGroupName: oimRow.ModifierGroupNameSnapshot,
				ModifierName:      oimRow.ModifierNameSnapshot,
				PriceDeltaIDR:     oimRow.PriceDeltaIdr,
			})
		}

		itemViews = append(itemViews, OrderItemView{
			ID:               oiRow.ID,
			ProductID:        oiRow.ProductID,
			ProductName:      oiRow.ProductNameSnapshot,
			BatchNo:          oiRow.BatchNo,
			PricingUnit:      oiRow.PricingUnitSnapshot,
			WeightGrams:      oiRow.WeightGrams,
			WeightConfirmed:  oiRow.WeightConfirmed,
			UnitPriceIDR:     oiRow.UnitPriceIdr,
			ModifierTotalIDR: oiRow.ModifierTotalIdr,
			Quantity:         oiRow.Quantity,
			LineTotalIDR:     oiRow.LineTotalIdr,
			Notes:            oiRow.Notes,
			Status:           oiRow.Status,
			ServedAt:         oiRow.ServedAt,
			Modifiers:        modViews,
		})
	}

	if appendingToOpenBill {
		orderRow, err = recalculateOrderTotalsTx(ctx, qtx, orderRow, settingsCfg)
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: recalculate open bill: %w", err)
		}
	}

	// In OPEN_BILL mode, dispatch kitchen tickets immediately without waiting for payment.
	var openBillTicketCards []kitchen.TicketCardView
	if settingsCfg.BillingMode == "OPEN_BILL" {
		createdTickets, err := createKitchenTicketsForItemsTx(ctx, qtx, orderRow, insertedItems, batchNo)
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: dispatch open bill tickets: %w", err)
		}
		openBillTicketCards, err = kitchen.BuildTicketCardsForOrder(ctx, qtx, orderRow, createdTickets)
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: build open bill ticket cards: %w", err)
		}
		if s.printingSvc != nil {
			if err := s.printingSvc.EnqueueKitchenTicketsOnlyTx(ctx, qtx, orderRow, createdTickets); err != nil {
				return nil, fmt.Errorf("order.CreatePublicOrder: enqueue open bill print jobs: %w", err)
			}
		}
	}

	// 8. In PAY_FIRST mode, generate dynamic QRIS payment invoice using qtx (no nested pool conn).
	var paymentView *PaymentView
	if settingsCfg.BillingMode == "PAY_FIRST" && totals.GrandTotalIDR > 0 {
		chargeRes, err := s.paymentSvc.CreateDynamicQRISWithQuerier(ctx, qtx, outletRow.ID, payment.QRISChargeRequest{
			OrderNumber:   orderRow.OrderNumber,
			AmountIDR:     totals.GrandTotalIDR,
			ExpiryMinutes: settingsCfg.QRISExpiryMinutes,
			MerchantName:  outletRow.Name,
		})
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: create qris invoice: %w", err)
		}

		expiresAt := chargeRes.ExpiresAt
		payRow, err := qtx.CreatePayment(ctx, db.CreatePaymentParams{
			OutletID:            outletRow.ID,
			OrderID:             orderRow.ID,
			Method:              "QRIS_DYNAMIC",
			Provider:            chargeRes.Provider,
			Status:              "PENDING",
			AmountIdr:           totals.GrandTotalIDR,
			ExternalReferenceID: chargeRes.ExternalReferenceID,
			QrisString:          chargeRes.QRISString,
			QrisExpiresAt:       &expiresAt,
		})
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: create payment row: %w", err)
		}

		paymentView = &PaymentView{
			ID:                  payRow.ID,
			Method:              payRow.Method,
			Provider:            payRow.Provider,
			Status:              payRow.Status,
			AmountIDR:           payRow.AmountIdr,
			ExternalReferenceID: payRow.ExternalReferenceID,
			QRISString:          payRow.QrisString,
			QRISExpiresAt:       payRow.QrisExpiresAt,
			PaidAt:              payRow.PaidAt,
		}
	}

	var detail *OrderDetailView
	if appendingToOpenBill || settingsCfg.BillingMode == "OPEN_BILL" {
		detail, err = s.loadOrderDetail(ctx, qtx, outletRow.ID, orderRow)
		if err != nil {
			return nil, fmt.Errorf("order.CreatePublicOrder: load open bill detail: %w", err)
		}
	} else {
		detail = &OrderDetailView{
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
			SubtotalIDR:           orderRow.SubtotalIdr,
			DiscountIDR:           orderRow.DiscountIdr,
			VoucherCode:           orderRow.VoucherCode,
			LoyaltyPointsRedeemed: orderRow.LoyaltyPointsRedeemed,
			LoyaltyDiscountIDR:    orderRow.LoyaltyDiscountIdr,
			ServiceChargeIDR:      orderRow.ServiceChargeIdr,
			TaxPB1IDR:        orderRow.TaxPb1Idr,
			RoundingIDR:      orderRow.RoundingIdr,
			GrandTotalIDR:    orderRow.GrandTotalIdr,
			PaidTotalIDR:     orderRow.PaidTotalIdr,
			CreatedAt:        orderRow.CreatedAt,
			PaidAt:           orderRow.PaidAt,
			Items:            itemViews,
			Payment:          paymentView,
			KitchenTickets:   []KitchenTicketView{},
		}
	}

	// 9. Store final serialized JSON envelope in idempotency_keys before commit.
	envelopeBytes, err := json.Marshal(response.SuccessEnvelope{
		Data: detail,
		Meta: response.Meta{},
	})
	if err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: marshal idempotency response: %w", err)
	}
	if err := qtx.CompleteIdempotencyKey(ctx, db.CompleteIdempotencyKeyParams{
		OutletID:           outletRow.ID,
		Key:                cleanKey,
		ResponseStatusCode: pgtype.Int4{Int32: http.StatusCreated, Valid: true},
		ResponseBody:       envelopeBytes,
	}); err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: complete idempotency key: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.CreatePublicOrder: commit tx: %w", err)
	}

	// 10. Post-commit side effects: invalidate catalog cache, broadcast Open Bill KDS tickets, & schedule QRIS expiry.
	if anyTrackedStock && s.catalogSvc != nil {
		s.catalogSvc.InvalidateCache(ctx, outletRow.ID)
	}
	if len(openBillTicketCards) > 0 {
		s.broadcastCreatedTickets(outletRow.ID, openBillTicketCards)
		if s.printingSvc != nil {
			go s.printingSvc.DispatchPendingForOutlet(context.Background(), outletRow.ID)
		}
	}
	if s.asynqClient != nil && settingsCfg.BillingMode == "PAY_FIRST" && paymentView != nil {
		task, taskErr := NewExpireQRISTask(outletRow.ID, orderRow.ID)
		if taskErr == nil {
			delay := time.Duration(settingsCfg.QRISExpiryMinutes) * time.Minute
			if _, enqErr := s.asynqClient.EnqueueContext(ctx, task, asynq.ProcessIn(delay), asynq.MaxRetry(3)); enqErr != nil && s.log != nil {
				s.log.Warn("order.CreatePublicOrder: enqueue expire_qris failed", "order_id", orderRow.ID, "err", enqErr)
			}
		}
	}

	return &CheckoutOutcome{
		StatusCode: http.StatusCreated,
		Order:      detail,
		Replayed:   false,
	}, nil
}

// GetPublicOrderByNumber returns full tracking status for a guest order (also used for 20s fallback polling).
func (s *Service) GetPublicOrderByNumber(ctx context.Context, slug, orderNumber string) (*OrderDetailView, error) {
	outletRow, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.GetPublicOrderByNumber: lookup outlet: %w", err)
	}

	orderRow, err := s.queries.GetOrderByNumberAndOutlet(ctx, db.GetOrderByNumberAndOutletParams{
		OutletID:    outletRow.ID,
		OrderNumber: strings.TrimSpace(orderNumber),
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Pesanan tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.GetPublicOrderByNumber: lookup order: %w", err)
	}

	items, err := s.queries.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: outletRow.ID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("order.GetPublicOrderByNumber: list items: %w", err)
	}

	itemMods, err := s.queries.ListOrderItemModifiersByOrder(ctx, db.ListOrderItemModifiersByOrderParams{
		OutletID: outletRow.ID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("order.GetPublicOrderByNumber: list item modifiers: %w", err)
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

	payments, err := s.queries.ListPaymentsByOrder(ctx, db.ListPaymentsByOrderParams{
		OutletID: outletRow.ID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("order.GetPublicOrderByNumber: list payments: %w", err)
	}
	latestPayment := selectPrimaryPaymentView(payments, orderRow.PaymentStatus)

	tickets, err := s.queries.ListKitchenTicketsByOrder(ctx, db.ListKitchenTicketsByOrderParams{
		OutletID: outletRow.ID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("order.GetPublicOrderByNumber: list kitchen tickets: %w", err)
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
		if tbl, tblErr := s.queries.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
			OutletID: outletRow.ID,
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
		SubtotalIDR:           orderRow.SubtotalIdr,
		DiscountIDR:           orderRow.DiscountIdr,
		VoucherCode:           orderRow.VoucherCode,
		LoyaltyPointsRedeemed: orderRow.LoyaltyPointsRedeemed,
		LoyaltyDiscountIDR:    orderRow.LoyaltyDiscountIdr,
		ServiceChargeIDR:      orderRow.ServiceChargeIdr,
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

// SimulateDevPaymentPaid settles an order in development mode only (disabled in production)
// so developers can test the full QSR_PAY_FIRST flow locally without a public webhook tunnel.
func (s *Service) SimulateDevPaymentPaid(ctx context.Context, slug, orderNumber string) (*OrderDetailView, error) {
	if s.appEnv == "production" {
		return nil, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Simulasi pembayaran dinonaktifkan di production.", nil, nil)
	}

	outletRow, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.SimulateDevPaymentPaid: lookup outlet: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("order.SimulateDevPaymentPaid: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Error("order.SimulateDevPaymentPaid: rollback failed", "err", rbErr)
		}
	}()

	qtx := s.queries.WithTx(tx)

	orderRow, err := qtx.GetOrderByNumberAndOutlet(ctx, db.GetOrderByNumberAndOutletParams{
		OutletID:    outletRow.ID,
		OrderNumber: strings.TrimSpace(orderNumber),
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Pesanan tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("order.SimulateDevPaymentPaid: lookup order: %w", err)
	}

	var createdTicketCards []kitchen.TicketCardView
	var settledOrder *db.Order

	if orderRow.PaymentStatus != "PAID" {
		payments, err := qtx.ListPaymentsByOrder(ctx, db.ListPaymentsByOrderParams{
			OutletID: outletRow.ID,
			OrderID:  orderRow.ID,
		})
		if err != nil {
			return nil, fmt.Errorf("order.SimulateDevPaymentPaid: list payments: %w", err)
		}
		var settledPaymentID uuid.UUID
		for _, p := range payments {
			if p.Status == "PENDING" {
				if _, err := qtx.MarkPaymentPaid(ctx, db.MarkPaymentPaidParams{
					OutletID: outletRow.ID,
					ID:       p.ID,
				}); err != nil {
					return nil, fmt.Errorf("order.SimulateDevPaymentPaid: mark payment paid: %w", err)
				}
				settledPaymentID = p.ID
				break
			}
		}

		updatedOrder, err := qtx.MarkOrderPaid(ctx, db.MarkOrderPaidParams{
			OutletID:     outletRow.ID,
			ID:           orderRow.ID,
			PaidTotalIdr: orderRow.GrandTotalIdr,
		})
		if err != nil {
			return nil, fmt.Errorf("order.SimulateDevPaymentPaid: mark order paid: %w", err)
		}

		// Do not duplicate kitchen tickets if OPEN_BILL already dispatched them to kitchen.
		existingTickets, tErr := qtx.ListKitchenTicketsByOrder(ctx, db.ListKitchenTicketsByOrderParams{
			OutletID: outletRow.ID,
			OrderID:  updatedOrder.ID,
		})
		var createdTickets []db.KitchenTicket
		if tErr == nil && len(existingTickets) == 0 {
			createdTickets, err = createKitchenTicketsForOrderTx(ctx, qtx, updatedOrder)
			if err != nil {
				return nil, fmt.Errorf("order.SimulateDevPaymentPaid: split kitchen tickets: %w", err)
			}
			createdTicketCards, err = kitchen.BuildTicketCardsForOrder(ctx, qtx, updatedOrder, createdTickets)
			if err != nil {
				return nil, fmt.Errorf("order.SimulateDevPaymentPaid: build ticket cards: %w", err)
			}
		}

		settingsCfg := outlet.DefaultQSRConfig()
		if cfgLoaded, cfgErr := s.outletSvc.GetSettings(ctx, outletRow.ID); cfgErr == nil {
			settingsCfg = cfgLoaded
		}

		// Auto-close Open Bill table session & mark Saung as NEEDS_CLEANING when all orders are paid.
		if updatedOrder.TableSessionID != nil && (updatedOrder.BillingMode == "OPEN_BILL" || settingsCfg.OperationMode == "RESTO_OPEN_BILL") {
			if _, stErr := qtx.RecordOrderPaymentProgress(ctx, db.RecordOrderPaymentProgressParams{
				OutletID:      outletRow.ID,
				ID:            updatedOrder.ID,
				PaidTotalIdr:  updatedOrder.GrandTotalIdr,
				PaymentStatus: "PAID",
				Status:        "COMPLETED",
			}); stErr == nil {
				updatedOrder.Status = "COMPLETED"
			}
			sessOrders, sErr := qtx.ListActiveOrdersByTableSession(ctx, db.ListActiveOrdersByTableSessionParams{
				OutletID:       outletRow.ID,
				TableSessionID: updatedOrder.TableSessionID,
			})
			allPaid := true
			if sErr == nil {
				for _, so := range sessOrders {
					if so.ID != updatedOrder.ID && so.PaymentStatus != "PAID" {
						allPaid = false
						break
					}
				}
			}
			if allPaid {
				if closedSess, cErr := qtx.CloseTableSession(ctx, db.CloseTableSessionParams{
					OutletID: outletRow.ID,
					ID:       *updatedOrder.TableSessionID,
				}); cErr == nil {
					if _, clErr := qtx.SetDiningTableCleaningStatus(ctx, db.SetDiningTableCleaningStatusParams{
						OutletID:       outletRow.ID,
						ID:             closedSess.TableID,
						CleaningStatus: "NEEDS_CLEANING",
					}); clErr != nil {
						return nil, fmt.Errorf("order.SimulateDevPaymentPaid: mark table cleaning: %w", clErr)
					}
				}
			}
		}
		if settledPaymentID != uuid.Nil && (settingsCfg.FoodcourtRules.Enabled || settingsCfg.OperationMode == "FOODCOURT_MULTI_TENANT") {
			if err := foodcourt.RecordOrderLedgersTx(
				ctx, qtx, outletRow.ID, updatedOrder, settledPaymentID, settingsCfg.FoodcourtRules.DefaultCommissionBPS,
			); err != nil {
				return nil, fmt.Errorf("order.SimulateDevPaymentPaid: record foodcourt ledger: %w", err)
			}
		}

		if s.printingSvc != nil {
			if err := s.printingSvc.EnqueuePaidOrderJobsTx(ctx, qtx, updatedOrder, settingsCfg.ReceiptFooterText, createdTickets); err != nil {
				return nil, fmt.Errorf("order.SimulateDevPaymentPaid: enqueue print jobs: %w", err)
			}
		}
		if s.crmSvc != nil && updatedOrder.CustomerPhone != "" {
			earned, balance, lErr := s.crmSvc.AwardLoyaltyPointsTx(
				ctx, qtx, outletRow.TenantID, outletRow.ID, updatedOrder.ID,
				updatedOrder.CustomerPhone, updatedOrder.CustomerName, updatedOrder.GrandTotalIdr,
			)
			if lErr != nil {
				return nil, fmt.Errorf("order.SimulateDevPaymentPaid: award loyalty: %w", lErr)
			}
			if earned > 0 {
				defer s.crmSvc.EnqueueReceiptNotification(context.Background(), crm.SendWahaReceiptPayload{
					OutletID:      outletRow.ID,
					OutletName:    outletRow.Name,
					PhoneE164:     updatedOrder.CustomerPhone,
					OrderNumber:   updatedOrder.OrderNumber,
					QueueNumber:   updatedOrder.QueueNumber,
					GrandTotalIDR: updatedOrder.GrandTotalIdr,
					PointsEarned:  earned,
					PointsBalance: balance,
				})
			}
		}
		settledOrder = &updatedOrder
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("order.SimulateDevPaymentPaid: commit tx: %w", err)
	}

	if settledOrder != nil {
		if s.hub != nil {
			now := time.Now().UTC()
			s.hub.BroadcastOrder(outletRow.Slug, settledOrder.OrderNumber, ws.Event{
				Type:      ws.EventOrderPaymentPaid,
				OutletID:  outletRow.ID,
				Timestamp: now,
				Payload: map[string]any{
					"order_id":     settledOrder.ID,
					"order_number": settledOrder.OrderNumber,
					"queue_number": settledOrder.QueueNumber,
					"status":       settledOrder.Status,
				},
			})
			for _, card := range createdTicketCards {
				sid := card.StationID
				s.hub.BroadcastOutlet(outletRow.ID, &sid, ws.Event{
					Type:       ws.EventKDSTicketCreated,
					OutletID:   outletRow.ID,
					SequenceID: card.SequenceID,
					Timestamp:  now,
					Payload:    card,
				})
			}
		}
		if s.printingSvc != nil {
			go s.printingSvc.DispatchPendingForOutlet(context.Background(), outletRow.ID)
		}
	}

	return s.GetPublicOrderByNumber(ctx, slug, orderNumber)
}

func createKitchenTicketsForOrderTx(ctx context.Context, qtx *db.Queries, orderRow db.Order) ([]db.KitchenTicket, error) {
	items, err := qtx.ListOrderItemsByOrder(ctx, db.ListOrderItemsByOrderParams{
		OutletID: orderRow.OutletID,
		OrderID:  orderRow.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("list items: %w", err)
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

func hashRequest(v any) (string, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return "", fmt.Errorf("marshal for hash: %w", err)
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:]), nil
}

func generateOrderNumber(now time.Time, queueNumber int32) (string, error) {
	buf := make([]byte, 2)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("rand suffix: %w", err)
	}
	suffix := strings.ToUpper(hex.EncodeToString(buf))
	return fmt.Sprintf("ORD-%s-%04d-%s", now.Format("20060102"), queueNumber, suffix), nil
}

package order_test

import (
	"bytes"
	"context"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/auth"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/order"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/router"
)

func TestCheckoutHandler_ValidationWithoutDB(t *testing.T) {
	log := logger.New("test")
	cfg := &config.Config{
		AppEnv:              "test",
		JWTAccessSecret:     "test-access-secret-minimum-32-characters-long",
		JWTRefreshSecret:    "test-refresh-secret-minimum-32-characters-long",
		CORSAllowedOrigins:  []string{"http://localhost:3000"},
		EncryptionMasterKey: bytes.Repeat([]byte{0x11}, 32),
	}

	svc := order.NewService(nil, nil, nil, nil, nil, "test", log)
	h := order.NewHandler(svc, log)
	r := router.New(router.Dependencies{
		Config:       cfg,
		Log:          log,
		OrderHandler: h,
	})

	// Empty items must return 400 VALIDATION_ERROR.
	req := httptest.NewRequest(http.MethodPost, "/api/v1/public/outlets/demo/orders", bytes.NewBufferString(`{"order_channel":"QR_DINE_IN","items":[]}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", uuid.NewString())
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("empty items status = %d, want 400", rec.Code)
	}

	// Missing Idempotency-Key must return 400 VALIDATION_ERROR.
	validBody := fmt.Sprintf(`{"order_channel":"QR_DINE_IN","items":[{"product_id":"%s","quantity":1}]}`, uuid.NewString())
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/public/outlets/demo/orders", bytes.NewBufferString(validBody))
	req2.Header.Set("Content-Type", "application/json")
	rec2 := httptest.NewRecorder()
	r.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusBadRequest {
		t.Fatalf("missing Idempotency-Key status = %d, want 400", rec2.Code)
	}
}

// setupIntegrationEnv connects to PostgreSQL 17 if reachable (e.g., via Docker Compose dev),
// skipping gracefully only when no live PostgreSQL instance is running.
func setupIntegrationEnv(t *testing.T) (*pgxpool.Pool, http.Handler, db.Outlet, db.Product, db.Modifier, string) {
	t.Helper()
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		dbURL = os.Getenv("DATABASE_URL")
	}
	if dbURL == "" {
		dbURL = "postgres://qsr_dev:qsr_dev_password_change_me@localhost:5439/qsr_o2o?sslmode=disable"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping DB integration test (pool init): %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("skipping DB integration test (PostgreSQL not running locally): %v", err)
	}

	var hasOutlets bool
	if err := pool.QueryRow(ctx, `SELECT to_regclass('public.outlets') IS NOT NULL`).Scan(&hasOutlets); err != nil || !hasOutlets {
		pool.Close()
		t.Skipf("skipping DB integration test: schema migrations not yet applied")
	}

	t.Cleanup(func() {
		pool.Close()
	})

	masterKey := bytes.Repeat([]byte{0x7A}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("NewCrypto: %v", err)
	}

	cfg := &config.Config{
		AppEnv:              "test",
		JWTAccessSecret:     "integration-access-secret-minimum-32-chars",
		JWTRefreshSecret:    "integration-refresh-secret-minimum-32-chars",
		JWTAccessTTL:        15 * time.Minute,
		JWTRefreshTTL:       24 * time.Hour,
		EncryptionMasterKey: masterKey,
		CORSAllowedOrigins:  []string{"http://localhost:3000"},
	}
	log := logger.New("test")
	q := db.New(pool)

	suffix := uuid.NewString()[:8]
	tenantRow, err := q.CreateTenant(context.Background(), db.CreateTenantParams{
		Name: "Test Tenant " + suffix, Slug: "test-tenant-" + suffix, SubscriptionPlan: "PRO", SubscriptionStatus: "ACTIVE", MaxOutlets: 5,
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	outletRow, err := q.CreateOutlet(context.Background(), db.CreateOutletParams{
		TenantID: tenantRow.ID, Name: "Test Outlet " + suffix, Slug: "test-outlet-" + suffix, Timezone: "Asia/Jakarta", BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("CreateOutlet: %v", err)
	}

	settingsRaw, err := json.Marshal(outlet.DefaultQSRConfig())
	if err != nil {
		t.Fatalf("marshal settings: %v", err)
	}
	if _, err := q.UpsertOutletSettings(context.Background(), db.UpsertOutletSettingsParams{
		OutletID: outletRow.ID, Config: settingsRaw,
	}); err != nil {
		t.Fatalf("UpsertOutletSettings: %v", err)
	}

	midtransKey := "SIM-Midtrans-Test-Key-" + suffix
	encKey, err := cryptoHelper.Encrypt(midtransKey)
	if err != nil {
		t.Fatalf("Encrypt midtrans key: %v", err)
	}
	if _, err := q.UpsertOutletPaymentConfig(context.Background(), db.UpsertOutletPaymentConfigParams{
		OutletID: outletRow.ID, Provider: "MIDTRANS", IsProduction: false, IsActive: true, EncryptedServerKey: encKey, QrisAcquirer: "gopay",
	}); err != nil {
		t.Fatalf("UpsertOutletPaymentConfig: %v", err)
	}

	stationRow, err := q.CreateKitchenStation(context.Background(), db.CreateKitchenStationParams{
		OutletID: outletRow.ID, Name: "Dapur Test", Code: "KITCHEN", SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateKitchenStation: %v", err)
	}
	catRow, err := q.CreateCategory(context.Background(), db.CreateCategoryParams{
		OutletID: outletRow.ID, Name: "Mie", SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	mgRow, err := q.CreateModifierGroup(context.Background(), db.CreateModifierGroupParams{
		OutletID: outletRow.ID, Name: "Level Pedas", SelectionType: "SINGLE", MinSelect: 1, MaxSelect: 1, IsRequired: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateModifierGroup: %v", err)
	}
	modRow, err := q.CreateModifier(context.Background(), db.CreateModifierParams{
		OutletID: outletRow.ID, ModifierGroupID: mgRow.ID, Name: "Level 3", PriceDeltaIdr: 1000, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateModifier: %v", err)
	}
	prodRow, err := q.CreateProduct(context.Background(), db.CreateProductParams{
		OutletID: outletRow.ID, CategoryID: catRow.ID, StationID: &stationRow.ID, Sku: "TEST-MIE-1",
		Name: "Mie Test", PriceIdr: 15000, TrackStock: true, DailyStock: 3, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	if err := q.AttachModifierGroupToProduct(context.Background(), db.AttachModifierGroupToProductParams{
		ProductID: prodRow.ID, ModifierGroupID: mgRow.ID, SortOrder: 1,
	}); err != nil {
		t.Fatalf("AttachModifierGroupToProduct: %v", err)
	}

	authSvc := auth.NewService(q, cfg)
	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)

	handler := router.New(router.Dependencies{
		Config:         cfg,
		Log:            log,
		OutletFinder:   q,
		AuthHandler:    auth.NewHandler(authSvc, log),
		OutletHandler:  outlet.NewHandler(outletSvc, log),
		CatalogHandler: catalog.NewHandler(catalogSvc, log),
		OrderHandler:   order.NewHandler(orderSvc, log),
		PaymentHandler: payment.NewHandler(paymentSvc, log),
	})

	return pool, handler, outletRow, prodRow, modRow, midtransKey
}

func TestIntegration_Checkout_Idempotency_And_WebhookSettlement(t *testing.T) {
	pool, h, outletRow, prodRow, modRow, midtransKey := setupIntegrationEnv(t)

	idemKey := "idem-" + uuid.NewString()
	reqPayload := order.CreatePublicOrderInput{
		OrderChannel: "QR_PICKUP",
		CustomerName: "Budi",
		Items: []order.CheckoutItemInput{
			{ProductID: prodRow.ID, Quantity: 2, ModifierIDs: []uuid.UUID{modRow.ID}, Notes: "Tanpa daun bawang"},
		},
	}
	bodyBytes, err := json.Marshal(reqPayload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}

	// 1. First checkout -> 201 Created, stock drops 3 -> 1.
	req1 := httptest.NewRequest(http.MethodPost, "/api/v1/public/outlets/"+outletRow.Slug+"/orders", bytes.NewReader(bodyBytes))
	req1.Header.Set("Content-Type", "application/json")
	req1.Header.Set("Idempotency-Key", idemKey)
	rec1 := httptest.NewRecorder()
	h.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusCreated {
		t.Fatalf("first checkout status = %d, body = %s", rec1.Code, rec1.Body.String())
	}

	var resp1 struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(rec1.Body.Bytes(), &resp1); err != nil {
		t.Fatalf("unmarshal checkout response: %v", err)
	}
	if resp1.Data.GrandTotalIDR != 37000 {
		t.Fatalf("GrandTotalIDR = %d, want 37000", resp1.Data.GrandTotalIDR)
	}
	if resp1.Data.Payment == nil || resp1.Data.Payment.QRISString == "" {
		t.Fatalf("expected QRIS payment to be generated")
	}

	// 2. Idempotency retry with identical key + payload -> replay without decrementing stock again.
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/public/outlets/"+outletRow.Slug+"/orders", bytes.NewReader(bodyBytes))
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("Idempotency-Key", idemKey)
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusCreated {
		t.Fatalf("idempotency retry status = %d, want 201", rec2.Code)
	}
	if rec2.Header().Get("X-Idempotency-Replayed") != "true" {
		t.Fatalf("expected X-Idempotency-Replayed header on retry")
	}

	var resp2 struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(rec2.Body.Bytes(), &resp2); err != nil {
		t.Fatalf("unmarshal replay response: %v", err)
	}
	if resp2.Data.OrderNumber != resp1.Data.OrderNumber {
		t.Fatalf("replay order number mismatch: got %s, want %s", resp2.Data.OrderNumber, resp1.Data.OrderNumber)
	}

	q := db.New(pool)
	prodAfter, err := q.GetProductByID(context.Background(), db.GetProductByIDParams{OutletID: outletRow.ID, ID: prodRow.ID})
	if err != nil {
		t.Fatalf("GetProductByID: %v", err)
	}
	if prodAfter.DailyStock != 1 {
		t.Fatalf("daily_stock after idempotent retry = %d, want 1", prodAfter.DailyStock)
	}

	// 3. Idempotency key reused with DIFFERENT payload -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH.
	diffPayload := reqPayload
	diffPayload.CustomerName = "Budi Berbeda"
	diffBytes, err := json.Marshal(diffPayload)
	if err != nil {
		t.Fatalf("marshal diff payload: %v", err)
	}
	req3 := httptest.NewRequest(http.MethodPost, "/api/v1/public/outlets/"+outletRow.Slug+"/orders", bytes.NewReader(diffBytes))
	req3.Header.Set("Content-Type", "application/json")
	req3.Header.Set("Idempotency-Key", idemKey)
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusConflict {
		t.Fatalf("idempotency payload mismatch status = %d, want 409", rec3.Code)
	}

	// 4. Midtrans webhook with INVALID signature -> 401 UNAUTHORIZED.
	badWebhook := fmt.Sprintf(`{"transaction_id":"tx-%s","order_id":"%s","status_code":"200","gross_amount":"37000.00","transaction_status":"settlement","signature_key":"bad-signature"}`, uuid.NewString(), resp1.Data.OrderNumber)
	whBadReq := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/midtrans/"+outletRow.ID.String(), bytes.NewBufferString(badWebhook))
	whBadRec := httptest.NewRecorder()
	h.ServeHTTP(whBadRec, whBadReq)
	if whBadRec.Code != http.StatusUnauthorized {
		t.Fatalf("invalid webhook signature status = %d, want 401", whBadRec.Code)
	}

	// 5. Midtrans webhook with VALID SHA-512 signature -> 200 OK, PAID + kitchen ticket created.
	txID := "tx-" + uuid.NewString()
	sigSum := sha512.Sum512([]byte(resp1.Data.OrderNumber + "200" + "37000.00" + midtransKey))
	validSig := hex.EncodeToString(sigSum[:])
	goodWebhook := fmt.Sprintf(`{"transaction_id":"%s","order_id":"%s","status_code":"200","gross_amount":"37000.00","transaction_status":"settlement","signature_key":"%s"}`, txID, resp1.Data.OrderNumber, validSig)

	whGoodReq := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/midtrans/"+outletRow.ID.String(), bytes.NewBufferString(goodWebhook))
	whGoodRec := httptest.NewRecorder()
	h.ServeHTTP(whGoodRec, whGoodReq)
	if whGoodRec.Code != http.StatusOK {
		t.Fatalf("valid webhook status = %d, body = %s", whGoodRec.Code, whGoodRec.Body.String())
	}

	tickets, err := q.ListKitchenTicketsByOrder(context.Background(), db.ListKitchenTicketsByOrderParams{
		OutletID: outletRow.ID,
		OrderID:  resp1.Data.ID,
	})
	if err != nil {
		t.Fatalf("ListKitchenTicketsByOrder: %v", err)
	}
	if len(tickets) != 1 {
		t.Fatalf("expected 1 kitchen ticket after settlement, got %d", len(tickets))
	}

	// 6. Duplicate webhook delivery with same transaction_id -> 200 OK ignored, still 1 ticket.
	whDupReq := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/midtrans/"+outletRow.ID.String(), bytes.NewBufferString(goodWebhook))
	whDupRec := httptest.NewRecorder()
	h.ServeHTTP(whDupRec, whDupReq)
	if whDupRec.Code != http.StatusOK {
		t.Fatalf("duplicate webhook status = %d, want 200", whDupRec.Code)
	}
	ticketsAfterDup, err := q.ListKitchenTicketsByOrder(context.Background(), db.ListKitchenTicketsByOrderParams{
		OutletID: outletRow.ID,
		OrderID:  resp1.Data.ID,
	})
	if err != nil {
		t.Fatalf("ListKitchenTicketsByOrder after dup: %v", err)
	}
	if len(ticketsAfterDup) != 1 {
		t.Fatalf("duplicate webhook created extra tickets: got %d, want 1", len(ticketsAfterDup))
	}
}

func TestIntegration_AtomicStockConflict_ConcurrentZeroOverselling(t *testing.T) {
	pool, h, outletRow, prodRow, modRow, _ := setupIntegrationEnv(t)

	// Product starts with daily_stock = 3. Fire 5 concurrent orders each requesting qty = 2.
	// Exactly 1 must succeed (201) and 4 must fail with 409 OUT_OF_STOCK. Final stock must be 1.
	const workers = 5
	var wg sync.WaitGroup
	results := make([]int, workers)

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			payload := order.CreatePublicOrderInput{
				OrderChannel: "QR_PICKUP",
				CustomerName: fmt.Sprintf("RaceUser-%d", idx),
				Items: []order.CheckoutItemInput{
					{ProductID: prodRow.ID, Quantity: 2, ModifierIDs: []uuid.UUID{modRow.ID}},
				},
			}
			b, err := json.Marshal(payload)
			if err != nil {
				results[idx] = 500
				return
			}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/public/outlets/"+outletRow.Slug+"/orders", bytes.NewReader(b))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Idempotency-Key", "race-"+uuid.NewString())
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			results[idx] = rec.Code
		}(i)
	}
	wg.Wait()

	createdCnt, conflictCnt := 0, 0
	for _, code := range results {
		switch code {
		case http.StatusCreated:
			createdCnt++
		case http.StatusConflict:
			conflictCnt++
		default:
			t.Fatalf("unexpected status code in concurrent stock race: %d (all=%v)", code, results)
		}
	}

	if createdCnt != 1 || conflictCnt != workers-1 {
		t.Fatalf("expected 1 created & %d conflicts, got created=%d conflict=%d (all=%v)",
			workers-1, createdCnt, conflictCnt, results)
	}

	q := db.New(pool)
	prodAfter, err := q.GetProductByID(context.Background(), db.GetProductByIDParams{OutletID: outletRow.ID, ID: prodRow.ID})
	if err != nil {
		t.Fatalf("GetProductByID: %v", err)
	}
	if prodAfter.DailyStock != 1 {
		t.Fatalf("final daily_stock = %d, want 1 (overselling detected!)", prodAfter.DailyStock)
	}
}

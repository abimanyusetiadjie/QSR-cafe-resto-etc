package order_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/analytics"
	"qsr-o2o/api/internal/modules/auth"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/crm"
	"qsr-o2o/api/internal/modules/foodcourt"
	"qsr-o2o/api/internal/modules/kitchen"
	"qsr-o2o/api/internal/modules/order"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/modules/printing"
	"qsr-o2o/api/internal/modules/shift"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/router"
	"qsr-o2o/api/internal/ws"
)

type phase4TestEnv struct {
	pool         *pgxpool.Pool
	queries      *db.Queries
	handler      http.Handler
	outlet       db.Outlet
	vendorA      db.FoodcourtVendor
	vendorB      db.FoodcourtVendor
	stationA     db.KitchenStation
	stationB     db.KitchenStation
	productA     db.Product
	productB     db.Product
	ownerToken   string
	cashierToken string
}

func setupPhase4Env(t *testing.T) *phase4TestEnv {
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
		t.Skipf("skipping phase 4 test (pool): %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("skipping phase 4 test (postgres unreachable): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	masterKey := bytes.Repeat([]byte{0x4D}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("NewCrypto: %v", err)
	}

	cfg := &config.Config{
		AppEnv:              "development",
		JWTAccessSecret:     "phase4-access-secret-minimum-32-chars-ok",
		JWTRefreshSecret:    "phase4-refresh-secret-minimum-32-chars-ok",
		JWTAccessTTL:        30 * time.Minute,
		JWTRefreshTTL:       24 * time.Hour,
		EncryptionMasterKey: masterKey,
		CORSAllowedOrigins:  []string{"http://localhost:3000"},
	}
	log := logger.New("test")
	q := db.New(pool)
	bg := context.Background()

	suffix := uuid.NewString()[:8]
	tenantRow, err := q.CreateTenant(bg, db.CreateTenantParams{
		Name: "P4 Tenant " + suffix, Slug: "p4-tenant-" + suffix, SubscriptionPlan: "PRO", SubscriptionStatus: "ACTIVE", MaxOutlets: 5,
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	outletRow, err := q.CreateOutlet(bg, db.CreateOutletParams{
		TenantID: tenantRow.ID, Name: "P4 Foodcourt " + suffix, Slug: "p4-fc-" + suffix, Timezone: "Asia/Jakarta", BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("CreateOutlet: %v", err)
	}

	fcCfg := outlet.DefaultQSRConfig()
	fcCfg.OperationMode = "FOODCOURT_MULTI_TENANT"
	fcCfg.BillingMode = "PAY_FIRST"
	fcCfg.TaxPB1BPS = 0
	fcCfg.ServiceChargeBPS = 0
	fcCfg.RoundingUnit = 0
	fcCfg.FoodcourtRules = outlet.FoodcourtRules{
		Enabled:              true,
		DefaultCommissionBPS: 1500,
	}
	settingsRaw, err := json.Marshal(fcCfg)
	if err != nil {
		t.Fatalf("marshal settings: %v", err)
	}
	if _, err := q.UpsertOutletSettings(bg, db.UpsertOutletSettingsParams{
		OutletID: outletRow.ID, Config: settingsRaw,
	}); err != nil {
		t.Fatalf("UpsertOutletSettings: %v", err)
	}

	encKey, err := cryptoHelper.Encrypt("SIM-Phase4-Server-Key-" + suffix)
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if _, err := q.UpsertOutletPaymentConfig(bg, db.UpsertOutletPaymentConfigParams{
		OutletID: outletRow.ID, Provider: "MIDTRANS", IsProduction: false, IsActive: true,
		EncryptedServerKey: encKey, QrisAcquirer: "gopay",
	}); err != nil {
		t.Fatalf("UpsertOutletPaymentConfig: %v", err)
	}

	vendorA, err := q.CreateFoodcourtVendor(bg, db.CreateFoodcourtVendorParams{
		OutletID: outletRow.ID, Name: "Booth Bakmi A", Slug: "booth-bakmi-a", CommissionBps: 1500,
		BankAccountInfo: []byte(`{"bank":"BCA"}`), IsActive: true,
	})
	if err != nil {
		t.Fatalf("CreateFoodcourtVendor A: %v", err)
	}
	vendorB, err := q.CreateFoodcourtVendor(bg, db.CreateFoodcourtVendorParams{
		OutletID: outletRow.ID, Name: "Booth Sate B", Slug: "booth-sate-b", CommissionBps: 2000,
		BankAccountInfo: []byte(`{"bank":"Mandiri"}`), IsActive: true,
	})
	if err != nil {
		t.Fatalf("CreateFoodcourtVendor B: %v", err)
	}

	stA, err := q.CreateKitchenStation(bg, db.CreateKitchenStationParams{
		OutletID: outletRow.ID, VendorID: &vendorA.ID, Name: "Dapur Bakmi A", Code: "ST-A", SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateKitchenStation A: %v", err)
	}
	stB, err := q.CreateKitchenStation(bg, db.CreateKitchenStationParams{
		OutletID: outletRow.ID, VendorID: &vendorB.ID, Name: "Dapur Sate B", Code: "ST-B", SortOrder: 2,
	})
	if err != nil {
		t.Fatalf("CreateKitchenStation B: %v", err)
	}

	catA, err := q.CreateCategory(bg, db.CreateCategoryParams{OutletID: outletRow.ID, VendorID: &vendorA.ID, Name: "Bakmi", SortOrder: 1})
	if err != nil {
		t.Fatalf("CreateCategory A: %v", err)
	}
	catB, err := q.CreateCategory(bg, db.CreateCategoryParams{OutletID: outletRow.ID, VendorID: &vendorB.ID, Name: "Sate", SortOrder: 2})
	if err != nil {
		t.Fatalf("CreateCategory B: %v", err)
	}

	prodA, err := q.CreateProduct(bg, db.CreateProductParams{
		OutletID: outletRow.ID, CategoryID: catA.ID, StationID: &stA.ID, VendorID: &vendorA.ID,
		Sku: "FC-A1", Name: "Bakmi Spesial", PriceIdr: 40000, TrackStock: true, DailyStock: 20, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateProduct A: %v", err)
	}
	prodB, err := q.CreateProduct(bg, db.CreateProductParams{
		OutletID: outletRow.ID, CategoryID: catB.ID, StationID: &stB.ID, VendorID: &vendorB.ID,
		Sku: "FC-B1", Name: "Sate Taichan", PriceIdr: 30000, TrackStock: true, DailyStock: 20, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateProduct B: %v", err)
	}

	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("bcrypt: %v", err)
	}
	pinHash, err := bcrypt.GenerateFromPassword([]byte("123456"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("bcrypt pin: %v", err)
	}

	ownerEmail := fmt.Sprintf("owner-p4-%s@test.local", suffix)
	cashierEmail := fmt.Sprintf("kasir-p4-%s@test.local", suffix)

	if _, err := q.CreateUser(bg, db.CreateUserParams{
		TenantID: &tenantRow.ID, OutletID: &outletRow.ID, FullName: "Owner P4",
		Email: ownerEmail, PasswordHash: string(passHash), Role: "owner",
		ManagerPinHash: pgtype.Text{String: string(pinHash), Valid: true},
	}); err != nil {
		t.Fatalf("CreateUser owner: %v", err)
	}
	if _, err := q.CreateUser(bg, db.CreateUserParams{
		TenantID: &tenantRow.ID, OutletID: &outletRow.ID, FullName: "Kasir P4",
		Email: cashierEmail, PasswordHash: string(passHash), Role: "cashier",
	}); err != nil {
		t.Fatalf("CreateUser cashier: %v", err)
	}

	hub := ws.NewHub(log)
	authSvc := auth.NewService(q, cfg)
	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	printingSvc := printing.NewService(q, hub, log)
	crmSvc := crm.NewService(q, cryptoHelper, nil, log)
	shiftSvc := shift.NewService(pool, log)
	fcSvc := foodcourt.NewService(q, log)
	analyticsSvc := analytics.NewService(q, log)

	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	paymentSvc.SetRealtime(hub, printingSvc)
	paymentSvc.SetCRM(crmSvc)

	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)
	orderSvc.SetRealtime(hub, printingSvc)
	orderSvc.SetCRM(crmSvc)

	kitchenSvc := kitchen.NewService(pool, outletSvc, hub, log)

	r := router.New(router.Dependencies{
		Config:           cfg,
		Log:              log,
		OutletFinder:     q,
		AuthHandler:      auth.NewHandler(authSvc, log),
		OutletHandler:    outlet.NewHandler(outletSvc, log),
		CatalogHandler:   catalog.NewHandler(catalogSvc, log),
		OrderHandler:     order.NewHandler(orderSvc, log),
		PaymentHandler:   payment.NewHandler(paymentSvc, log),
		KitchenHandler:   kitchen.NewHandler(kitchenSvc, log),
		PrintingHandler:  printing.NewHandler(printingSvc, log),
		ShiftHandler:     shift.NewHandler(shiftSvc, log),
		CRMHandler:       crm.NewHandler(crmSvc, log),
		FoodcourtHandler: foodcourt.NewHandler(fcSvc, log),
		AnalyticsHandler: analytics.NewHandler(analyticsSvc, log),
	})

	login := func(email string) string {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(fmt.Sprintf(`{"email":%q,"password":"password123"}`, email)))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("login %s status=%d body=%s", email, rec.Code, rec.Body.String())
		}
		var out struct {
			Data struct {
				AccessToken string `json:"access_token"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode login: %v", err)
		}
		return out.Data.AccessToken
	}

	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), `DELETE FROM foodcourt_ledgers WHERE outlet_id = $1`, outletRow.ID); err != nil {
			t.Logf("cleanup ledgers failed: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM void_audits WHERE outlet_id = $1`, outletRow.ID); err != nil {
			t.Logf("cleanup void_audits failed: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM orders WHERE outlet_id = $1`, outletRow.ID); err != nil {
			t.Logf("cleanup orders failed: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM users WHERE tenant_id = $1`, tenantRow.ID); err != nil {
			t.Logf("cleanup users failed: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM outlets WHERE id = $1`, outletRow.ID); err != nil {
			t.Logf("cleanup outlet failed: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM tenants WHERE id = $1`, tenantRow.ID); err != nil {
			t.Logf("cleanup tenant failed: %v", err)
		}
	})

	return &phase4TestEnv{
		pool:         pool,
		queries:      q,
		handler:      r,
		outlet:       outletRow,
		vendorA:      vendorA,
		vendorB:      vendorB,
		stationA:     stA,
		stationB:     stB,
		productA:     prodA,
		productB:     prodB,
		ownerToken:   login(ownerEmail),
		cashierToken: login(cashierEmail),
	}
}

func TestPhase4_FoodcourtMultiTenantCartSplitLedgerAndSettlement(t *testing.T) {
	env := setupPhase4Env(t)

	// 1. Verify public catalog exposes both vendors & vendor_slug filtering works
	catAll := doJSONReq(t, env.handler, http.MethodGet, fmt.Sprintf("/api/v1/public/outlets/%s/catalog", env.outlet.Slug), "", "", nil)
	if catAll.Code != http.StatusOK {
		t.Fatalf("catalog status=%d body=%s", catAll.Code, catAll.Body.String())
	}
	var catAllEnv struct {
		Data struct {
			Vendors  []struct{ Slug string } `json:"vendors"`
			Products []struct{ Name string } `json:"products"`
		} `json:"data"`
	}
	if err := json.Unmarshal(catAll.Body.Bytes(), &catAllEnv); err != nil {
		t.Fatalf("decode catalog: %v", err)
	}
	if len(catAllEnv.Data.Vendors) != 2 || len(catAllEnv.Data.Products) != 2 {
		t.Fatalf("expected 2 vendors & 2 products, got %+v", catAllEnv.Data)
	}

	catFiltered := doJSONReq(t, env.handler, http.MethodGet, fmt.Sprintf("/api/v1/public/outlets/%s/catalog?vendor_slug=booth-bakmi-a", env.outlet.Slug), "", "", nil)
	if catFiltered.Code != http.StatusOK {
		t.Fatalf("filtered catalog status=%d", catFiltered.Code)
	}
	var catFiltEnv struct {
		Data struct {
			Products []struct{ Name string } `json:"products"`
		} `json:"data"`
	}
	if err := json.Unmarshal(catFiltered.Body.Bytes(), &catFiltEnv); err != nil {
		t.Fatalf("decode filtered catalog: %v", err)
	}
	if len(catFiltEnv.Data.Products) != 1 || catFiltEnv.Data.Products[0].Name != "Bakmi Spesial" {
		t.Fatalf("vendor filter mismatch: %+v", catFiltEnv.Data.Products)
	}

	// 2. Single cross-vendor customer cart: 2x Bakmi (Rp80.000, 15% comm) + 1x Sate (Rp30.000, 20% comm) = Rp110.000
	ordRec := doJSONReq(t, env.handler, http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", env.outlet.Slug), "", uuid.NewString(), map[string]any{
		"order_channel": "QR_PICKUP",
		"customer_name": "Bima Foodcourt",
		"items": []map[string]any{
			{"product_id": env.productA.ID.String(), "quantity": 2},
			{"product_id": env.productB.ID.String(), "quantity": 1},
		},
	})
	if ordRec.Code != http.StatusCreated {
		t.Fatalf("checkout status=%d body=%s", ordRec.Code, ordRec.Body.String())
	}
	var ordEnv struct {
		Data struct {
			OrderNumber   string `json:"order_number"`
			GrandTotalIDR int64  `json:"grand_total_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(ordRec.Body.Bytes(), &ordEnv); err != nil {
		t.Fatalf("decode order: %v", err)
	}
	if ordEnv.Data.GrandTotalIDR != 110000 {
		t.Fatalf("grand_total_idr=%d want 110000", ordEnv.Data.GrandTotalIDR)
	}

	// 3. Single QRIS payment settled -> must split into 2 KDS tickets AND 2 foodcourt_ledgers rows
	paidRec := doJSONReq(t, env.handler, http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders/%s/dev-simulate-pay", env.outlet.Slug, ordEnv.Data.OrderNumber), "", "", nil)
	if paidRec.Code != http.StatusOK {
		t.Fatalf("dev-simulate-pay status=%d body=%s", paidRec.Code, paidRec.Body.String())
	}
	var paidEnv struct {
		Data struct {
			KitchenTickets []struct {
				StationID string `json:"station_id"`
			} `json:"kitchen_tickets"`
		} `json:"data"`
	}
	if err := json.Unmarshal(paidRec.Body.Bytes(), &paidEnv); err != nil {
		t.Fatalf("decode paid order: %v", err)
	}
	if len(paidEnv.Data.KitchenTickets) != 2 {
		t.Fatalf("expected 2 separate KDS tickets across 2 vendors, got %d", len(paidEnv.Data.KitchenTickets))
	}

	// 4. Inspect Admin Food Court Ledger Report
	ledgerURL := fmt.Sprintf("/api/v1/outlets/%s/admin/reports/foodcourt-ledger", env.outlet.ID)
	ledRec := doJSONReq(t, env.handler, http.MethodGet, ledgerURL, env.ownerToken, "", nil)
	if ledRec.Code != http.StatusOK {
		t.Fatalf("ledger report status=%d body=%s", ledRec.Code, ledRec.Body.String())
	}
	var ledEnv struct {
		Data struct {
			TotalGrossIDR      int64 `json:"total_gross_idr"`
			TotalCommissionIDR int64 `json:"total_commission_idr"`
			TotalNetVendorIDR  int64 `json:"total_net_vendor_idr"`
			TotalUnsettledIDR  int64 `json:"total_unsettled_idr"`
			Vendors            []struct {
				VendorID           string `json:"vendor_id"`
				TotalGrossIDR      int64  `json:"total_gross_idr"`
				TotalCommissionIDR int64  `json:"total_commission_idr"`
				TotalNetVendorIDR  int64  `json:"total_net_vendor_idr"`
				UnsettledNetIDR    int64  `json:"unsettled_net_idr"`
				SettledNetIDR      int64  `json:"settled_net_idr"`
			} `json:"vendors"`
		} `json:"data"`
	}
	if err := json.Unmarshal(ledRec.Body.Bytes(), &ledEnv); err != nil {
		t.Fatalf("decode ledger: %v", err)
	}
	// Vendor A: 80.000 * 15% = 12.000 comm, 68.000 net. Vendor B: 30.000 * 20% = 6.000 comm, 24.000 net.
	// Total: 110.000 gross, 18.000 comm, 92.000 net.
	if ledEnv.Data.TotalGrossIDR != 110000 || ledEnv.Data.TotalCommissionIDR != 18000 || ledEnv.Data.TotalNetVendorIDR != 92000 {
		t.Fatalf("ledger totals mismatch: %+v", ledEnv.Data)
	}
	if ledEnv.Data.TotalUnsettledIDR != 92000 {
		t.Fatalf("unsettled=%d want 92000", ledEnv.Data.TotalUnsettledIDR)
	}

	// 5. Settle Vendor A only -> verify Vendor A settled (68.000), Vendor B still unsettled (24.000)
	settleRec := doJSONReq(t, env.handler, http.MethodPost, ledgerURL+"/settle", env.ownerToken, "", map[string]any{
		"vendor_id": env.vendorA.ID.String(),
	})
	if settleRec.Code != http.StatusOK {
		t.Fatalf("settle status=%d body=%s", settleRec.Code, settleRec.Body.String())
	}
	var settleEnv struct {
		Data struct {
			SettledCount int64 `json:"settled_count"`
		} `json:"data"`
	}
	if err := json.Unmarshal(settleRec.Body.Bytes(), &settleEnv); err != nil {
		t.Fatalf("decode settle: %v", err)
	}
	if settleEnv.Data.SettledCount != 1 {
		t.Fatalf("settled_count=%d want 1", settleEnv.Data.SettledCount)
	}

	ledAfter := doJSONReq(t, env.handler, http.MethodGet, ledgerURL, env.ownerToken, "", nil)
	if ledAfter.Code != http.StatusOK {
		t.Fatalf("ledger after settle status=%d", ledAfter.Code)
	}
	var ledAfterEnv struct {
		Data struct {
			TotalUnsettledIDR int64 `json:"total_unsettled_idr"`
			TotalSettledIDR   int64 `json:"total_settled_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(ledAfter.Body.Bytes(), &ledAfterEnv); err != nil {
		t.Fatalf("decode ledger after: %v", err)
	}
	if ledAfterEnv.Data.TotalSettledIDR != 68000 || ledAfterEnv.Data.TotalUnsettledIDR != 24000 {
		t.Fatalf("post-settlement totals mismatch: %+v", ledAfterEnv.Data)
	}
}

func TestPhase4_AdminAnalyticsPaymentMaskingAndRBAC(t *testing.T) {
	env := setupPhase4Env(t)
	adminBase := fmt.Sprintf("/api/v1/outlets/%s/admin", env.outlet.ID)
	posBase := fmt.Sprintf("/api/v1/outlets/%s/pos", env.outlet.ID)

	// 1. Cashier must be blocked from Admin Analytics (403 FORBIDDEN)
	forbid := doJSONReq(t, env.handler, http.MethodGet, adminBase+"/reports/sales", env.cashierToken, "", nil)
	if forbid.Code != http.StatusForbidden {
		t.Fatalf("cashier admin access status=%d want 403", forbid.Code)
	}

	// 2. Create 2 paid POS orders (1 CASH Rp40.000, 1 EDC Rp60.000 -> total Rp100.000, AOV Rp50.000)
	o1 := doJSONReq(t, env.handler, http.MethodPost, posBase+"/orders", env.cashierToken, uuid.NewString(), map[string]any{
		"action": "PAY_NOW", "order_channel": "POS_TAKEAWAY", "payment_method": "CASH", "cash_received_idr": 50000,
		"items": []map[string]any{{"product_id": env.productA.ID.String(), "quantity": 1}},
	})
	if o1.Code != http.StatusCreated {
		t.Fatalf("pos order 1 status=%d body=%s", o1.Code, o1.Body.String())
	}
	o2 := doJSONReq(t, env.handler, http.MethodPost, posBase+"/orders", env.cashierToken, uuid.NewString(), map[string]any{
		"action": "PAY_NOW", "order_channel": "POS_TAKEAWAY", "payment_method": "EDC", "manual_ref_number": "EDC-123",
		"items": []map[string]any{{"product_id": env.productB.ID.String(), "quantity": 2}},
	})
	if o2.Code != http.StatusCreated {
		t.Fatalf("pos order 2 status=%d body=%s", o2.Code, o2.Body.String())
	}

	// 3. Verify Admin Sales Analytics Report
	salesRec := doJSONReq(t, env.handler, http.MethodGet, adminBase+"/reports/sales", env.ownerToken, "", nil)
	if salesRec.Code != http.StatusOK {
		t.Fatalf("sales report status=%d body=%s", salesRec.Code, salesRec.Body.String())
	}
	var salesEnv struct {
		Data struct {
			PaidOrders           int64 `json:"paid_orders"`
			GrossSalesIDR        int64 `json:"gross_sales_idr"`
			AverageOrderValueIDR int64 `json:"average_order_value_idr"`
			PaymentMethods       []struct {
				Method         string `json:"method"`
				TotalAmountIDR int64  `json:"total_amount_idr"`
			} `json:"payment_methods"`
			TopProducts []struct {
				ProductName     string `json:"product_name"`
				TotalRevenueIDR int64  `json:"total_revenue_idr"`
			} `json:"top_products"`
		} `json:"data"`
	}
	if err := json.Unmarshal(salesRec.Body.Bytes(), &salesEnv); err != nil {
		t.Fatalf("decode sales report: %v", err)
	}
	if salesEnv.Data.PaidOrders != 2 || salesEnv.Data.GrossSalesIDR != 100000 || salesEnv.Data.AverageOrderValueIDR != 50000 {
		t.Fatalf("sales KPI mismatch: %+v", salesEnv.Data)
	}
	if len(salesEnv.Data.PaymentMethods) != 2 || len(salesEnv.Data.TopProducts) != 2 {
		t.Fatalf("expected 2 payment methods & 2 top products: %+v", salesEnv.Data)
	}

	// 4. Verify BYO Payment Config masks plaintext secret key on GET
	secretKey := "SB-Mid-server-ULTRASECRET-9988"
	putPay := doJSONReq(t, env.handler, http.MethodPut, adminBase+"/payment-configs", env.ownerToken, "", map[string]any{
		"provider": "MIDTRANS", "is_production": false, "is_active": true,
		"server_key": secretKey, "qris_acquirer": "gopay",
	})
	if putPay.Code != http.StatusOK {
		t.Fatalf("put payment config status=%d body=%s", putPay.Code, putPay.Body.String())
	}
	getPay := doJSONReq(t, env.handler, http.MethodGet, adminBase+"/payment-configs", env.ownerToken, "", nil)
	if getPay.Code != http.StatusOK {
		t.Fatalf("get payment configs status=%d body=%s", getPay.Code, getPay.Body.String())
	}
	if strings.Contains(getPay.Body.String(), "ULTRASECRET") {
		t.Fatalf("SECURITY VIOLATION: plaintext server_key leaked in GET /admin/payment-configs")
	}
	if !strings.Contains(getPay.Body.String(), `"server_key_last4":"9988"`) {
		t.Fatalf("expected server_key_last4=9988 in response: %s", getPay.Body.String())
	}

	// 5. Verify Admin Catalog CRUD (Category -> Product -> Delete Product)
	catRec := doJSONReq(t, env.handler, http.MethodPost, adminBase+"/categories", env.ownerToken, "", map[string]any{
		"name": "Dessert Baru", "sort_order": 9,
	})
	if catRec.Code != http.StatusCreated {
		t.Fatalf("create category status=%d body=%s", catRec.Code, catRec.Body.String())
	}
	var catOut struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(catRec.Body.Bytes(), &catOut); err != nil {
		t.Fatalf("decode cat: %v", err)
	}

	prodRec := doJSONReq(t, env.handler, http.MethodPost, adminBase+"/products", env.ownerToken, "", map[string]any{
		"category_id":  catOut.Data.ID,
		"station_id":   env.stationA.ID.String(),
		"vendor_id":    env.vendorA.ID.String(),
		"sku":          "DES-01",
		"name":         "Puding Mangga",
		"price_idr":    18000,
		"track_stock":  true,
		"daily_stock":  15,
		"is_available": true,
	})
	if prodRec.Code != http.StatusCreated {
		t.Fatalf("create product status=%d body=%s", prodRec.Code, prodRec.Body.String())
	}
	var prodOut struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(prodRec.Body.Bytes(), &prodOut); err != nil {
		t.Fatalf("decode prod: %v", err)
	}

	delRec := doJSONReq(t, env.handler, http.MethodDelete, adminBase+"/products/"+prodOut.Data.ID, env.ownerToken, "", nil)
	if delRec.Code != http.StatusOK {
		t.Fatalf("delete product status=%d body=%s", delRec.Code, delRec.Body.String())
	}
}

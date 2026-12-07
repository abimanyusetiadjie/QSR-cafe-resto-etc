package order_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/analytics"
	"qsr-o2o/api/internal/modules/auth"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/crm"
	"qsr-o2o/api/internal/modules/foodcourt"
	"qsr-o2o/api/internal/modules/order"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/modules/promo"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/router"
)

// TestV12_Commercial_MultiBranch_VendorIsolation_And_Metrics validates all v1.2
// Tier 1, Tier 2, and Tier 3 features end-to-end against PostgreSQL and Chi v5:
//   - Promo/Voucher CRUD, public validation, & atomic quota exhaustion
//   - WA Loyalty point earning, atomic redemption, & over-redeem rejection (422)
//   - Store QR Pause/Resume (PATCH /pos/order-intake) & 422 enforcement
//   - COGS (HPP) & Gross Profit / Margin analytics
//   - POS Manual Discount >20% Manager PIN enforcement
//   - Automatic image resize (<=640px) & JPEG compression on product image upload
//   - Multi-Outlet Owner combined summary (GET /api/v1/owner/outlets)
//   - Dedicated Food Court Vendor Portal strict vendor_id isolation
//   - Prometheus telemetry exposition (GET /metrics)
func TestV12_Commercial_MultiBranch_VendorIsolation_And_Metrics(t *testing.T) {
	pool := openV11TestPool(t)
	ctx := context.Background()
	q := db.New(pool)
	log := logger.New("test")

	masterKey := bytes.Repeat([]byte{0x7E}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("new crypto: %v", err)
	}

	tmpUploadDir := t.TempDir()
	cfg := &config.Config{
		AppEnv:              "development",
		JWTAccessSecret:     "v12_test_access_secret_minimum_32_characters_long",
		JWTRefreshSecret:    "v12_test_refresh_secret_minimum_32_characters_long",
		JWTAccessTTL:        15 * time.Minute,
		JWTRefreshTTL:       24 * time.Hour,
		EncryptionMasterKey: masterKey,
		CORSAllowedOrigins:  []string{"http://localhost:3000"},
		UploadDir:           tmpUploadDir,
	}

	authSvc := auth.NewService(q, cfg)
	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	crmSvc := crm.NewService(q, cryptoHelper, nil, log)
	promoSvc := promo.NewService(q, log)
	foodcourtSvc := foodcourt.NewService(q, log)
	foodcourtSvc.SetCacheInvalidator(catalogSvc)
	analyticsSvc := analytics.NewService(q, log)
	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	paymentSvc.SetCRM(crmSvc)
	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)
	orderSvc.SetCRM(crmSvc)
	orderSvc.SetPromo(promoSvc)

	catalogHandler := catalog.NewHandler(catalogSvc, log)
	catalogHandler.SetUploadDir(tmpUploadDir)

	apiRouter := router.New(router.Dependencies{
		Config:           cfg,
		Log:              log,
		DBPool:           pool,
		OutletFinder:     q,
		AuthHandler:      auth.NewHandler(authSvc, log),
		OutletHandler:    outlet.NewHandler(outletSvc, log),
		CatalogHandler:   catalogHandler,
		OrderHandler:     order.NewHandler(orderSvc, log),
		PaymentHandler:   payment.NewHandler(paymentSvc, log),
		PromoHandler:     promo.NewHandler(promoSvc, log),
		CRMHandler:       crm.NewHandler(crmSvc, log),
		FoodcourtHandler: foodcourt.NewHandler(foodcourtSvc, log),
		AnalyticsHandler: analytics.NewHandler(analyticsSvc, log),
	})

	doJSON := func(method, path, token, idemKey string, body any) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		if body != nil {
			if err := json.NewEncoder(&buf).Encode(body); err != nil {
				t.Fatalf("encode request %s %s: %v", method, path, err)
			}
		}
		req := httptest.NewRequest(method, path, &buf)
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if idemKey != "" {
			req.Header.Set("Idempotency-Key", idemKey)
		}
		rec := httptest.NewRecorder()
		apiRouter.ServeHTTP(rec, req)
		return rec
	}

	suffix := uuid.NewString()[:8]
	tenantRow, err := q.CreateTenant(ctx, db.CreateTenantParams{
		Name:               "V12 Commercial Group " + suffix,
		Slug:               "v12-group-" + suffix,
		SubscriptionPlan:   "ENTERPRISE",
		SubscriptionStatus: "ACTIVE",
		MaxOutlets:         10,
	})
	if err != nil {
		t.Fatalf("create tenant: %v", err)
	}
	t.Cleanup(func() {
		cleanCtx := context.Background()
		for _, stmt := range []string{
			"DELETE FROM point_ledgers WHERE customer_id IN (SELECT id FROM customers WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1))",
			"DELETE FROM customers WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM foodcourt_ledgers WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM orders WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM vouchers WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM idempotency_keys WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM users WHERE tenant_id = $1",
			"DELETE FROM outlets WHERE tenant_id = $1",
			"DELETE FROM tenants WHERE id = $1",
		} {
			if _, delErr := pool.Exec(cleanCtx, stmt, tenantRow.ID); delErr != nil {
				t.Logf("cleanup warning (%s): %v", stmt, delErr)
			}
		}
	})

	// Create 2 outlets under same tenant to validate Multi-Outlet Owner summary.
	outletA, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantRow.ID,
		Name:            "V12 Foodcourt Flagship " + suffix,
		Slug:            "v12-fc-" + suffix,
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Komersial No. 12",
		Phone:           "6281212121212",
		BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("create outletA: %v", err)
	}
	outletB, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantRow.ID,
		Name:            "V12 Cabang Kedua " + suffix,
		Slug:            "v12-branch2-" + suffix,
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Cabang No. 2",
		Phone:           "6281212121213",
		BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("create outletB: %v", err)
	}

	fcCfg := outlet.DefaultQSRConfig()
	fcCfg.OperationMode = "FOODCOURT_MULTI_TENANT"
	fcCfg.FoodcourtRules = outlet.FoodcourtRules{
		Enabled:              true,
		DefaultCommissionBPS: 1500,
	}
	fcCfg.TaxPB1BPS = 0
	fcCfg.ServiceChargeBPS = 0
	fcCfg.RoundingUnit = 0
	fcCfg.LoyaltyRedeemIDRPerPoint = 100
	fcRaw, err := json.Marshal(fcCfg)
	if err != nil {
		t.Fatalf("marshal fcCfg: %v", err)
	}
	for _, oid := range []uuid.UUID{outletA.ID, outletB.ID} {
		if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
			OutletID: oid,
			Config:   fcRaw,
		}); err != nil {
			t.Fatalf("upsert settings: %v", err)
		}
		encKey, err := cryptoHelper.Encrypt("SIM-V12-Key-" + oid.String()[:6])
		if err != nil {
			t.Fatalf("encrypt key: %v", err)
		}
		if _, err := q.UpsertOutletPaymentConfig(ctx, db.UpsertOutletPaymentConfigParams{
			OutletID:           oid,
			Provider:           "MIDTRANS",
			IsProduction:       false,
			IsActive:           true,
			EncryptedServerKey: encKey,
			QrisAcquirer:       "gopay",
		}); err != nil {
			t.Fatalf("upsert payment config: %v", err)
		}
	}

	// Kitchen station, 2 Food Court vendors, category, & 2 products with HPP cost_idr.
	stA, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID:  outletA.ID,
		Name:      "Dapur Utama",
		Code:      "MAIN",
		SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create station: %v", err)
	}
	vendorA, err := q.CreateFoodcourtVendor(ctx, db.CreateFoodcourtVendorParams{
		OutletID:        outletA.ID,
		Name:            "Booth Bakmi A",
		Slug:            "booth-bakmi-a-" + suffix,
		CommissionBps:   1500,
		BankAccountInfo: []byte(`{}`),
		IsActive:        true,
	})
	if err != nil {
		t.Fatalf("create vendorA: %v", err)
	}
	vendorB, err := q.CreateFoodcourtVendor(ctx, db.CreateFoodcourtVendorParams{
		OutletID:        outletA.ID,
		Name:            "Booth Sate B",
		Slug:            "booth-sate-b-" + suffix,
		CommissionBps:   2000,
		BankAccountInfo: []byte(`{}`),
		IsActive:        true,
	})
	if err != nil {
		t.Fatalf("create vendorB: %v", err)
	}
	catA, err := q.CreateCategory(ctx, db.CreateCategoryParams{
		OutletID:  outletA.ID,
		Name:      "Menu Utama",
		SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create catA: %v", err)
	}
	prodA, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID:    outletA.ID,
		CategoryID:  catA.ID,
		StationID:   &stA.ID,
		VendorID:    &vendorA.ID,
		Sku:         "BKM-A1",
		Name:        "Bakmi Komplit Spesial",
		PriceIdr:    40000,
		CostIdr:     16000,
		TrackStock:  true,
		DailyStock:  50,
		IsAvailable: true,
		SortOrder:   1,
	})
	if err != nil {
		t.Fatalf("create prodA: %v", err)
	}
	prodB, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID:    outletA.ID,
		CategoryID:  catA.ID,
		StationID:   &stA.ID,
		VendorID:    &vendorB.ID,
		Sku:         "STE-B1",
		Name:        "Sate Ayam Madura",
		PriceIdr:    35000,
		CostIdr:     15000,
		TrackStock:  true,
		DailyStock:  50,
		IsAvailable: true,
		SortOrder:   2,
	})
	if err != nil {
		t.Fatalf("create prodB: %v", err)
	}

	// Users: Owner (with PIN 123456), Cashier, VendorA.
	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash pass: %v", err)
	}
	pinHash, err := bcrypt.GenerateFromPassword([]byte("123456"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash pin: %v", err)
	}
	ownerEmail := fmt.Sprintf("owner-v12-%s@test.id", suffix)
	if _, err := q.CreateUser(ctx, db.CreateUserParams{
		TenantID:       &tenantRow.ID,
		OutletID:       &outletA.ID,
		FullName:       "Owner V12",
		Email:          ownerEmail,
		PasswordHash:   string(passHash),
		Role:           "owner",
		ManagerPinHash: pgtype.Text{String: string(pinHash), Valid: true},
	}); err != nil {
		t.Fatalf("create owner: %v", err)
	}
	cashierEmail := fmt.Sprintf("kasir-v12-%s@test.id", suffix)
	if _, err := q.CreateUser(ctx, db.CreateUserParams{
		TenantID:     &tenantRow.ID,
		OutletID:     &outletA.ID,
		FullName:     "Kasir V12",
		Email:        cashierEmail,
		PasswordHash: string(passHash),
		Role:         "cashier",
	}); err != nil {
		t.Fatalf("create cashier: %v", err)
	}
	vendorAEmail := fmt.Sprintf("vendor-a-%s@test.id", suffix)
	if _, err := q.CreateUser(ctx, db.CreateUserParams{
		TenantID:     &tenantRow.ID,
		OutletID:     &outletA.ID,
		VendorID:     &vendorA.ID,
		FullName:     "Pengelola Booth Bakmi A",
		Email:        vendorAEmail,
		PasswordHash: string(passHash),
		Role:         "vendor",
	}); err != nil {
		t.Fatalf("create vendorA user: %v", err)
	}

	loginAs := func(email string) string {
		rec := doJSON(http.MethodPost, "/api/v1/auth/login", "", "", map[string]string{
			"email":    email,
			"password": "password123",
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("login %s failed (%d): %s", email, rec.Code, rec.Body.String())
		}
		var env struct {
			Data struct {
				AccessToken string `json:"access_token"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatalf("decode login: %v", err)
		}
		return env.Data.AccessToken
	}

	ownerToken := loginAs(ownerEmail)
	cashierToken := loginAs(cashierEmail)
	vendorAToken := loginAs(vendorAEmail)

	// 1) Promo/Voucher CRUD + Public Validation + Atomic Quota (usage_limit = 1)
	rec := doJSON(http.MethodPost, fmt.Sprintf("/api/v1/outlets/%s/admin/vouchers", outletA.ID), ownerToken, "", map[string]any{
		"code":             "PROMO10",
		"name":             "Diskon 10% Limit 1",
		"discount_type":    "PERCENT",
		"discount_value":   1000, // 10% in BPS
		"max_discount_idr": 15000,
		"min_order_idr":    20000,
		"usage_limit":      1,
		"is_active":        true,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create voucher expected 201, got %d: %s", rec.Code, rec.Body.String())
	}

	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/vouchers/validate", outletA.Slug), "", "", map[string]any{
		"code":         "PROMO10",
		"subtotal_idr": 40000,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("validate voucher expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var valEnv struct {
		Data struct {
			Valid       bool  `json:"valid"`
			DiscountIDR int64 `json:"discount_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &valEnv); err != nil {
		t.Fatalf("decode validate voucher: %v", err)
	}
	if !valEnv.Data.Valid || valEnv.Data.DiscountIDR != 4000 {
		t.Fatalf("expected valid=true discount=4000, got %+v", valEnv.Data)
	}

	// Checkout #1 with PROMO10 + WA phone -> earns loyalty points upon dev-simulate-pay
	guestPhone := "081299998888"
	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletA.Slug), "", "v12-ord-1-"+suffix, map[string]any{
		"order_channel":  "QR_PICKUP",
		"customer_name":  "Rina",
		"customer_phone": guestPhone,
		"voucher_code":   "PROMO10",
		"items": []map[string]any{
			{"product_id": prodA.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
		},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("order #1 with voucher expected 201, got %d: %s", rec.Code, rec.Body.String())
	}
	var ord1Env struct {
		Data struct {
			OrderNumber string `json:"order_number"`
			SubtotalIDR int64  `json:"subtotal_idr"`
			DiscountIDR int64  `json:"discount_idr"`
			GrandTotal  int64  `json:"grand_total_idr"`
			VoucherCode string `json:"voucher_code"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &ord1Env); err != nil {
		t.Fatalf("decode order #1: %v", err)
	}
	if ord1Env.Data.DiscountIDR != 4000 || ord1Env.Data.GrandTotal != 36000 || ord1Env.Data.VoucherCode != "PROMO10" {
		t.Fatalf("unexpected order #1 promo math: %+v", ord1Env.Data)
	}

	// Second checkout with exhausted voucher (usage_limit=1) MUST be rejected.
	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletA.Slug), "", "v12-ord-exhausted-"+suffix, map[string]any{
		"order_channel": "QR_PICKUP",
		"voucher_code":  "PROMO10",
		"items": []map[string]any{
			{"product_id": prodA.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
		},
	})
	if rec.Code != http.StatusUnprocessableEntity && rec.Code != http.StatusConflict {
		t.Fatalf("exhausted voucher expected 422/409, got %d: %s", rec.Code, rec.Body.String())
	}

	// Simulate payment for order #1 -> credits 36 WA loyalty points (36000 / 1000) & vendor ledger!
	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders/%s/dev-simulate-pay", outletA.Slug, ord1Env.Data.OrderNumber), "", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("dev-simulate-pay expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	// 2) WA Loyalty Redeem: check balance (36 pts), redeem 10 pts (= Rp1.000), then over-redeem fails 422.
	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletA.Slug), "", "v12-ord-redeem-"+suffix, map[string]any{
		"order_channel":  "QR_PICKUP",
		"customer_name":  "Rina",
		"customer_phone": guestPhone,
		"redeem_points":  10,
		"items": []map[string]any{
			{"product_id": prodA.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
		},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("order #2 loyalty redeem expected 201, got %d: %s", rec.Code, rec.Body.String())
	}
	var ord2Env struct {
		Data struct {
			DiscountIDR           int64 `json:"discount_idr"`
			LoyaltyPointsRedeemed int32 `json:"loyalty_points_redeemed"`
			LoyaltyDiscountIDR    int64 `json:"loyalty_discount_idr"`
			GrandTotal            int64 `json:"grand_total_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &ord2Env); err != nil {
		t.Fatalf("decode order #2: %v", err)
	}
	if ord2Env.Data.LoyaltyPointsRedeemed != 10 || ord2Env.Data.LoyaltyDiscountIDR != 1000 || ord2Env.Data.GrandTotal != 39000 {
		t.Fatalf("unexpected loyalty redeem math: %+v", ord2Env.Data)
	}

	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletA.Slug), "", "v12-ord-overredeem-"+suffix, map[string]any{
		"order_channel":  "QR_PICKUP",
		"customer_phone": guestPhone,
		"redeem_points":  9999,
		"items": []map[string]any{
			{"product_id": prodA.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
		},
	})
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("over-redeem expected 422, got %d: %s", rec.Code, rec.Body.String())
	}

	// 3) Store Pause Order QR (PATCH /pos/order-intake) & Enforcement
	rec = doJSON(http.MethodPatch, fmt.Sprintf("/api/v1/outlets/%s/pos/order-intake", outletA.ID), cashierToken, "", map[string]any{
		"accepting_qr_orders": false,
		"pause_reason":        "Dapur sedang penuh 15 menit",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("pause QR intake expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletA.Slug), "", "v12-ord-paused-"+suffix, map[string]any{
		"order_channel": "QR_PICKUP",
		"items": []map[string]any{
			{"product_id": prodA.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
		},
	})
	if rec.Code != http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), "STORE_PAUSED_OR_CLOSED") {
		t.Fatalf("paused store checkout expected 422 STORE_PAUSED_OR_CLOSED, got %d: %s", rec.Code, rec.Body.String())
	}

	// Resume QR intake
	rec = doJSON(http.MethodPatch, fmt.Sprintf("/api/v1/outlets/%s/pos/order-intake", outletA.ID), cashierToken, "", map[string]any{
		"accepting_qr_orders": true,
		"pause_reason":        "",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("resume QR intake expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	// 4) POS Manual Discount >20% Manager PIN Guard
	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/outlets/%s/pos/orders", outletA.ID), cashierToken, "v12-pos-nopin-"+suffix, map[string]any{
		"order_channel":     "POS_TAKEAWAY",
		"action":            "PAY_NOW",
		"payment_method":    "CASH",
		"cash_received_idr": 30000,
		"discount_idr":      12000, // 30% of 40000 -> requires Manager PIN!
		"items": []map[string]any{
			{"product_id": prodA.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
		},
	})
	if rec.Code != http.StatusForbidden && rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("POS >20%% discount without PIN expected 403/422, got %d: %s", rec.Code, rec.Body.String())
	}

	rec = doJSON(http.MethodPost, fmt.Sprintf("/api/v1/outlets/%s/pos/orders", outletA.ID), cashierToken, "v12-pos-withpin-"+suffix, map[string]any{
		"order_channel":     "POS_TAKEAWAY",
		"action":            "PAY_NOW",
		"payment_method":    "CASH",
		"cash_received_idr": 30000,
		"discount_idr":      12000,
		"manager_pin":       "123456",
		"items": []map[string]any{
			{"product_id": prodA.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
		},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("POS >20%% discount WITH valid PIN expected 201, got %d: %s", rec.Code, rec.Body.String())
	}

	// 5) COGS (HPP) & Gross Profit / Margin Analytics
	rec = doJSON(http.MethodGet, fmt.Sprintf("/api/v1/outlets/%s/admin/reports/sales", outletA.ID), ownerToken, "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("sales report expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var salesEnv struct {
		Data struct {
			GrossSalesIDR  int64 `json:"gross_sales_idr"`
			TotalCOGSIDR   int64 `json:"total_cogs_idr"`
			GrossProfitIDR int64 `json:"gross_profit_idr"`
			GrossMarginBPS int64 `json:"gross_margin_bps"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &salesEnv); err != nil {
		t.Fatalf("decode sales report: %v", err)
	}
	// 2 paid orders: Order #1 (36000) + POS order (28000) = 64000; COGS = 2 * 16000 = 32000; GrossProfit = 32000; Margin = 5000 bps (50%).
	if salesEnv.Data.GrossSalesIDR != 64000 || salesEnv.Data.TotalCOGSIDR != 32000 || salesEnv.Data.GrossProfitIDR != 32000 || salesEnv.Data.GrossMarginBPS != 5000 {
		t.Fatalf("unexpected COGS/Profit analytics: %+v", salesEnv.Data)
	}

	// 6) Automatic Image Resize (<=640px) & JPEG Compression on Upload
	largeImg := image.NewRGBA(image.Rect(0, 0, 1200, 900))
	for y := 0; y < 900; y += 10 {
		for x := 0; x < 1200; x += 10 {
			largeImg.Set(x, y, color.RGBA{R: 220, G: 110, B: 40, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, largeImg); err != nil {
		t.Fatalf("encode synthetic PNG: %v", err)
	}
	var mpBody bytes.Buffer
	mpWriter := multipart.NewWriter(&mpBody)
	fw, err := mpWriter.CreateFormFile("file", "oversized-dish.png")
	if err != nil {
		t.Fatalf("create form file: %v", err)
	}
	if _, err := fw.Write(pngBuf.Bytes()); err != nil {
		t.Fatalf("write png bytes: %v", err)
	}
	if err := mpWriter.Close(); err != nil {
		t.Fatalf("close multipart: %v", err)
	}
	upReq := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/outlets/%s/admin/uploads/product-image", outletA.ID), &mpBody)
	upReq.Header.Set("Content-Type", mpWriter.FormDataContentType())
	upReq.Header.Set("Authorization", "Bearer "+ownerToken)
	upRec := httptest.NewRecorder()
	apiRouter.ServeHTTP(upRec, upReq)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("upload oversized PNG expected 201, got %d: %s", upRec.Code, upRec.Body.String())
	}
	var upEnv struct {
		Data struct {
			URL      string `json:"url"`
			MimeType string `json:"mime_type"`
		} `json:"data"`
	}
	if err := json.Unmarshal(upRec.Body.Bytes(), &upEnv); err != nil {
		t.Fatalf("decode upload response: %v", err)
	}
	if !strings.HasSuffix(upEnv.Data.URL, ".jpg") {
		t.Fatalf("expected compressed .jpg output, got %s", upEnv.Data.URL)
	}
	savedPath := filepath.Join(tmpUploadDir, strings.TrimPrefix(upEnv.Data.URL, "/uploads/"))
	f, err := os.Open(savedPath)
	if err != nil {
		t.Fatalf("open saved compressed image: %v", err)
	}
	imgCfg, _, err := image.DecodeConfig(f)
	if closeErr := f.Close(); closeErr != nil {
		t.Fatalf("close compressed image: %v", closeErr)
	}
	if err != nil {
		t.Fatalf("decode compressed image config: %v", err)
	}
	if imgCfg.Width > 640 || imgCfg.Height > 640 {
		t.Fatalf("expected downscaled image <=640x640, got %dx%d", imgCfg.Width, imgCfg.Height)
	}

	// 7) Multi-Outlet Owner Combined Summary (GET /api/v1/owner/outlets)
	rec = doJSON(http.MethodGet, "/api/v1/owner/outlets", ownerToken, "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("owner multi-outlet summary expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var ownerEnv struct {
		Data struct {
			TotalOutlets          int   `json:"total_outlets"`
			CombinedPaidOrders    int64 `json:"combined_paid_orders"`
			CombinedGrossSalesIDR int64 `json:"combined_gross_sales_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &ownerEnv); err != nil {
		t.Fatalf("decode owner outlets: %v", err)
	}
	if ownerEnv.Data.TotalOutlets != 2 || ownerEnv.Data.CombinedPaidOrders != 2 || ownerEnv.Data.CombinedGrossSalesIDR != 64000 {
		t.Fatalf("unexpected multi-outlet summary: %+v", ownerEnv.Data)
	}

	// 8) Dedicated Food Court Vendor Portal Strict Isolation
	rec = doJSON(http.MethodGet, "/api/v1/vendor/dashboard", vendorAToken, "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("vendor dashboard expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var vendorDashEnv struct {
		Data struct {
			Vendor struct {
				ID uuid.UUID `json:"id"`
			} `json:"vendor"`
			Products []struct {
				ID uuid.UUID `json:"id"`
			} `json:"products"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &vendorDashEnv); err != nil {
		t.Fatalf("decode vendor dashboard: %v", err)
	}
	if vendorDashEnv.Data.Vendor.ID != vendorA.ID || len(vendorDashEnv.Data.Products) != 1 || vendorDashEnv.Data.Products[0].ID != prodA.ID {
		t.Fatalf("vendor A isolation failed: %+v", vendorDashEnv.Data)
	}

	// Vendor A CAN update Booth A's product stock
	rec = doJSON(http.MethodPatch, fmt.Sprintf("/api/v1/vendor/products/%s/stock", prodA.ID), vendorAToken, "", map[string]any{
		"track_stock":  true,
		"daily_stock":  12,
		"is_available": true,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("vendor A update own stock expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	// Vendor A MUST NOT update Booth B's product stock!
	rec = doJSON(http.MethodPatch, fmt.Sprintf("/api/v1/vendor/products/%s/stock", prodB.ID), vendorAToken, "", map[string]any{
		"track_stock":  true,
		"daily_stock":  0,
		"is_available": false,
	})
	if rec.Code != http.StatusNotFound && rec.Code != http.StatusForbidden {
		t.Fatalf("vendor A cross-booth stock update MUST be denied, got %d: %s", rec.Code, rec.Body.String())
	}

	// 9) Prometheus Metrics Endpoint (GET /metrics)
	rec = doJSON(http.MethodGet, "/metrics", "", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /metrics expected 200, got %d", rec.Code)
	}
	metricsText := rec.Body.String()
	for _, needle := range []string{"qsr_api_uptime_seconds", "qsr_http_requests_total", "qsr_go_goroutines"} {
		if !strings.Contains(metricsText, needle) {
			t.Fatalf("GET /metrics missing metric %q", needle)
		}
	}
}

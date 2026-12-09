package order_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/analytics"
	"qsr-o2o/api/internal/modules/auth"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/crm"
	"qsr-o2o/api/internal/modules/kitchen"
	"qsr-o2o/api/internal/modules/order"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/modules/printing"
	"qsr-o2o/api/internal/modules/promo"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/router"
	"qsr-o2o/api/internal/ws"
)

// TestV13_CommercialPro_EndToEnd validates all v1.3 Commercial Pro features end-to-end
// against PostgreSQL and the real Chi v5 router:
//  1. Strict DYNAMIC_SESSION_QR guard (rejects bare static table_token / wrong PIN with 422; accepts valid 4-digit PIN or session_token)
//  2. White-Label Branding PUT /admin/branding reflected in public bootstrap (theme, WiFi, IG, PBJT label, stamp card)
//  3. Auto-Apply Happy Hour preview (GET /vouchers/auto) & automatic checkout discount when voucher_code is empty
//  4. CUP_STICKER printer (50mm TSPL) creation & automatic CUP_STICKER print job enqueue on paid order
//  5. Visual Stamp Card progression (+1 stamp per paid order) in GET /public/outlets/{slug}/loyalty
//  6. UU PDP No. 27/2022 customer phone masking (GET /admin/customers) & 1-click anonymization preserving accounting totals
//  7. KDS Speed-of-Service (avg_prep_seconds) & Daily PBJT Tax Summary in GET /admin/reports/sales
func TestV13_CommercialPro_EndToEnd(t *testing.T) {
	pool := openV11TestPool(t)
	ctx := context.Background()
	q := db.New(pool)
	log := logger.New("test")

	masterKey := bytes.Repeat([]byte{0x5A}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("new crypto: %v", err)
	}

	cfg := &config.Config{
		AppEnv:              "development",
		JWTAccessSecret:     "v13_test_access_secret_minimum_32_characters_long",
		JWTRefreshSecret:    "v13_test_refresh_secret_minimum_32_characters_long",
		JWTAccessTTL:        15 * time.Minute,
		JWTRefreshTTL:       24 * time.Hour,
		EncryptionMasterKey: masterKey,
		CORSAllowedOrigins:  []string{"http://localhost:3000"},
		UploadDir:           t.TempDir(),
	}

	wsHub := ws.NewHub(log)
	authSvc := auth.NewService(q, cfg)
	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	printingSvc := printing.NewService(q, wsHub, log)
	crmSvc := crm.NewService(q, cryptoHelper, nil, log)
	promoSvc := promo.NewService(q, log)
	analyticsSvc := analytics.NewService(q, log)
	kitchenSvc := kitchen.NewService(pool, outletSvc, wsHub, log)

	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	paymentSvc.SetRealtime(wsHub, printingSvc)
	paymentSvc.SetCRM(crmSvc)

	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)
	orderSvc.SetRealtime(wsHub, printingSvc)
	orderSvc.SetCRM(crmSvc)
	orderSvc.SetPromo(promoSvc)

	apiRouter := router.New(router.Dependencies{
		Config:           cfg,
		Log:              log,
		DBPool:           pool,
		OutletFinder:     q,
		AuthHandler:      auth.NewHandler(authSvc, log),
		OutletHandler:    outlet.NewHandler(outletSvc, log),
		CatalogHandler:   catalog.NewHandler(catalogSvc, log),
		OrderHandler:     order.NewHandler(orderSvc, log),
		PaymentHandler:   payment.NewHandler(paymentSvc, log),
		KitchenHandler:   kitchen.NewHandler(kitchenSvc, log),
		PrintingHandler:  printing.NewHandler(printingSvc, log),
		PromoHandler:     promo.NewHandler(promoSvc, log),
		CRMHandler:       crm.NewHandler(crmSvc, log),
		AnalyticsHandler: analytics.NewHandler(analyticsSvc, log),
	})

	doJSON := func(method, path, token, idemKey string, body any) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		if body != nil {
			if err := json.NewEncoder(&buf).Encode(body); err != nil {
				t.Fatalf("encode %s %s: %v", method, path, err)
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
		Name:               "V13 Roastery Group " + suffix,
		Slug:               "v13-roastery-" + suffix,
		SubscriptionPlan:   "PRO",
		SubscriptionStatus: "ACTIVE",
		MaxOutlets:         5,
	})
	if err != nil {
		t.Fatalf("create tenant: %v", err)
	}
	t.Cleanup(func() {
		cleanCtx := context.Background()
		for _, stmt := range []string{
			"DELETE FROM print_jobs WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM printers WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM print_agents WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM point_ledgers WHERE customer_id IN (SELECT id FROM customers WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1))",
			"DELETE FROM customers WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM kitchen_tickets WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM orders WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM table_sessions WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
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

	outletRow, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantRow.ID,
		Name:            "Kafe Skena V13 " + suffix,
		Slug:            "kafe-skena-v13-" + suffix,
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Senopati No. 13",
		Phone:           "6281313131313",
		BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("create outlet: %v", err)
	}

	settingsCfg := outlet.DefaultQSRConfig()
	settingsCfg.OperationMode = "CAFE_ORDER_AHEAD"
	settingsCfg.BillingMode = "PAY_FIRST"
	settingsCfg.TableSessionMode = "DYNAMIC_SESSION_QR"
	settingsCfg.TaxPB1BPS = 1000
	settingsCfg.ServiceChargeBPS = 0
	settingsCfg.RoundingUnit = 0
	rawSettings, err := json.Marshal(settingsCfg)
	if err != nil {
		t.Fatalf("marshal settings: %v", err)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: outletRow.ID,
		Config:   rawSettings,
	}); err != nil {
		t.Fatalf("upsert settings: %v", err)
	}
	encKey, err := cryptoHelper.Encrypt("SIM-V13-Key-" + suffix)
	if err != nil {
		t.Fatalf("encrypt key: %v", err)
	}
	if _, err := q.UpsertOutletPaymentConfig(ctx, db.UpsertOutletPaymentConfigParams{
		OutletID:           outletRow.ID,
		Provider:           "MIDTRANS",
		IsProduction:       false,
		IsActive:           true,
		EncryptedServerKey: encKey,
		QrisAcquirer:       "gopay",
	}); err != nil {
		t.Fatalf("upsert payment config: %v", err)
	}

	barStation, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID:  outletRow.ID,
		Name:      "Barista Coffee Bar",
		Code:      "BAR",
		SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create station: %v", err)
	}
	tableRow, err := q.CreateDiningTable(ctx, db.CreateDiningTableParams{
		OutletID:      outletRow.ID,
		Code:          "T-01",
		Label:         "Meja T-01",
		Area:          "INDOOR",
		Capacity:      4,
		StaticQrToken: "qr-v13-t01-" + suffix,
	})
	if err != nil {
		t.Fatalf("create table: %v", err)
	}
	catRow, err := q.CreateCategory(ctx, db.CreateCategoryParams{
		OutletID:  outletRow.ID,
		Name:      "Signature Coffee",
		SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create category: %v", err)
	}
	coffeeProd, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID:    outletRow.ID,
		CategoryID:  catRow.ID,
		StationID:   &barStation.ID,
		Sku:         "V13-KOP-01",
		Name:        "Es Kopi Susu Gula Aren",
		PriceIdr:    25000,
		CostIdr:     9000,
		TrackStock:  true,
		DailyStock:  50,
		IsAvailable: true,
		SortOrder:   1,
	})
	if err != nil {
		t.Fatalf("create product: %v", err)
	}

	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash pass: %v", err)
	}
	ownerEmail := fmt.Sprintf("owner-v13-%s@test.local", suffix)
	if _, err := q.CreateUser(ctx, db.CreateUserParams{
		TenantID:     &tenantRow.ID,
		OutletID:     &outletRow.ID,
		FullName:     "Owner V13",
		Email:        ownerEmail,
		PasswordHash: string(passHash),
		Role:         "owner",
	}); err != nil {
		t.Fatalf("create owner: %v", err)
	}

	// Login Owner
	loginRec := doJSON(http.MethodPost, "/api/v1/auth/login", "", "", map[string]string{
		"email":    ownerEmail,
		"password": "password123",
	})
	if loginRec.Code != http.StatusOK {
		t.Fatalf("owner login status=%d body=%s", loginRec.Code, loginRec.Body.String())
	}
	var loginEnv struct {
		Data struct {
			AccessToken string `json:"access_token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginEnv); err != nil {
		t.Fatalf("decode login: %v", err)
	}
	ownerToken := loginEnv.Data.AccessToken

	// =========================================================================
	// 1. White-Label Branding + PBJT Tax Label + Stamp Card
	// =========================================================================
	brandRec := doJSON(
		http.MethodPut,
		fmt.Sprintf("/api/v1/outlets/%s/admin/branding", outletRow.ID),
		ownerToken,
		"",
		map[string]any{
			"brand_primary_hex": "#3B2417",
			"logo_url":          "/images/menu/kopi-gula-aren.webp",
			"cover_image_url":   "/images/menu/croissant-pastry.webp",
			"theme_preset":      "ESPRESSO",
			"instagram_handle":  "@v13.roastery",
			"wifi_ssid":         "V13_Guest",
			"wifi_password":     "ngopiv13",
			"tax_label":         "PBJT 10%",
			"stamp_card": map[string]any{
				"enabled":       true,
				"target_stamps": 5,
				"reward_text":   "Gratis 1 Espresso Tonic",
			},
		},
	)
	if brandRec.Code != http.StatusOK {
		t.Fatalf("PUT branding status=%d body=%s", brandRec.Code, brandRec.Body.String())
	}

	bootRec := doJSON(http.MethodGet, fmt.Sprintf("/api/v1/public/outlets/%s/bootstrap", outletRow.Slug), "", "", nil)
	if bootRec.Code != http.StatusOK {
		t.Fatalf("GET bootstrap status=%d body=%s", bootRec.Code, bootRec.Body.String())
	}
	var bootEnv struct {
		Data outlet.PublicBootstrapResponse `json:"data"`
	}
	if err := json.Unmarshal(bootRec.Body.Bytes(), &bootEnv); err != nil {
		t.Fatalf("decode bootstrap: %v", err)
	}
	if bootEnv.Data.Outlet.BrandPrimaryHex != "#3B2417" ||
		bootEnv.Data.Settings.ThemePreset != "ESPRESSO" ||
		bootEnv.Data.Settings.WifiSSID != "V13_Guest" ||
		bootEnv.Data.Settings.InstagramHandle != "@v13.roastery" ||
		bootEnv.Data.Settings.TaxLabel != "PBJT 10%" ||
		!bootEnv.Data.Settings.StampCard.Enabled ||
		bootEnv.Data.Settings.StampCard.TargetStamps != 5 {
		t.Fatalf("bootstrap branding mismatch: %+v", bootEnv.Data)
	}

	// =========================================================================
	// 2. Strict DYNAMIC_SESSION_QR Guard (P0.6)
	// =========================================================================
	// 2a. Bare static table_token with no open session -> 422 DYNAMIC_SESSION_REQUIRED
	rejectRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletRow.Slug),
		"",
		"v13-dyn-reject-"+suffix,
		map[string]any{
			"order_channel": "QR_DINE_IN",
			"table_token":   tableRow.StaticQrToken,
			"items": []map[string]any{
				{"product_id": coffeeProd.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
			},
		},
	)
	if rejectRec.Code != http.StatusUnprocessableEntity || !strings.Contains(rejectRec.Body.String(), "DYNAMIC_SESSION_REQUIRED") {
		t.Fatalf("expected 422 DYNAMIC_SESSION_REQUIRED without open session, got status=%d body=%s", rejectRec.Code, rejectRec.Body.String())
	}

	// 2b. Open table session on T-01
	sessRow, err := q.CreateTableSession(ctx, db.CreateTableSessionParams{
		OutletID:     outletRow.ID,
		TableID:      tableRow.ID,
		SessionToken: "sess-v13-" + suffix,
		PinCode:      "4821",
		GuestCount:   2,
	})
	if err != nil {
		t.Fatalf("create table session: %v", err)
	}

	// 2c. Wrong 4-digit PIN -> 422 DYNAMIC_SESSION_REQUIRED
	wrongPinRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletRow.Slug),
		"",
		"v13-dyn-wrongpin-"+suffix,
		map[string]any{
			"order_channel":     "QR_DINE_IN",
			"table_token":       tableRow.StaticQrToken,
			"table_session_pin": "9999",
			"items": []map[string]any{
				{"product_id": coffeeProd.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
			},
		},
	)
	if wrongPinRec.Code != http.StatusUnprocessableEntity || !strings.Contains(wrongPinRec.Body.String(), "DYNAMIC_SESSION_REQUIRED") {
		t.Fatalf("expected 422 DYNAMIC_SESSION_REQUIRED with wrong PIN, got status=%d body=%s", wrongPinRec.Code, wrongPinRec.Body.String())
	}

	// 2d. Valid 4-digit PIN -> 201 Created
	rightPinRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletRow.Slug),
		"",
		"v13-dyn-rightpin-"+suffix,
		map[string]any{
			"order_channel":     "QR_DINE_IN",
			"table_token":       tableRow.StaticQrToken,
			"table_session_pin": sessRow.PinCode,
			"customer_name":     "Tamu PIN Valid",
			"items": []map[string]any{
				{"product_id": coffeeProd.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
			},
		},
	)
	if rightPinRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 with valid 4-digit PIN, got status=%d body=%s", rightPinRec.Code, rightPinRec.Body.String())
	}

	// =========================================================================
	// 3. Auto-Apply Happy Hour Voucher & CUP_STICKER Printer (50mm TSPL)
	// =========================================================================
	voucherRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/admin/vouchers", outletRow.ID),
		ownerToken,
		"",
		map[string]any{
			"code":             "HAPPY20",
			"name":             "Happy Hour All-Day Test 20%",
			"discount_type":    "PERCENT",
			"discount_value":   2000,
			"max_discount_idr": 20000,
			"min_order_idr":    20000,
			"usage_limit":      0,
			"is_active":        true,
			"auto_apply":       true,
			"happy_hour_start": "",
			"happy_hour_end":   "",
		},
	)
	if voucherRec.Code != http.StatusCreated {
		t.Fatalf("create auto voucher status=%d body=%s", voucherRec.Code, voucherRec.Body.String())
	}

	autoRec := doJSON(
		http.MethodGet,
		fmt.Sprintf("/api/v1/public/outlets/%s/vouchers/auto?subtotal_idr=50000", outletRow.Slug),
		"",
		"",
		nil,
	)
	if autoRec.Code != http.StatusOK {
		t.Fatalf("GET auto promo status=%d body=%s", autoRec.Code, autoRec.Body.String())
	}
	var autoEnv struct {
		Data promo.ValidateVoucherResponse `json:"data"`
	}
	if err := json.Unmarshal(autoRec.Body.Bytes(), &autoEnv); err != nil {
		t.Fatalf("decode auto promo: %v", err)
	}
	if !autoEnv.Data.Valid || autoEnv.Data.DiscountIDR != 10000 || autoEnv.Data.Voucher.Code != "HAPPY20" {
		t.Fatalf("unexpected auto promo response: %+v", autoEnv.Data)
	}

	// Register Print Agent + 50mm CUP_STICKER printer
	agentRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/admin/print-agents", outletRow.ID),
		ownerToken,
		"",
		map[string]string{"name": "Barista Pi V13"},
	)
	if agentRec.Code != http.StatusCreated {
		t.Fatalf("create print agent status=%d body=%s", agentRec.Code, agentRec.Body.String())
	}
	var agentEnv struct {
		Data struct {
			Agent struct {
				ID uuid.UUID `json:"id"`
			} `json:"agent"`
		} `json:"data"`
	}
	if err := json.Unmarshal(agentRec.Body.Bytes(), &agentEnv); err != nil {
		t.Fatalf("decode print agent: %v", err)
	}

	cupPrinterRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/admin/printers", outletRow.ID),
		ownerToken,
		"",
		map[string]any{
			"print_agent_id":    agentEnv.Data.Agent.ID,
			"station_id":        barStation.ID,
			"name":              "TSPL Cup Sticker 50x30",
			"role":              "CUP_STICKER",
			"connection_type":   "TCP_LAN",
			"connection_target": "192.168.1.90:9100",
			"paper_width_mm":    50,
			"copies":            1,
		},
	)
	if cupPrinterRec.Code != http.StatusCreated {
		t.Fatalf("create CUP_STICKER printer status=%d body=%s", cupPrinterRec.Code, cupPrinterRec.Body.String())
	}

	// Checkout with empty voucher_code -> Happy Hour auto-applies (2 x 25.000 = 50.000, -20% = 10.000, +10% PBJT on 40.000 = 4.000 => 44.000)
	guestPhone := "081234567899"
	orderRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletRow.Slug),
		"",
		"v13-auto-order-"+suffix,
		map[string]any{
			"order_channel":  "QR_PICKUP",
			"customer_name":  "Nadia Skena",
			"customer_phone": guestPhone,
			"items": []map[string]any{
				{"product_id": coffeeProd.ID, "quantity": 2, "modifier_ids": []string{}, "notes": "Less ice"},
			},
		},
	)
	if orderRec.Code != http.StatusCreated {
		t.Fatalf("create pickup order status=%d body=%s", orderRec.Code, orderRec.Body.String())
	}
	var orderEnv struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(orderRec.Body.Bytes(), &orderEnv); err != nil {
		t.Fatalf("decode order: %v", err)
	}
	createdOrder := orderEnv.Data
	if createdOrder.DiscountIDR != 10000 || createdOrder.VoucherCode != "HAPPY20" || createdOrder.TaxPB1IDR != 4000 || createdOrder.GrandTotalIDR != 44000 {
		t.Fatalf("auto-apply Happy Hour math mismatch: subtotal=%d disc=%d code=%s tax=%d grand=%d",
			createdOrder.SubtotalIDR, createdOrder.DiscountIDR, createdOrder.VoucherCode, createdOrder.TaxPB1IDR, createdOrder.GrandTotalIDR)
	}

	// Pay order -> triggers CUP_STICKER job + KDS ticket + Loyalty Points + +1 Stamp
	payRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders/%s/dev-simulate-pay", outletRow.Slug, createdOrder.OrderNumber),
		"",
		"",
		nil,
	)
	if payRec.Code != http.StatusOK {
		t.Fatalf("dev-simulate-pay status=%d body=%s", payRec.Code, payRec.Body.String())
	}
	var paidEnv struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(payRec.Body.Bytes(), &paidEnv); err != nil {
		t.Fatalf("decode paid order: %v", err)
	}
	if paidEnv.Data.PaymentStatus != "PAID" || len(paidEnv.Data.KitchenTickets) == 0 {
		t.Fatalf("expected PAID order with kitchen ticket, got status=%s tickets=%d", paidEnv.Data.PaymentStatus, len(paidEnv.Data.KitchenTickets))
	}

	// Assert CUP_STICKER print job was enqueued automatically
	var cupJobCount int
	if err := pool.QueryRow(
		ctx,
		"SELECT COUNT(*) FROM print_jobs WHERE outlet_id = $1 AND order_id = $2 AND job_type = 'CUP_STICKER'",
		outletRow.ID,
		createdOrder.ID,
	).Scan(&cupJobCount); err != nil {
		t.Fatalf("query cup_sticker print_jobs: %v", err)
	}
	if cupJobCount != 1 {
		t.Fatalf("expected 1 CUP_STICKER print job, got %d", cupJobCount)
	}

	// =========================================================================
	// 4. Visual Stamp Card Progression (+1 stamp)
	// =========================================================================
	loyaltyRec := doJSON(
		http.MethodGet,
		fmt.Sprintf("/api/v1/public/outlets/%s/loyalty?phone=%s", outletRow.Slug, guestPhone),
		"",
		"",
		nil,
	)
	if loyaltyRec.Code != http.StatusOK {
		t.Fatalf("GET loyalty status=%d body=%s", loyaltyRec.Code, loyaltyRec.Body.String())
	}
	var loyaltyEnv struct {
		Data crm.PublicLoyaltyResponse `json:"data"`
	}
	if err := json.Unmarshal(loyaltyRec.Body.Bytes(), &loyaltyEnv); err != nil {
		t.Fatalf("decode loyalty: %v", err)
	}
	if !loyaltyEnv.Data.Found ||
		loyaltyEnv.Data.StampsCount != 1 ||
		!loyaltyEnv.Data.StampCardEnabled ||
		loyaltyEnv.Data.StampTarget != 5 ||
		loyaltyEnv.Data.PointsBalance != 44 {
		t.Fatalf("unexpected stamp card loyalty response: %+v", loyaltyEnv.Data)
	}

	// =========================================================================
	// 5. UU PDP No. 27/2022 Masked Customer Directory & Anonymization
	// =========================================================================
	custListRec := doJSON(
		http.MethodGet,
		fmt.Sprintf("/api/v1/outlets/%s/admin/customers", outletRow.ID),
		ownerToken,
		"",
		nil,
	)
	if custListRec.Code != http.StatusOK {
		t.Fatalf("GET admin customers status=%d body=%s", custListRec.Code, custListRec.Body.String())
	}
	var custListEnv struct {
		Data []crm.CustomerSummary `json:"data"`
	}
	if err := json.Unmarshal(custListRec.Body.Bytes(), &custListEnv); err != nil {
		t.Fatalf("decode customer list: %v", err)
	}
	if len(custListEnv.Data) != 1 {
		t.Fatalf("expected 1 customer, got %d", len(custListEnv.Data))
	}
	cust := custListEnv.Data[0]
	if cust.PhoneMasked != "62812****899" || cust.IsAnonymized {
		t.Fatalf("expected masked phone 62812****899 and not anonymized, got %+v", cust)
	}

	anonRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/admin/customers/%s/anonymize", outletRow.ID, cust.ID),
		ownerToken,
		"",
		nil,
	)
	if anonRec.Code != http.StatusOK {
		t.Fatalf("POST anonymize status=%d body=%s", anonRec.Code, anonRec.Body.String())
	}
	var anonEnv struct {
		Data crm.CustomerSummary `json:"data"`
	}
	if err := json.Unmarshal(anonRec.Body.Bytes(), &anonEnv); err != nil {
		t.Fatalf("decode anonymize: %v", err)
	}
	if !anonEnv.Data.IsAnonymized || anonEnv.Data.PhoneMasked != "TERANONIMISASI" {
		t.Fatalf("expected anonymized customer, got %+v", anonEnv.Data)
	}

	// Verify orders row scrubbed PII while keeping accounting grand_total_idr intact
	var orderCustName, orderCustPhone string
	var orderGrandTotal int64
	if err := pool.QueryRow(
		ctx,
		"SELECT customer_name, customer_phone, grand_total_idr FROM orders WHERE id = $1",
		createdOrder.ID,
	).Scan(&orderCustName, &orderCustPhone, &orderGrandTotal); err != nil {
		t.Fatalf("query scrubbed order: %v", err)
	}
	if orderCustName != "Pelanggan Teranonimisasi" || orderCustPhone != "" || orderGrandTotal != 44000 {
		t.Fatalf("order PII scrub mismatch: name=%q phone=%q grand=%d", orderCustName, orderCustPhone, orderGrandTotal)
	}

	// =========================================================================
	// 6. KDS Speed-of-Service Analytics & Daily PBJT Tax Summary
	// =========================================================================
	ticketID := paidEnv.Data.KitchenTickets[0].ID
	for _, nextStatus := range []string{"COOKING", "READY"} {
		stRec := doJSON(
			http.MethodPatch,
			fmt.Sprintf("/api/v1/outlets/%s/kds/tickets/%s/status", outletRow.ID, ticketID),
			ownerToken,
			"",
			map[string]string{"status": nextStatus},
		)
		if stRec.Code != http.StatusOK {
			t.Fatalf("KDS transition -> %s status=%d body=%s", nextStatus, stRec.Code, stRec.Body.String())
		}
	}

	salesRec := doJSON(
		http.MethodGet,
		fmt.Sprintf("/api/v1/outlets/%s/admin/reports/sales", outletRow.ID),
		ownerToken,
		"",
		nil,
	)
	if salesRec.Code != http.StatusOK {
		t.Fatalf("GET sales report status=%d body=%s", salesRec.Code, salesRec.Body.String())
	}
	var salesEnv struct {
		Data analytics.SalesReportResponse `json:"data"`
	}
	if err := json.Unmarshal(salesRec.Body.Bytes(), &salesEnv); err != nil {
		t.Fatalf("decode sales report: %v", err)
	}
	report := salesEnv.Data
	if report.TaxLabel != "PBJT 10%" {
		t.Fatalf("expected tax_label PBJT 10%%, got %q", report.TaxLabel)
	}
	if len(report.KDSMetrics) == 0 || report.KDSMetrics[0].CompletedTickets < 1 {
		t.Fatalf("expected >=1 completed KDS ticket in kds_metrics, got %+v", report.KDSMetrics)
	}
	if len(report.DailyTaxSummary) == 0 || report.DailyTaxSummary[0].TaxPB1IDR != 4000 || report.DailyTaxSummary[0].GrandTotalIDR != 44000 {
		t.Fatalf("unexpected daily_tax_summary: %+v", report.DailyTaxSummary)
	}
}

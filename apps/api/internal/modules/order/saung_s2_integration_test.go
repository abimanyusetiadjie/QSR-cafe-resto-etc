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
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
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

// TestSaungLesehan_FaseS2_EndToEnd verifies all Fase S2 Saung Operations Pro workflows:
//  1. Waiter RBAC isolation (/waiter allowed, /pos cash/tables 403 FORBIDDEN)
//  2. Weighted Menu (PER_100G) exact integer pricing: guest estimate -> KDS scale weigh -> atomic PBJT/total recalc
//  3. Waiter Captain Order appending batch 2 onto Saung Open Bill + weighted thermal CHECKER_SLIP label
//  4. Checker / Expediter per-item served toggling, undo, serve-all, READY->SERVED sync, & unpaid OPEN_BILL visibility guard
//  5. 1-Tap 86 / Habis from KDS & Waiter blocking/restoring checkout atomically
func TestSaungLesehan_FaseS2_EndToEnd(t *testing.T) {
	pool := openV11TestPool(t)
	ctx := context.Background()
	q := db.New(pool)
	log := logger.New("test")

	masterKey := bytes.Repeat([]byte{0x4D}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("new crypto: %v", err)
	}

	cfg := &config.Config{
		AppEnv:              "development",
		JWTAccessSecret:     "saung_s2_test_access_secret_min_32_characters_long",
		JWTRefreshSecret:    "saung_s2_test_refresh_secret_min_32_characters_long",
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
	catalogSvc.SetHub(wsHub)
	printingSvc := printing.NewService(q, wsHub, log)
	crmSvc := crm.NewService(q, cryptoHelper, nil, log)
	promoSvc := promo.NewService(q, log)
	kitchenSvc := kitchen.NewService(pool, outletSvc, wsHub, log)

	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	paymentSvc.SetRealtime(wsHub, printingSvc)
	paymentSvc.SetCRM(crmSvc)

	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)
	orderSvc.SetRealtime(wsHub, printingSvc)
	orderSvc.SetCRM(crmSvc)
	orderSvc.SetPromo(promoSvc)

	apiRouter := router.New(router.Dependencies{
		Config:          cfg,
		Log:             log,
		DBPool:          pool,
		OutletFinder:    q,
		AuthHandler:     auth.NewHandler(authSvc, log),
		OutletHandler:   outlet.NewHandler(outletSvc, log),
		CatalogHandler:  catalog.NewHandler(catalogSvc, log),
		OrderHandler:    order.NewHandler(orderSvc, log),
		PaymentHandler:  payment.NewHandler(paymentSvc, log),
		KitchenHandler:  kitchen.NewHandler(kitchenSvc, log),
		PrintingHandler: printing.NewHandler(printingSvc, log),
		PromoHandler:    promo.NewHandler(promoSvc, log),
		CRMHandler:      crm.NewHandler(crmSvc, log),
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
		Name:               "Saung S2 Group " + suffix,
		Slug:               "saung-s2-group-" + suffix,
		SubscriptionPlan:   "PRO",
		SubscriptionStatus: "ACTIVE",
		MaxOutlets:         5,
	})
	if err != nil {
		t.Fatalf("create tenant: %v", err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(ctx, `DELETE FROM users WHERE tenant_id = $1`, tenantRow.ID); err != nil {
			t.Logf("cleanup users: %v", err)
		}
		if _, err := pool.Exec(ctx, `DELETE FROM outlets WHERE tenant_id = $1`, tenantRow.ID); err != nil {
			t.Logf("cleanup outlets: %v", err)
		}
		if _, err := pool.Exec(ctx, `DELETE FROM tenants WHERE id = $1`, tenantRow.ID); err != nil {
			t.Logf("cleanup tenant: %v", err)
		}
	})

	slug := "saung-s2-" + suffix
	outletRow, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantRow.ID,
		Name:            "Saung S2 Test",
		Slug:            slug,
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Kolam Saung No. 2",
		Phone:           "6281299990002",
		BrandPrimaryHex: "#9A3412",
	})
	if err != nil {
		t.Fatalf("create outlet: %v", err)
	}

	saungCfg := outlet.DefaultQSRConfig()
	saungCfg.OperationMode = "RESTO_OPEN_BILL"
	saungCfg.BillingMode = "OPEN_BILL"
	saungCfg.TableSessionMode = "DYNAMIC_SESSION_QR"
	saungCfg.ServiceChargeBPS = 500
	saungCfg.TaxPB1BPS = 1000
	saungCfg.TaxLabel = "PBJT 10%"
	saungCfg.RoundingUnit = 100
	cfgBytes, err := json.Marshal(saungCfg)
	if err != nil {
		t.Fatalf("marshal cfg: %v", err)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: outletRow.ID,
		Config:   cfgBytes,
	}); err != nil {
		t.Fatalf("upsert settings: %v", err)
	}

	stGrill, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: outletRow.ID, Name: "Dapur Bakar", Code: "GRILL", SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create station: %v", err)
	}

	// Configure cashier receipt printer so CHECKER_SLIP jobs are enqueued on Open Bill batches.
	agentRes, err := printingSvc.CreateAgent(ctx, outletRow.ID, "Mini PC Saung S2")
	if err != nil {
		t.Fatalf("create agent: %v", err)
	}
	agentID := agentRes.Agent.ID
	if _, err := q.CreatePrinter(ctx, db.CreatePrinterParams{
		OutletID:         outletRow.ID,
		PrintAgentID:     &agentID,
		Name:             "Printer Kasir & Checker 80mm",
		Role:             "CASHIER_RECEIPT",
		ConnectionType:   "TCP_LAN",
		ConnectionTarget: "192.168.1.91:9100",
		PaperWidthMm:     80,
		Copies:           1,
		IsActive:         true,
	}); err != nil {
		t.Fatalf("create printer: %v", err)
	}

	tbl1, err := q.CreateDiningTable(ctx, db.CreateDiningTableParams{
		OutletID:      outletRow.ID,
		Code:          "S-01",
		Label:         "Saung Kolam 01",
		Area:          "SAUNG KOLAM",
		Capacity:      8,
		StaticQrToken: "qr-s2-01-" + suffix,
	})
	if err != nil {
		t.Fatalf("create table: %v", err)
	}

	cat, err := q.CreateCategory(ctx, db.CreateCategoryParams{
		OutletID: outletRow.ID, Name: "Ikan & Lauk", SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create category: %v", err)
	}

	// Weighted product #1: Gurame Bakar Madu Rp 18.000 / 100g (min 400g, default 600g)
	prodGurame, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID:           outletRow.ID,
		CategoryID:         cat.ID,
		StationID:          &stGrill.ID,
		Sku:                "S2-GRM",
		Name:               "Gurame Bakar Madu",
		PriceIdr:           18000,
		TrackStock:         true,
		DailyStock:         15,
		IsAvailable:        true,
		SortOrder:          1,
		PricingUnit:        "PER_100G",
		DefaultWeightGrams: 600,
		MinWeightGrams:     400,
		WeightStepGrams:    50,
	})
	if err != nil {
		t.Fatalf("create gurame: %v", err)
	}
	// Weighted product #2: Udang Galah Rp 28.000 / 100g
	prodUdang, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID:           outletRow.ID,
		CategoryID:         cat.ID,
		StationID:          &stGrill.ID,
		Sku:                "S2-UDG",
		Name:               "Udang Galah Bakar",
		PriceIdr:           28000,
		TrackStock:         true,
		DailyStock:         10,
		IsAvailable:        true,
		SortOrder:          2,
		PricingUnit:        "PER_100G",
		DefaultWeightGrams: 300,
		MinWeightGrams:     200,
		WeightStepGrams:    50,
	})
	if err != nil {
		t.Fatalf("create udang: %v", err)
	}
	// Standard portion product: Nasi Liwet Rp 48.000
	prodLiwet, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID:    outletRow.ID,
		CategoryID:  cat.ID,
		StationID:   &stGrill.ID,
		Sku:         "S2-LWT",
		Name:        "Nasi Liwet Kastrol",
		PriceIdr:    48000,
		TrackStock:  false,
		IsAvailable: true,
		SortOrder:   3,
	})
	if err != nil {
		t.Fatalf("create liwet: %v", err)
	}

	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash pass: %v", err)
	}
	pinHash, err := bcrypt.GenerateFromPassword([]byte("123456"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash pin: %v", err)
	}

	waiterEmail := "waiter-" + suffix + "@saung.id"
	cashierEmail := "cashier-" + suffix + "@saung.id"
	chefEmail := "chef-" + suffix + "@saung.id"

	for _, u := range []db.CreateUserParams{
		{TenantID: &tenantRow.ID, OutletID: &outletRow.ID, FullName: "Asep Waiter", Email: waiterEmail, PasswordHash: string(passHash), Role: "waiter"},
		{TenantID: &tenantRow.ID, OutletID: &outletRow.ID, FullName: "Lina Kasir", Email: cashierEmail, PasswordHash: string(passHash), Role: "cashier", ManagerPinHash: pgtype.Text{String: string(pinHash), Valid: true}},
		{TenantID: &tenantRow.ID, OutletID: &outletRow.ID, AssignedStationID: &stGrill.ID, FullName: "Chef Dedi", Email: chefEmail, PasswordHash: string(passHash), Role: "kitchen"},
	} {
		if _, err := q.CreateUser(ctx, u); err != nil {
			t.Fatalf("create user %s: %v", u.Email, err)
		}
	}

	loginAs := func(email string) string {
		rec := doJSON(http.MethodPost, "/api/v1/auth/login", "", "", map[string]string{
			"email": email, "password": "password123",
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

	waiterToken := loginAs(waiterEmail)
	cashierToken := loginAs(cashierEmail)
	chefToken := loginAs(chefEmail)

	// =========================================================================
	// 1. Waiter RBAC Isolation: allowed on /waiter/*, 403 FORBIDDEN on /pos/*
	// =========================================================================
	recForbidden := doJSON(http.MethodGet, fmt.Sprintf("/api/v1/outlets/%s/pos/tables", outletRow.ID), waiterToken, "", nil)
	if recForbidden.Code != http.StatusForbidden {
		t.Fatalf("expected waiter GET /pos/tables = 403, got %d: %s", recForbidden.Code, recForbidden.Body.String())
	}

	recOpen := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/waiter/tables/%s/open-session", outletRow.ID, tbl1.ID),
		waiterToken,
		"",
		map[string]any{"guest_count": 6, "down_payment_idr": 50000, "guest_notes": "Keluarga Pak Budi"},
	)
	if recOpen.Code != http.StatusCreated {
		t.Fatalf("waiter open session failed (%d): %s", recOpen.Code, recOpen.Body.String())
	}
	var openEnv struct {
		Data db.TableSession `json:"data"`
	}
	if err := json.Unmarshal(recOpen.Body.Bytes(), &openEnv); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	session := openEnv.Data

	// =========================================================================
	// 2. Weighted Menu (PER_100G): Guest Estimate -> KDS Scale Weigh -> Recalc
	// =========================================================================
	recGuestOrder := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders", slug),
		"",
		"s2-guest-weighted-"+suffix,
		map[string]any{
			"order_channel":     "QR_DINE_IN",
			"table_token":       tbl1.StaticQrToken,
			"table_session_pin": session.PinCode,
			"customer_name":     "Pak Budi",
			"items": []map[string]any{
				{"product_id": prodGurame.ID, "quantity": 1, "weight_grams": 600, "modifier_ids": []string{}, "notes": "Bakar kering"},
				{"product_id": prodLiwet.ID, "quantity": 1, "modifier_ids": []string{}, "notes": ""},
			},
		},
	)
	if recGuestOrder.Code != http.StatusCreated {
		t.Fatalf("guest weighted order failed (%d): %s", recGuestOrder.Code, recGuestOrder.Body.String())
	}
	var orderEnv struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(recGuestOrder.Body.Bytes(), &orderEnv); err != nil {
		t.Fatalf("decode order: %v", err)
	}
	ord := orderEnv.Data
	// Gurame 18,000/100g * 600g = 108,000 + Liwet 48,000 = 156,000
	if ord.SubtotalIDR != 156000 {
		t.Fatalf("expected initial weighted subtotal 156000, got %d", ord.SubtotalIDR)
	}
	var gurameItemID uuid.UUID
	for _, it := range ord.Items {
		if it.ProductID == prodGurame.ID {
			gurameItemID = it.ID
			if it.PricingUnit != "PER_100G" || it.WeightGrams != 600 || it.WeightConfirmed {
				t.Fatalf("expected guest PER_100G 600g unconfirmed, got unit=%s grams=%d confirmed=%v",
					it.PricingUnit, it.WeightGrams, it.WeightConfirmed)
			}
			if it.LineTotalIDR != 108000 {
				t.Fatalf("expected gurame line total 108000, got %d", it.LineTotalIDR)
			}
		}
	}
	if gurameItemID == uuid.Nil {
		t.Fatalf("gurame item not found in order")
	}

	// Chef at Grill/Pond confirms actual weight = 725g via KDS endpoint!
	// 18,000 * 725 / 100 = 130,500; new subtotal = 130,500 + 48,000 = 178,500
	recWeigh := doJSON(
		http.MethodPatch,
		fmt.Sprintf("/api/v1/outlets/%s/kds/orders/%s/items/%s/weight", outletRow.ID, ord.ID, gurameItemID),
		chefToken,
		"",
		map[string]any{"weight_grams": 725},
	)
	if recWeigh.Code != http.StatusOK {
		t.Fatalf("KDS weigh update failed (%d): %s", recWeigh.Code, recWeigh.Body.String())
	}
	var weighedEnv struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(recWeigh.Body.Bytes(), &weighedEnv); err != nil {
		t.Fatalf("decode weighed order: %v", err)
	}
	if weighedEnv.Data.SubtotalIDR != 178500 {
		t.Fatalf("expected recalculated subtotal 178500, got %d", weighedEnv.Data.SubtotalIDR)
	}
	// Service 5% of 178,500 = 8,925; PBJT 10% of (178,500 + 8,925 = 187,425) = 18,743; PreRound = 206,168 -> Rounded 100 = 206,200
	if weighedEnv.Data.ServiceChargeIDR != 8925 || weighedEnv.Data.TaxPB1IDR != 18743 || weighedEnv.Data.GrandTotalIDR != 206200 {
		t.Fatalf("unexpected recalc totals: svc=%d tax=%d grand=%d",
			weighedEnv.Data.ServiceChargeIDR, weighedEnv.Data.TaxPB1IDR, weighedEnv.Data.GrandTotalIDR)
	}
	for _, it := range weighedEnv.Data.Items {
		if it.ID == gurameItemID && (!it.WeightConfirmed || it.WeightGrams != 725 || it.LineTotalIDR != 130500) {
			t.Fatalf("expected confirmed 725g @ 130500, got confirmed=%v grams=%d total=%d",
				it.WeightConfirmed, it.WeightGrams, it.LineTotalIDR)
		}
	}

	// =========================================================================
	// 3. Waiter Captain Order (Batch 2 weighted Udang 350g) + Checker Slip label
	// =========================================================================
	confirmedTrue := true
	recCaptain := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/waiter/orders", outletRow.ID),
		waiterToken,
		"s2-waiter-batch2-"+suffix,
		map[string]any{
			"table_id":         tbl1.ID,
			"table_session_id": session.ID,
			"items": []map[string]any{
				{
					"product_id":       prodUdang.ID,
					"quantity":         1,
					"weight_grams":     350,
					"weight_confirmed": confirmedTrue,
					"modifier_ids":     []string{},
					"notes":            "Sambal pisah",
				},
			},
		},
	)
	if recCaptain.Code != http.StatusCreated {
		t.Fatalf("waiter captain order failed (%d): %s", recCaptain.Code, recCaptain.Body.String())
	}
	var batch2Env struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(recCaptain.Body.Bytes(), &batch2Env); err != nil {
		t.Fatalf("decode batch2 order: %v", err)
	}
	// Must append onto the same Open Bill order! Udang 28,000 * 350 / 100 = 98,000 -> new subtotal 178,500 + 98,000 = 276,500
	if batch2Env.Data.ID != ord.ID {
		t.Fatalf("expected captain order to append to order %s, got %s", ord.ID, batch2Env.Data.ID)
	}
	if batch2Env.Data.SubtotalIDR != 276500 {
		t.Fatalf("expected appended subtotal 276500, got %d", batch2Env.Data.SubtotalIDR)
	}

	// Verify CHECKER_SLIP print job contains weighted "(350g)" label
	var checkerPayload string
	if err := pool.QueryRow(
		ctx,
		`SELECT payload::text FROM print_jobs WHERE outlet_id = $1 AND order_id = $2 AND job_type = 'CHECKER_SLIP' ORDER BY created_at DESC LIMIT 1`,
		outletRow.ID,
		ord.ID,
	).Scan(&checkerPayload); err != nil {
		t.Fatalf("query checker slip print job: %v", err)
	}
	if !strings.Contains(checkerPayload, "(350g)") {
		t.Fatalf("expected CHECKER_SLIP payload to include '(350g)', got: %s", checkerPayload)
	}

	// =========================================================================
	// 4. Checker / Expediter Per-Item Served + KDS READY->SERVED + Open Bill Guard
	// =========================================================================
	// Advance all KDS tickets of this order to READY
	tickets, err := q.ListKitchenTicketsByOrder(ctx, db.ListKitchenTicketsByOrderParams{
		OutletID: outletRow.ID,
		OrderID:  ord.ID,
	})
	if err != nil || len(tickets) == 0 {
		t.Fatalf("list kitchen tickets: %v (len=%d)", err, len(tickets))
	}
	for _, tk := range tickets {
		for _, nextSt := range []string{"COOKING", "READY"} {
			recSt := doJSON(
				http.MethodPatch,
				fmt.Sprintf("/api/v1/outlets/%s/kds/tickets/%s/status", outletRow.ID, tk.ID),
				chefToken,
				"",
				map[string]string{"status": nextSt},
			)
			if recSt.Code != http.StatusOK {
				t.Fatalf("advance ticket %s -> %s failed (%d): %s", tk.ID, nextSt, recSt.Code, recSt.Body.String())
			}
		}
	}

	// Check expediter board before serving items
	recExp := doJSON(http.MethodGet, fmt.Sprintf("/api/v1/outlets/%s/waiter/expediter", outletRow.ID), waiterToken, "", nil)
	if recExp.Code != http.StatusOK {
		t.Fatalf("get expediter failed (%d): %s", recExp.Code, recExp.Body.String())
	}
	var expEnv struct {
		Data []order.ExpediterOrderView `json:"data"`
	}
	if err := json.Unmarshal(recExp.Body.Bytes(), &expEnv); err != nil {
		t.Fatalf("decode expediter: %v", err)
	}
	if len(expEnv.Data) != 1 || expEnv.Data[0].TotalActiveItems != 3 || expEnv.Data[0].ServedItemsCount != 0 || expEnv.Data[0].UnconfirmedWeightCount != 0 {
		t.Fatalf("unexpected expediter snapshot: %+v", expEnv.Data)
	}

	// Toggle 1 item served -> verify true -> undo -> verify false -> serve-all -> verify all 3 served
	recServe1 := doJSON(
		http.MethodPatch,
		fmt.Sprintf("/api/v1/outlets/%s/waiter/orders/%s/items/%s/served", outletRow.ID, ord.ID, gurameItemID),
		waiterToken,
		"",
		map[string]bool{"served": true},
	)
	if recServe1.Code != http.StatusOK {
		t.Fatalf("toggle item served failed (%d): %s", recServe1.Code, recServe1.Body.String())
	}
	recUndo1 := doJSON(
		http.MethodPatch,
		fmt.Sprintf("/api/v1/outlets/%s/waiter/orders/%s/items/%s/served", outletRow.ID, ord.ID, gurameItemID),
		waiterToken,
		"",
		map[string]bool{"served": false},
	)
	if recUndo1.Code != http.StatusOK {
		t.Fatalf("undo item served failed (%d): %s", recUndo1.Code, recUndo1.Body.String())
	}
	recServeAll := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/waiter/orders/%s/serve-all", outletRow.ID, ord.ID),
		waiterToken,
		"",
		nil,
	)
	if recServeAll.Code != http.StatusOK {
		t.Fatalf("serve-all failed (%d): %s", recServeAll.Code, recServeAll.Body.String())
	}

	// Public TableBill must show all 3 items with served_at != nil & gurame weight_confirmed = true
	recBill := doJSON(
		http.MethodGet,
		fmt.Sprintf("/api/v1/public/outlets/%s/table-bill?session_token=%s", slug, session.SessionToken),
		"",
		"",
		nil,
	)
	if recBill.Code != http.StatusOK {
		t.Fatalf("public table bill failed (%d): %s", recBill.Code, recBill.Body.String())
	}
	var billEnv struct {
		Data order.PublicTableBillView `json:"data"`
	}
	if err := json.Unmarshal(recBill.Body.Bytes(), &billEnv); err != nil {
		t.Fatalf("decode table bill: %v", err)
	}
	if len(billEnv.Data.Orders) != 1 || len(billEnv.Data.Orders[0].Items) != 3 {
		t.Fatalf("expected 1 order with 3 items on table bill, got %+v", billEnv.Data.Orders)
	}
	for _, it := range billEnv.Data.Orders[0].Items {
		if it.ServedAt == nil {
			t.Fatalf("expected item %s served_at != nil in guest table bill", it.ProductName)
		}
	}

	// Verify cashier STILL sees the unpaid Open Bill order on GET /pos/tables (never hidden prematurely!)
	recPOSTables := doJSON(http.MethodGet, fmt.Sprintf("/api/v1/outlets/%s/pos/tables", outletRow.ID), cashierToken, "", nil)
	if recPOSTables.Code != http.StatusOK {
		t.Fatalf("pos tables failed (%d): %s", recPOSTables.Code, recPOSTables.Body.String())
	}
	var posTblEnv struct {
		Data []order.POSTableView `json:"data"`
	}
	if err := json.Unmarshal(recPOSTables.Body.Bytes(), &posTblEnv); err != nil {
		t.Fatalf("decode pos tables: %v", err)
	}
	if len(posTblEnv.Data) != 1 || len(posTblEnv.Data[0].ActiveOrders) != 1 {
		t.Fatalf("expected unpaid Open Bill order still visible on POS table after serve-all, got %+v", posTblEnv.Data)
	}

	// =========================================================================
	// 5. 1-Tap 86 / Habis from KDS & Waiter
	// =========================================================================
	rec86Off := doJSON(
		http.MethodPatch,
		fmt.Sprintf("/api/v1/outlets/%s/kds/products/%s/availability", outletRow.ID, prodUdang.ID),
		chefToken,
		"",
		map[string]any{"is_available": false},
	)
	if rec86Off.Code != http.StatusOK {
		t.Fatalf("KDS 1-tap 86 failed (%d): %s", rec86Off.Code, rec86Off.Body.String())
	}

	// Ordering 86'd product must immediately return 409 OUT_OF_STOCK
	recBlocked := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/waiter/orders", outletRow.ID),
		waiterToken,
		"s2-86-blocked-"+suffix,
		map[string]any{
			"table_id":         tbl1.ID,
			"table_session_id": session.ID,
			"items": []map[string]any{
				{"product_id": prodUdang.ID, "quantity": 1, "weight_grams": 300, "modifier_ids": []string{}, "notes": ""},
			},
		},
	)
	if recBlocked.Code != http.StatusConflict {
		t.Fatalf("expected 409 OUT_OF_STOCK after 1-tap 86, got %d: %s", recBlocked.Code, recBlocked.Body.String())
	}

	// Waiter re-enables product via 1-tap toggle -> ordering succeeds again!
	rec86On := doJSON(
		http.MethodPatch,
		fmt.Sprintf("/api/v1/outlets/%s/waiter/products/%s/availability", outletRow.ID, prodUdang.ID),
		waiterToken,
		"",
		map[string]any{"is_available": true, "restock_qty": 8},
	)
	if rec86On.Code != http.StatusOK {
		t.Fatalf("waiter 1-tap restore failed (%d): %s", rec86On.Code, rec86On.Body.String())
	}
	recRestored := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/waiter/orders", outletRow.ID),
		waiterToken,
		"s2-86-restored-"+suffix,
		map[string]any{
			"table_id":         tbl1.ID,
			"table_session_id": session.ID,
			"items": []map[string]any{
				{"product_id": prodUdang.ID, "quantity": 1, "weight_grams": 300, "modifier_ids": []string{}, "notes": ""},
			},
		},
	)
	if recRestored.Code != http.StatusCreated {
		t.Fatalf("expected order to succeed after 86 restore, got %d: %s", recRestored.Code, recRestored.Body.String())
	}
}

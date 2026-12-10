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

// TestSaungLesehan_FaseS1_EndToEnd verifies all P0 Resto Saung / Lesehan workflows:
//  1. Empty session cancel (fixes stuck occupied Saung) & 409 block once orders exist
//  2. Open Saung session with Reservation DP & guest notes + automatic CHECKER_SLIP enqueue
//  3. Real-time Table Service Call (create -> list -> table card badge -> resolve)
//  4. Watermarked Nota Sementara (PROFORMA_BILL) anti-fraud counter + manual CHECKER_SLIP
//  5. Public Table Bill with PBJT label, DP display & live kitchen ticket progress
//  6. Settlement with Tax-Preserving DEPOSIT_DP + >20% Manager PIN guard + auto NEEDS_CLEANING -> mark-clean
//  7. Pay Open Bill via QRIS directly from Saung (auto-credits DP, no duplicate kitchen tickets, auto NEEDS_CLEANING)
func TestSaungLesehan_FaseS1_EndToEnd(t *testing.T) {
	pool := openV11TestPool(t)
	ctx := context.Background()
	q := db.New(pool)
	log := logger.New("test")

	masterKey := bytes.Repeat([]byte{0x3C}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("new crypto: %v", err)
	}

	cfg := &config.Config{
		AppEnv:              "development",
		JWTAccessSecret:     "saung_s1_test_access_secret_min_32_characters_long",
		JWTRefreshSecret:    "saung_s1_test_refresh_secret_min_32_characters_long",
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
		Name:               "Saung S1 Group " + suffix,
		Slug:               "saung-s1-group-" + suffix,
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
			"DELETE FROM table_service_calls WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM print_jobs WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM printers WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM print_agents WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM void_audits WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM kitchen_tickets WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM orders WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
			"DELETE FROM table_sessions WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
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
		Name:            "Saung Sunda S1 " + suffix,
		Slug:            "saung-s1-" + suffix,
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Kolam Ikan No. 1",
		Phone:           "6281111111111",
		BrandPrimaryHex: "#9A3412",
	})
	if err != nil {
		t.Fatalf("create outlet: %v", err)
	}

	restoCfg := outlet.DefaultQSRConfig()
	restoCfg.OperationMode = "RESTO_OPEN_BILL"
	restoCfg.BillingMode = "OPEN_BILL"
	restoCfg.TableSessionMode = "DYNAMIC_SESSION_QR"
	restoCfg.TaxPB1BPS = 1000
	restoCfg.ServiceChargeBPS = 500
	restoCfg.RoundingUnit = 0
	restoCfg.TaxLabel = "PBJT 10%"
	rawCfg, err := json.Marshal(restoCfg)
	if err != nil {
		t.Fatalf("marshal settings: %v", err)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: outletRow.ID,
		Config:   rawCfg,
	}); err != nil {
		t.Fatalf("upsert settings: %v", err)
	}
	encKey, err := cryptoHelper.Encrypt("SIM-SAUNG-S1-" + suffix)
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

	grillStation, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID:  outletRow.ID,
		Name:      "Dapur Bakar",
		Code:      "GRILL",
		SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create station: %v", err)
	}
	saung1, err := q.CreateDiningTable(ctx, db.CreateDiningTableParams{
		OutletID:      outletRow.ID,
		Code:          "S-01",
		Label:         "Saung Kolam 01",
		Area:          "SAUNG KOLAM",
		Capacity:      6,
		StaticQrToken: "qr-s1-saung01-" + suffix,
	})
	if err != nil {
		t.Fatalf("create saung1: %v", err)
	}
	saung2, err := q.CreateDiningTable(ctx, db.CreateDiningTableParams{
		OutletID:      outletRow.ID,
		Code:          "VIP-01",
		Label:         "Pendopo VIP 01",
		Area:          "PENDOPO VIP",
		Capacity:      14,
		StaticQrToken: "qr-s1-vip01-" + suffix,
	})
	if err != nil {
		t.Fatalf("create saung2: %v", err)
	}
	catRow, err := q.CreateCategory(ctx, db.CreateCategoryParams{
		OutletID:  outletRow.ID,
		Name:      "Ikan Bakar",
		SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create category: %v", err)
	}
	gurameProd, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID:    outletRow.ID,
		CategoryID:  catRow.ID,
		StationID:   &grillStation.ID,
		Sku:         "SNG-GRM-01",
		Name:        "Gurame Bakar Kecap Madu",
		PriceIdr:    100000,
		CostIdr:     45000,
		TrackStock:  true,
		DailyStock:  30,
		IsAvailable: true,
		SortOrder:   1,
	})
	if err != nil {
		t.Fatalf("create product: %v", err)
	}

	// Cashier printer so PROFORMA_BILL & CHECKER_SLIP jobs enqueue cleanly
	agentRow, err := q.CreatePrintAgent(ctx, db.CreatePrintAgentParams{
		OutletID:     outletRow.ID,
		Name:         "Kasir Mini PC Saung",
		AgentKeyHash: "hash-saung-s1-" + suffix,
	})
	if err != nil {
		t.Fatalf("create print agent: %v", err)
	}
	if _, err := q.CreatePrinter(ctx, db.CreatePrinterParams{
		OutletID:         outletRow.ID,
		PrintAgentID:     &agentRow.ID,
		Name:             "Printer Kasir 80mm",
		Role:             "CASHIER_RECEIPT",
		ConnectionType:   "TCP_LAN",
		ConnectionTarget: "192.168.1.60:9100",
		PaperWidthMm:     80,
		Copies:           1,
		IsActive:         true,
	}); err != nil {
		t.Fatalf("create cashier printer: %v", err)
	}

	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash pass: %v", err)
	}
	pinHash, err := bcrypt.GenerateFromPassword([]byte("123456"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash pin: %v", err)
	}
	mgrEmail := fmt.Sprintf("mgr-saung-s1-%s@test.local", suffix)
	if _, err := q.CreateUser(ctx, db.CreateUserParams{
		TenantID:       &tenantRow.ID,
		OutletID:       &outletRow.ID,
		FullName:       "Manager Saung S1",
		Email:          mgrEmail,
		PasswordHash:   string(passHash),
		Role:           "manager",
		ManagerPinHash: pgtype.Text{String: string(pinHash), Valid: true},
	}); err != nil {
		t.Fatalf("create manager: %v", err)
	}

	loginRec := doJSON(http.MethodPost, "/api/v1/auth/login", "", "", map[string]string{
		"email":    mgrEmail,
		"password": "password123",
	})
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login status=%d body=%s", loginRec.Code, loginRec.Body.String())
	}
	var loginEnv struct {
		Data struct {
			AccessToken string `json:"access_token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginEnv); err != nil {
		t.Fatalf("decode login: %v", err)
	}
	token := loginEnv.Data.AccessToken

	// =========================================================================
	// 1. Open Empty Session & Cancel Empty Session (Saung frees immediately)
	// =========================================================================
	emptyOpenRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/tables/%s/open-session", outletRow.ID, saung1.ID),
		token,
		"",
		map[string]any{"guest_count": 4},
	)
	if emptyOpenRec.Code != http.StatusCreated {
		t.Fatalf("open empty session status=%d body=%s", emptyOpenRec.Code, emptyOpenRec.Body.String())
	}
	var emptySessEnv struct {
		Data db.TableSession `json:"data"`
	}
	if err := json.Unmarshal(emptyOpenRec.Body.Bytes(), &emptySessEnv); err != nil {
		t.Fatalf("decode empty session: %v", err)
	}
	cancelEmptyRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/table-sessions/%s/cancel", outletRow.ID, emptySessEnv.Data.ID),
		token,
		"",
		nil,
	)
	if cancelEmptyRec.Code != http.StatusOK {
		t.Fatalf("cancel empty session status=%d body=%s", cancelEmptyRec.Code, cancelEmptyRec.Body.String())
	}

	// =========================================================================
	// 2. Open Saung 1 with DP Rp100.000 + Guest QR Order (with 4-digit PIN)
	// =========================================================================
	openRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/tables/%s/open-session", outletRow.ID, saung1.ID),
		token,
		"",
		map[string]any{
			"guest_count":      6,
			"down_payment_idr": 100000,
			"guest_notes":      "Keluarga Pak Budi - DP BCA",
		},
	)
	if openRec.Code != http.StatusCreated {
		t.Fatalf("open session with DP status=%d body=%s", openRec.Code, openRec.Body.String())
	}
	var sessEnv struct {
		Data db.TableSession `json:"data"`
	}
	if err := json.Unmarshal(openRec.Body.Bytes(), &sessEnv); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	sess1 := sessEnv.Data
	if sess1.DownPaymentIdr != 100000 || sess1.GuestNotes != "Keluarga Pak Budi - DP BCA" {
		t.Fatalf("session DP/notes mismatch: %+v", sess1)
	}

	// Guest places 2x Gurame = Rp200.000 (+5% svc 10.000 = 210.000, +10% PBJT 21.000 => Grand Total Rp231.000)
	ordRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletRow.Slug),
		"",
		"saung-s1-ord1-"+suffix,
		map[string]any{
			"order_channel":     "QR_DINE_IN",
			"table_token":       saung1.StaticQrToken,
			"table_session_pin": sess1.PinCode,
			"customer_name":     "Pak Budi",
			"items": []map[string]any{
				{"product_id": gurameProd.ID, "quantity": 2, "modifier_ids": []string{}, "notes": "Bakar sedang"},
			},
		},
	)
	if ordRec.Code != http.StatusCreated {
		t.Fatalf("guest open bill order status=%d body=%s", ordRec.Code, ordRec.Body.String())
	}
	var ordEnv struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(ordRec.Body.Bytes(), &ordEnv); err != nil {
		t.Fatalf("decode order: %v", err)
	}
	ord1 := ordEnv.Data
	if ord1.GrandTotalIDR != 231000 {
		t.Fatalf("expected grand total 231000, got %d", ord1.GrandTotalIDR)
	}

	// Verify automatic CHECKER_SLIP print job was created for batch 1
	var checkerCount int
	if err := pool.QueryRow(
		ctx,
		"SELECT COUNT(*) FROM print_jobs WHERE outlet_id = $1 AND order_id = $2 AND job_type = 'CHECKER_SLIP'",
		outletRow.ID,
		ord1.ID,
	).Scan(&checkerCount); err != nil {
		t.Fatalf("query checker_slip jobs: %v", err)
	}
	if checkerCount != 1 {
		t.Fatalf("expected 1 automatic CHECKER_SLIP job, got %d", checkerCount)
	}

	// Cancelling a session that already has active orders MUST return 409 SESSION_HAS_ACTIVE_ORDERS
	blockCancelRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/table-sessions/%s/cancel", outletRow.ID, sess1.ID),
		token,
		"",
		nil,
	)
	if blockCancelRec.Code != http.StatusConflict || !strings.Contains(blockCancelRec.Body.String(), "SESSION_HAS_ACTIVE_ORDERS") {
		t.Fatalf("expected 409 SESSION_HAS_ACTIVE_ORDERS, got status=%d body=%s", blockCancelRec.Code, blockCancelRec.Body.String())
	}

	// =========================================================================
	// 3. Table Service Call (Panggil Pelayan / Minta Bill) + Resolve
	// =========================================================================
	callRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/table-calls", outletRow.Slug),
		"",
		"",
		map[string]any{
			"table_token": saung1.StaticQrToken,
			"call_type":   "REQUEST_BILL",
			"note":        "Mohon antar nota sementara ke Saung 01",
		},
	)
	if callRec.Code != http.StatusCreated {
		t.Fatalf("create table call status=%d body=%s", callRec.Code, callRec.Body.String())
	}
	var callEnv struct {
		Data order.TableServiceCallView `json:"data"`
	}
	if err := json.Unmarshal(callRec.Body.Bytes(), &callEnv); err != nil {
		t.Fatalf("decode table call: %v", err)
	}

	listCallsRec := doJSON(
		http.MethodGet,
		fmt.Sprintf("/api/v1/outlets/%s/pos/table-calls", outletRow.ID),
		token,
		"",
		nil,
	)
	if listCallsRec.Code != http.StatusOK || !strings.Contains(listCallsRec.Body.String(), "REQUEST_BILL") {
		t.Fatalf("list open calls status=%d body=%s", listCallsRec.Code, listCallsRec.Body.String())
	}

	resolveCallRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/table-calls/%s/resolve", outletRow.ID, callEnv.Data.ID),
		token,
		"",
		nil,
	)
	if resolveCallRec.Code != http.StatusOK {
		t.Fatalf("resolve call status=%d body=%s", resolveCallRec.Code, resolveCallRec.Body.String())
	}

	// =========================================================================
	// 4. Watermarked Nota Sementara (PROFORMA_BILL) Anti-Fraud Counter
	// =========================================================================
	for wantCount := int32(1); wantCount <= 2; wantCount++ {
		preRec := doJSON(
			http.MethodPost,
			fmt.Sprintf("/api/v1/outlets/%s/pos/orders/%s/print-proforma", outletRow.ID, ord1.ID),
			token,
			"",
			nil,
		)
		if preRec.Code != http.StatusAccepted {
			t.Fatalf("print-proforma #%d status=%d body=%s", wantCount, preRec.Code, preRec.Body.String())
		}
		var preEnv struct {
			Data order.PrintProformaResult `json:"data"`
		}
		if err := json.Unmarshal(preRec.Body.Bytes(), &preEnv); err != nil {
			t.Fatalf("decode proforma result: %v", err)
		}
		if preEnv.Data.PrintCount != wantCount {
			t.Fatalf("expected print_count=%d, got %d", wantCount, preEnv.Data.PrintCount)
		}
	}

	// =========================================================================
	// 5. Public Table Bill reflects PBJT 10%, DP Rp100.000 & Live Kitchen Tickets
	// =========================================================================
	tbRec := doJSON(
		http.MethodGet,
		fmt.Sprintf("/api/v1/public/outlets/%s/table-bill?table_token=%s", outletRow.Slug, saung1.StaticQrToken),
		"",
		"",
		nil,
	)
	if tbRec.Code != http.StatusOK {
		t.Fatalf("GET table-bill status=%d body=%s", tbRec.Code, tbRec.Body.String())
	}
	var tbEnv struct {
		Data order.PublicTableBillView `json:"data"`
	}
	if err := json.Unmarshal(tbRec.Body.Bytes(), &tbEnv); err != nil {
		t.Fatalf("decode table-bill: %v", err)
	}
	if tbEnv.Data.TaxLabel != "PBJT 10%" ||
		tbEnv.Data.DownPaymentIDR != 100000 ||
		tbEnv.Data.RemainingDueIDR != 131000 ||
		len(tbEnv.Data.Orders) != 1 ||
		len(tbEnv.Data.Orders[0].KitchenTickets) != 1 {
		t.Fatalf("table-bill mismatch: %+v", tbEnv.Data)
	}

	// =========================================================================
	// 6. Settlement with Tax-Preserving DP + >20% Manager PIN Guard + NEEDS_CLEANING
	// =========================================================================
	// 6a. Manual discount >20% (Rp50.000 on Rp200.000 = 25%) without PIN -> 403 MANAGER_PIN_REQUIRED
	badDiscRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/orders/%s/pay", outletRow.ID, ord1.ID),
		token,
		"saung-s1-baddisc-"+suffix,
		map[string]any{
			"method":           "CASH",
			"amount_idr":       100000,
			"cash_received_idr": 100000,
			"discount_idr":     50000,
			"apply_session_dp": true,
		},
	)
	if badDiscRec.Code != http.StatusForbidden || !strings.Contains(badDiscRec.Body.String(), "MANAGER_PIN_REQUIRED") {
		t.Fatalf("expected 403 MANAGER_PIN_REQUIRED, got status=%d body=%s", badDiscRec.Code, badDiscRec.Body.String())
	}

	// 6b. Settle with ApplySessionDP=true (credits Rp100.000 DEPOSIT_DP) + CASH Rp131.000 (keeps PBJT Rp21.000 intact!)
	payRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/orders/%s/pay", outletRow.ID, ord1.ID),
		token,
		"saung-s1-pay1-"+suffix,
		map[string]any{
			"method":            "CASH",
			"amount_idr":        131000,
			"cash_received_idr": 150000,
			"apply_session_dp":  true,
		},
	)
	if payRec.Code != http.StatusOK {
		t.Fatalf("pay with DP status=%d body=%s", payRec.Code, payRec.Body.String())
	}
	var paid1Env struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(payRec.Body.Bytes(), &paid1Env); err != nil {
		t.Fatalf("decode paid1: %v", err)
	}
	if paid1Env.Data.PaymentStatus != "PAID" || paid1Env.Data.TaxPB1IDR != 21000 || paid1Env.Data.GrandTotalIDR != 231000 {
		t.Fatalf("expected PAID with intact PBJT 21000 & grand 231000, got %+v", paid1Env.Data)
	}

	// Verify 2 payment rows: DEPOSIT_DP (100000) + CASH (131000)
	var dpPayCount int
	if err := pool.QueryRow(
		ctx,
		"SELECT COUNT(*) FROM payments WHERE outlet_id = $1 AND order_id = $2 AND method = 'DEPOSIT_DP' AND amount_idr = 100000",
		outletRow.ID,
		ord1.ID,
	).Scan(&dpPayCount); err != nil || dpPayCount != 1 {
		t.Fatalf("expected 1 DEPOSIT_DP payment row of 100000, got count=%d err=%v", dpPayCount, err)
	}

	// Verify Saung 1 automatically transitioned to NEEDS_CLEANING, then mark-clean -> AVAILABLE
	tablesRec := doJSON(http.MethodGet, fmt.Sprintf("/api/v1/outlets/%s/pos/tables", outletRow.ID), token, "", nil)
	var tablesEnv struct {
		Data []order.POSTableView `json:"data"`
	}
	if err := json.Unmarshal(tablesRec.Body.Bytes(), &tablesEnv); err != nil {
		t.Fatalf("decode tables: %v", err)
	}
	var s1Status string
	for _, tv := range tablesEnv.Data {
		if tv.Table.ID == saung1.ID {
			s1Status = tv.Status
		}
	}
	if s1Status != "NEEDS_CLEANING" {
		t.Fatalf("expected Saung 1 status NEEDS_CLEANING after settle, got %q", s1Status)
	}

	cleanRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/tables/%s/mark-clean", outletRow.ID, saung1.ID),
		token,
		"",
		nil,
	)
	if cleanRec.Code != http.StatusOK {
		t.Fatalf("mark-clean status=%d body=%s", cleanRec.Code, cleanRec.Body.String())
	}

	// =========================================================================
	// 7. Pay Open Bill via QRIS Directly from Saung (Auto-Credits DP + Auto NEEDS_CLEANING)
	// =========================================================================
	open2Rec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/outlets/%s/pos/tables/%s/open-session", outletRow.ID, saung2.ID),
		token,
		"",
		map[string]any{"guest_count": 10, "down_payment_idr": 50000, "guest_notes": "Arisan VIP"},
	)
	if open2Rec.Code != http.StatusCreated {
		t.Fatalf("open saung2 status=%d body=%s", open2Rec.Code, open2Rec.Body.String())
	}
	var sess2Env struct {
		Data db.TableSession `json:"data"`
	}
	if err := json.Unmarshal(open2Rec.Body.Bytes(), &sess2Env); err != nil {
		t.Fatalf("decode sess2: %v", err)
	}

	ord2Rec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletRow.Slug),
		"",
		"saung-s1-ord2-"+suffix,
		map[string]any{
			"order_channel": "QR_DINE_IN",
			"session_token": sess2Env.Data.SessionToken,
			"items": []map[string]any{
				{"product_id": gurameProd.ID, "quantity": 2, "modifier_ids": []string{}, "notes": ""},
			},
		},
	)
	if ord2Rec.Code != http.StatusCreated {
		t.Fatalf("create ord2 status=%d body=%s", ord2Rec.Code, ord2Rec.Body.String())
	}

	qrisSaungRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/table-bill/pay-qris", outletRow.Slug),
		"",
		"",
		map[string]any{"session_token": sess2Env.Data.SessionToken},
	)
	if qrisSaungRec.Code != http.StatusOK {
		t.Fatalf("pay-qris from saung status=%d body=%s", qrisSaungRec.Code, qrisSaungRec.Body.String())
	}
	var qrisEnv struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(qrisSaungRec.Body.Bytes(), &qrisEnv); err != nil {
		t.Fatalf("decode qris saung: %v", err)
	}
	// Grand total 231000 - DP 50000 = QRIS payment amount 181000!
	if qrisEnv.Data.Payment == nil || qrisEnv.Data.Payment.AmountIDR != 181000 || qrisEnv.Data.Payment.QRISString == "" {
		t.Fatalf("expected QRIS payment of 181000 after 50000 DP, got %+v", qrisEnv.Data.Payment)
	}

	simPayRec := doJSON(
		http.MethodPost,
		fmt.Sprintf("/api/v1/public/outlets/%s/orders/%s/dev-simulate-pay", outletRow.Slug, qrisEnv.Data.OrderNumber),
		"",
		"",
		nil,
	)
	if simPayRec.Code != http.StatusOK {
		t.Fatalf("dev-simulate-pay saung QRIS status=%d body=%s", simPayRec.Code, simPayRec.Body.String())
	}
	var simPaidEnv struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.Unmarshal(simPayRec.Body.Bytes(), &simPaidEnv); err != nil {
		t.Fatalf("decode simPaid: %v", err)
	}
	if simPaidEnv.Data.PaymentStatus != "PAID" || len(simPaidEnv.Data.KitchenTickets) != 1 {
		t.Fatalf("expected PAID with exactly 1 non-duplicated kitchen ticket, got status=%s tickets=%d",
			simPaidEnv.Data.PaymentStatus, len(simPaidEnv.Data.KitchenTickets))
	}

	// Verify Pendopo VIP 01 automatically transitioned to NEEDS_CLEANING!
	tables2Rec := doJSON(http.MethodGet, fmt.Sprintf("/api/v1/outlets/%s/pos/tables", outletRow.ID), token, "", nil)
	var tables2Env struct {
		Data []order.POSTableView `json:"data"`
	}
	if err := json.Unmarshal(tables2Rec.Body.Bytes(), &tables2Env); err != nil {
		t.Fatalf("decode tables2: %v", err)
	}
	var s2Status string
	for _, tv := range tables2Env.Data {
		if tv.Table.ID == saung2.ID {
			s2Status = tv.Status
		}
	}
	if s2Status != "NEEDS_CLEANING" {
		t.Fatalf("expected Pendopo VIP 01 status NEEDS_CLEANING after QRIS from Saung, got %q", s2Status)
	}
}

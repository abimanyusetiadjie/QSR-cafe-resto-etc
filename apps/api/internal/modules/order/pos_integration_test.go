package order_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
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
	"qsr-o2o/api/internal/modules/shift"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/router"
	"qsr-o2o/api/internal/ws"
)

type phase3TestEnv struct {
	pool         *pgxpool.Pool
	queries      *db.Queries
	handler      http.Handler
	outlet       db.Outlet
	station      db.KitchenStation
	tables       []db.DiningTable
	products     []db.Product
	cashierToken string
	managerToken string
}

func setupPhase3Env(t *testing.T, modeCfg outlet.SettingsConfig) *phase3TestEnv {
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
		t.Skipf("skipping phase 3 integration test (pool): %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("skipping phase 3 integration test (postgres unreachable): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	masterKey := bytes.Repeat([]byte{0x5C}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("NewCrypto: %v", err)
	}

	cfg := &config.Config{
		AppEnv:              "development",
		JWTAccessSecret:     "phase3-access-secret-minimum-32-chars-ok",
		JWTRefreshSecret:    "phase3-refresh-secret-minimum-32-chars-ok",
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
		Name: "P3 Tenant " + suffix, Slug: "p3-tenant-" + suffix, SubscriptionPlan: "PRO", SubscriptionStatus: "ACTIVE", MaxOutlets: 5,
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	outletRow, err := q.CreateOutlet(bg, db.CreateOutletParams{
		TenantID: tenantRow.ID, Name: "P3 Outlet " + suffix, Slug: "p3-outlet-" + suffix, Timezone: "Asia/Jakarta", BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("CreateOutlet: %v", err)
	}

	settingsRaw, err := json.Marshal(modeCfg)
	if err != nil {
		t.Fatalf("marshal modeCfg: %v", err)
	}
	if _, err := q.UpsertOutletSettings(bg, db.UpsertOutletSettingsParams{
		OutletID: outletRow.ID,
		Config:   settingsRaw,
	}); err != nil {
		t.Fatalf("UpsertOutletSettings: %v", err)
	}

	encKey, err := cryptoHelper.Encrypt("SIM-Phase3-Server-Key-" + suffix)
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if _, err := q.UpsertOutletPaymentConfig(bg, db.UpsertOutletPaymentConfigParams{
		OutletID:           outletRow.ID,
		Provider:           "MIDTRANS",
		IsProduction:       false,
		IsActive:           true,
		EncryptedServerKey: encKey,
		QrisAcquirer:       "gopay",
	}); err != nil {
		t.Fatalf("UpsertOutletPaymentConfig: %v", err)
	}

	st, err := q.CreateKitchenStation(bg, db.CreateKitchenStationParams{
		OutletID: outletRow.ID, Name: "Dapur Utama", Code: "MAIN", SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateKitchenStation: %v", err)
	}

	tables := make([]db.DiningTable, 0, 3)
	for i := 1; i <= 3; i++ {
		tbl, err := q.CreateDiningTable(bg, db.CreateDiningTableParams{
			OutletID:      outletRow.ID,
			Code:          fmt.Sprintf("T-%02d", i),
			Label:         fmt.Sprintf("Meja %02d", i),
			Area:          "MAIN",
			Capacity:      4,
			StaticQrToken: fmt.Sprintf("qr-%s-%02d", suffix, i),
		})
		if err != nil {
			t.Fatalf("CreateDiningTable: %v", err)
		}
		tables = append(tables, tbl)
	}

	cat, err := q.CreateCategory(bg, db.CreateCategoryParams{OutletID: outletRow.ID, Name: "Menu Utama", SortOrder: 1})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}

	p1, err := q.CreateProduct(bg, db.CreateProductParams{
		OutletID: outletRow.ID, CategoryID: cat.ID, StationID: &st.ID, Sku: "P3-01",
		Name: "Nasi Goreng Spesial", PriceIdr: 25000, TrackStock: true, DailyStock: 20, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateProduct 1: %v", err)
	}
	p2, err := q.CreateProduct(bg, db.CreateProductParams{
		OutletID: outletRow.ID, CategoryID: cat.ID, StationID: &st.ID, Sku: "P3-02",
		Name: "Es Kopi Susu", PriceIdr: 20000, TrackStock: true, DailyStock: 20, IsAvailable: true, SortOrder: 2,
	})
	if err != nil {
		t.Fatalf("CreateProduct 2: %v", err)
	}

	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("bcrypt password: %v", err)
	}
	pinHash, err := bcrypt.GenerateFromPassword([]byte("123456"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("bcrypt pin: %v", err)
	}

	cashierEmail := fmt.Sprintf("kasir-%s@test.local", suffix)
	managerEmail := fmt.Sprintf("mgr-%s@test.local", suffix)

	if _, err := q.CreateUser(bg, db.CreateUserParams{
		TenantID: &tenantRow.ID, OutletID: &outletRow.ID, FullName: "Kasir Test",
		Email: cashierEmail, PasswordHash: string(passHash), Role: "cashier",
	}); err != nil {
		t.Fatalf("CreateUser cashier: %v", err)
	}
	if _, err := q.CreateUser(bg, db.CreateUserParams{
		TenantID: &tenantRow.ID, OutletID: &outletRow.ID, FullName: "Manager Test",
		Email: managerEmail, PasswordHash: string(passHash), Role: "manager",
		ManagerPinHash: pgtype.Text{String: string(pinHash), Valid: true},
	}); err != nil {
		t.Fatalf("CreateUser manager: %v", err)
	}

	hub := ws.NewHub(log)
	authSvc := auth.NewService(q, cfg)
	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	printingSvc := printing.NewService(q, hub, log)
	crmSvc := crm.NewService(q, cryptoHelper, nil, log)
	shiftSvc := shift.NewService(pool, log)
	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	paymentSvc.SetRealtime(hub, printingSvc)
	paymentSvc.SetCRM(crmSvc)

	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)
	orderSvc.SetRealtime(hub, printingSvc)
	orderSvc.SetCRM(crmSvc)

	kitchenSvc := kitchen.NewService(pool, outletSvc, hub, log)

	r := router.New(router.Dependencies{
		Config:          cfg,
		Log:             log,
		OutletFinder:    q,
		AuthHandler:     auth.NewHandler(authSvc, log),
		OutletHandler:   outlet.NewHandler(outletSvc, log),
		CatalogHandler:  catalog.NewHandler(catalogSvc, log),
		OrderHandler:    order.NewHandler(orderSvc, log),
		PaymentHandler:  payment.NewHandler(paymentSvc, log),
		KitchenHandler:  kitchen.NewHandler(kitchenSvc, log),
		PrintingHandler: printing.NewHandler(printingSvc, log),
		ShiftHandler:    shift.NewHandler(shiftSvc, log),
		CRMHandler:      crm.NewHandler(crmSvc, log),
	})

	login := func(email string) string {
		body := fmt.Sprintf(`{"email":%q,"password":"password123"}`, email)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("login %s status=%d body=%s", email, rec.Code, rec.Body.String())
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

	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), `DELETE FROM foodcourt_ledgers WHERE outlet_id = $1`, outletRow.ID); err != nil {
			t.Logf("cleanup ledgers failed: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM void_audits WHERE outlet_id = $1`, outletRow.ID); err != nil {
			t.Logf("cleanup void_audits failed: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM shift_cash_movements WHERE outlet_id = $1`, outletRow.ID); err != nil {
			t.Logf("cleanup shift movements failed: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM shifts WHERE outlet_id = $1`, outletRow.ID); err != nil {
			t.Logf("cleanup shifts failed: %v", err)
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

	return &phase3TestEnv{
		pool:         pool,
		queries:      q,
		handler:      r,
		outlet:       outletRow,
		station:      st,
		tables:       tables,
		products:     []db.Product{p1, p2},
		cashierToken: login(cashierEmail),
		managerToken: login(managerEmail),
	}
}

func doJSONReq(t *testing.T, h http.Handler, method, path, token, idemKey string, payload any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if payload != nil {
		if err := json.NewEncoder(&buf).Encode(payload); err != nil {
			t.Fatalf("encode req: %v", err)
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
	h.ServeHTTP(rec, req)
	return rec
}

func TestPhase3_ShiftLifecycleAndCashReconciliation(t *testing.T) {
	env := setupPhase3Env(t, outlet.DefaultQSRConfig())
	base := fmt.Sprintf("/api/v1/outlets/%s/pos", env.outlet.ID)

	// 1. Open shift Rp500.000
	rec := doJSONReq(t, env.handler, http.MethodPost, base+"/shifts/open", env.cashierToken, "", map[string]any{
		"opening_cash_idr": 500000,
		"notes":            "Shift pagi",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("open shift status=%d body=%s", rec.Code, rec.Body.String())
	}
	var openEnv struct {
		Data struct {
			ID              string `json:"id"`
			ExpectedCashIDR int64  `json:"expected_cash_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &openEnv); err != nil {
		t.Fatalf("decode open shift: %v", err)
	}
	shiftID := openEnv.Data.ID

	// 2. Duplicate open shift must return 409 SHIFT_ALREADY_OPEN
	dup := doJSONReq(t, env.handler, http.MethodPost, base+"/shifts/open", env.cashierToken, "", map[string]any{
		"opening_cash_idr": 100000,
	})
	if dup.Code != http.StatusConflict {
		t.Fatalf("duplicate shift status=%d want 409 body=%s", dup.Code, dup.Body.String())
	}

	// 3. Cash In Rp100.000 + Cash Out Rp50.000
	ci := doJSONReq(t, env.handler, http.MethodPost, base+"/shifts/"+shiftID+"/cash-movements", env.cashierToken, "", map[string]any{
		"movement_type": "CASH_IN", "amount_idr": 100000, "reason": "Tambah receh",
	})
	if ci.Code != http.StatusCreated {
		t.Fatalf("cash in status=%d body=%s", ci.Code, ci.Body.String())
	}
	co := doJSONReq(t, env.handler, http.MethodPost, base+"/shifts/"+shiftID+"/cash-movements", env.cashierToken, "", map[string]any{
		"movement_type": "CASH_OUT", "amount_idr": 50000, "reason": "Beli es batu",
	})
	if co.Code != http.StatusCreated {
		t.Fatalf("cash out status=%d body=%s", co.Code, co.Body.String())
	}

	// 4. Create POS Cash order (2x Rp25.000 = 50.000; SC 5% = 2.500; PB1 10% on 52.500 = 5.250; Total 57.750 -> rounded 100 = 57.800)
	ordRec := doJSONReq(t, env.handler, http.MethodPost, base+"/orders", env.cashierToken, uuid.NewString(), map[string]any{
		"action":            "PAY_NOW",
		"order_channel":     "POS_TAKEAWAY",
		"payment_method":    "CASH",
		"cash_received_idr": 100000,
		"items": []map[string]any{
			{"product_id": env.products[0].ID.String(), "quantity": 2},
		},
	})
	if ordRec.Code != http.StatusCreated {
		t.Fatalf("pos cash order status=%d body=%s", ordRec.Code, ordRec.Body.String())
	}
	var ordEnv struct {
		Data struct {
			GrandTotalIDR int64 `json:"grand_total_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(ordRec.Body.Bytes(), &ordEnv); err != nil {
		t.Fatalf("decode pos order: %v", err)
	}
	if ordEnv.Data.GrandTotalIDR <= 50000 {
		t.Fatalf("unexpected grand_total_idr=%d", ordEnv.Data.GrandTotalIDR)
	}

	// 5. Close shift and verify exact int64 cash reconciliation
	expectedCash := int64(500000+100000-50000) + ordEnv.Data.GrandTotalIDR
	actualCash := expectedCash - 2500
	closeRec := doJSONReq(t, env.handler, http.MethodPost, base+"/shifts/"+shiftID+"/close", env.cashierToken, "", map[string]any{
		"actual_cash_idr": actualCash,
		"notes":           "Tutup shift pagi",
	})
	if closeRec.Code != http.StatusOK {
		t.Fatalf("close shift status=%d body=%s", closeRec.Code, closeRec.Body.String())
	}
	var closeEnv struct {
		Data struct {
			Status          string `json:"status"`
			CashSalesIDR    int64  `json:"cash_sales_idr"`
			ExpectedCashIDR int64  `json:"expected_cash_idr"`
			VarianceCashIDR int64  `json:"variance_cash_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(closeRec.Body.Bytes(), &closeEnv); err != nil {
		t.Fatalf("decode close shift: %v", err)
	}
	if closeEnv.Data.Status != "CLOSED" {
		t.Fatalf("status=%s want CLOSED", closeEnv.Data.Status)
	}
	if closeEnv.Data.CashSalesIDR != ordEnv.Data.GrandTotalIDR {
		t.Fatalf("cash_sales_idr=%d want %d", closeEnv.Data.CashSalesIDR, ordEnv.Data.GrandTotalIDR)
	}
	if closeEnv.Data.ExpectedCashIDR != expectedCash {
		t.Fatalf("expected_cash_idr=%d want %d", closeEnv.Data.ExpectedCashIDR, expectedCash)
	}
	if closeEnv.Data.VarianceCashIDR != -2500 {
		t.Fatalf("variance_cash_idr=%d want -2500", closeEnv.Data.VarianceCashIDR)
	}
}

func TestPhase3_OpenBillTableSessionMoveMergeSplitPay(t *testing.T) {
	restoCfg := outlet.DefaultQSRConfig()
	restoCfg.OperationMode = "RESTO_OPEN_BILL"
	restoCfg.BillingMode = "OPEN_BILL"
	restoCfg.TableSessionMode = "DYNAMIC_SESSION_QR"
	restoCfg.TaxPB1BPS = 0
	restoCfg.ServiceChargeBPS = 0
	restoCfg.RoundingUnit = 0
	env := setupPhase3Env(t, restoCfg)
	base := fmt.Sprintf("/api/v1/outlets/%s/pos", env.outlet.ID)

	openSess := func(tableID uuid.UUID) string {
		rec := doJSONReq(t, env.handler, http.MethodPost, fmt.Sprintf("%s/tables/%s/open-session", base, tableID.String()), env.cashierToken, "", map[string]any{
			"guest_count": 4,
		})
		if rec.Code != http.StatusCreated {
			t.Fatalf("open table session status=%d body=%s", rec.Code, rec.Body.String())
		}
		var out struct {
			Data struct {
				ID           string `json:"id"`
				PinCode      string `json:"pin_code"`
				SessionToken string `json:"session_token"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode open session: %v", err)
		}
		if len(out.Data.PinCode) != 4 || out.Data.SessionToken == "" {
			t.Fatalf("invalid pin/token: %+v", out.Data)
		}
		return out.Data.ID
	}

	sess1 := openSess(env.tables[0].ID)
	sess2 := openSess(env.tables[1].ID)

	// Open Bill Batch 1 on Table 1 (1x Rp25.000)
	b1 := doJSONReq(t, env.handler, http.MethodPost, base+"/orders", env.cashierToken, uuid.NewString(), map[string]any{
		"action":           "OPEN_BILL",
		"order_channel":    "POS_DINE_IN",
		"table_session_id": sess1,
		"items":            []map[string]any{{"product_id": env.products[0].ID.String(), "quantity": 1}},
	})
	if b1.Code != http.StatusCreated {
		t.Fatalf("batch 1 status=%d body=%s", b1.Code, b1.Body.String())
	}

	// Reorder Batch 2 on Table 1 (1x Rp20.000) -> appends to same order!
	b2 := doJSONReq(t, env.handler, http.MethodPost, base+"/orders", env.cashierToken, uuid.NewString(), map[string]any{
		"action":           "OPEN_BILL",
		"order_channel":    "POS_DINE_IN",
		"table_session_id": sess1,
		"items":            []map[string]any{{"product_id": env.products[1].ID.String(), "quantity": 1}},
	})
	if b2.Code != http.StatusCreated {
		t.Fatalf("batch 2 status=%d body=%s", b2.Code, b2.Body.String())
	}
	var b2Env struct {
		Data struct {
			ID            string `json:"id"`
			GrandTotalIDR int64  `json:"grand_total_idr"`
			Items         []struct {
				ID string `json:"id"`
			} `json:"items"`
		} `json:"data"`
	}
	if err := json.Unmarshal(b2.Body.Bytes(), &b2Env); err != nil {
		t.Fatalf("decode batch 2: %v", err)
	}
	if b2Env.Data.GrandTotalIDR != 45000 || len(b2Env.Data.Items) != 2 {
		t.Fatalf("batch 2 expected 45000 & 2 items, got total=%d items=%d", b2Env.Data.GrandTotalIDR, len(b2Env.Data.Items))
	}

	// Open Bill on Table 2 (1x Rp25.000)
	t2Ord := doJSONReq(t, env.handler, http.MethodPost, base+"/orders", env.cashierToken, uuid.NewString(), map[string]any{
		"action":           "OPEN_BILL",
		"order_channel":    "POS_DINE_IN",
		"table_session_id": sess2,
		"items":            []map[string]any{{"product_id": env.products[0].ID.String(), "quantity": 1}},
	})
	if t2Ord.Code != http.StatusCreated {
		t.Fatalf("table 2 open bill status=%d body=%s", t2Ord.Code, t2Ord.Body.String())
	}

	// Move Table 2 session -> Table 3
	mv := doJSONReq(t, env.handler, http.MethodPost, base+"/table-sessions/"+sess2+"/move", env.cashierToken, "", map[string]any{
		"target_table_id": env.tables[2].ID.String(),
	})
	if mv.Code != http.StatusOK {
		t.Fatalf("move session status=%d body=%s", mv.Code, mv.Body.String())
	}

	// Merge moved session (sess2) into Table 1 session (sess1) -> total should become 70.000 (3 items)
	mg := doJSONReq(t, env.handler, http.MethodPost, base+"/table-sessions/merge", env.cashierToken, "", map[string]any{
		"target_session_id":  sess1,
		"source_session_ids": []string{sess2},
	})
	if mg.Code != http.StatusOK {
		t.Fatalf("merge sessions status=%d body=%s", mg.Code, mg.Body.String())
	}
	var mgEnv struct {
		Data struct {
			ID            string `json:"id"`
			GrandTotalIDR int64  `json:"grand_total_idr"`
			Items         []struct {
				ID           string `json:"id"`
				LineTotalIDR int64  `json:"line_total_idr"`
			} `json:"items"`
		} `json:"data"`
	}
	if err := json.Unmarshal(mg.Body.Bytes(), &mgEnv); err != nil {
		t.Fatalf("decode merge: %v", err)
	}
	if mgEnv.Data.GrandTotalIDR != 70000 || len(mgEnv.Data.Items) != 3 {
		t.Fatalf("merge expected 70000 & 3 items, got total=%d items=%d", mgEnv.Data.GrandTotalIDR, len(mgEnv.Data.Items))
	}

	// Split Bill BY_ITEMS: split first item (Rp25.000) into child1
	sp1 := doJSONReq(t, env.handler, http.MethodPost, base+"/orders/"+mgEnv.Data.ID+"/split", env.cashierToken, "", map[string]any{
		"mode":     "BY_ITEMS",
		"item_ids": []string{mgEnv.Data.Items[0].ID},
	})
	if sp1.Code != http.StatusCreated {
		t.Fatalf("split by items status=%d body=%s", sp1.Code, sp1.Body.String())
	}
	var sp1Env struct {
		Data struct {
			ParentOrder struct {
				ID            string `json:"id"`
				GrandTotalIDR int64  `json:"grand_total_idr"`
			} `json:"parent_order"`
			ChildOrder struct {
				ID            string `json:"id"`
				GrandTotalIDR int64  `json:"grand_total_idr"`
			} `json:"child_order"`
		} `json:"data"`
	}
	if err := json.Unmarshal(sp1.Body.Bytes(), &sp1Env); err != nil {
		t.Fatalf("decode split1: %v", err)
	}
	if sp1Env.Data.ParentOrder.GrandTotalIDR+sp1Env.Data.ChildOrder.GrandTotalIDR != 70000 {
		t.Fatalf("split by items sum mismatch: parent=%d child=%d", sp1Env.Data.ParentOrder.GrandTotalIDR, sp1Env.Data.ChildOrder.GrandTotalIDR)
	}

	// Split Bill BY_AMOUNT: split Rp15.000 from remaining parent
	sp2 := doJSONReq(t, env.handler, http.MethodPost, base+"/orders/"+sp1Env.Data.ParentOrder.ID+"/split", env.cashierToken, "", map[string]any{
		"mode":       "BY_AMOUNT",
		"amount_idr": 15000,
	})
	if sp2.Code != http.StatusCreated {
		t.Fatalf("split by amount status=%d body=%s", sp2.Code, sp2.Body.String())
	}
	var sp2Env struct {
		Data struct {
			ParentOrder struct {
				ID            string `json:"id"`
				GrandTotalIDR int64  `json:"grand_total_idr"`
			} `json:"parent_order"`
			ChildOrder struct {
				ID            string `json:"id"`
				GrandTotalIDR int64  `json:"grand_total_idr"`
			} `json:"child_order"`
		} `json:"data"`
	}
	if err := json.Unmarshal(sp2.Body.Bytes(), &sp2Env); err != nil {
		t.Fatalf("decode split2: %v", err)
	}
	if sp2Env.Data.ChildOrder.GrandTotalIDR != 15000 || sp2Env.Data.ParentOrder.GrandTotalIDR != sp1Env.Data.ParentOrder.GrandTotalIDR-15000 {
		t.Fatalf("split by amount mismatch: %+v", sp2Env.Data)
	}

	// Pay all 3 bills; Table 1 session must auto-close once the last bill is paid!
	for _, bill := range []struct {
		id     string
		amount int64
	}{
		{sp1Env.Data.ChildOrder.ID, sp1Env.Data.ChildOrder.GrandTotalIDR},
		{sp2Env.Data.ChildOrder.ID, sp2Env.Data.ChildOrder.GrandTotalIDR},
		{sp2Env.Data.ParentOrder.ID, sp2Env.Data.ParentOrder.GrandTotalIDR},
	} {
		payRec := doJSONReq(t, env.handler, http.MethodPost, base+"/orders/"+bill.id+"/pay", env.cashierToken, uuid.NewString(), map[string]any{
			"method":            "CASH",
			"amount_idr":        bill.amount,
			"cash_received_idr": bill.amount,
		})
		if payRec.Code != http.StatusOK {
			t.Fatalf("pay bill %s status=%d body=%s", bill.id, payRec.Code, payRec.Body.String())
		}
	}

	sessUUID := uuid.MustParse(sess1)
	sessRow, err := env.queries.GetTableSessionByIDAndOutlet(context.Background(), db.GetTableSessionByIDAndOutletParams{
		OutletID: env.outlet.ID, ID: sessUUID,
	})
	if err != nil {
		t.Fatalf("get session after full pay: %v", err)
	}
	if sessRow.Status != "CLOSED" {
		t.Fatalf("table session status=%s want CLOSED after all split bills paid", sessRow.Status)
	}
}

func TestPhase3_VoidWithManagerPINAndStockRestoration(t *testing.T) {
	restoCfg := outlet.DefaultQSRConfig()
	restoCfg.OperationMode = "RESTO_OPEN_BILL"
	restoCfg.BillingMode = "OPEN_BILL"
	restoCfg.TaxPB1BPS = 0
	restoCfg.ServiceChargeBPS = 0
	restoCfg.RoundingUnit = 0
	env := setupPhase3Env(t, restoCfg)
	base := fmt.Sprintf("/api/v1/outlets/%s/pos", env.outlet.ID)

	// Open Bill with 2 items: 3x p1 (stock 20 -> 17), 2x p2 (stock 20 -> 18)
	ordRec := doJSONReq(t, env.handler, http.MethodPost, base+"/orders", env.cashierToken, uuid.NewString(), map[string]any{
		"action":        "OPEN_BILL",
		"order_channel": "POS_DINE_IN",
		"items": []map[string]any{
			{"product_id": env.products[0].ID.String(), "quantity": 3},
			{"product_id": env.products[1].ID.String(), "quantity": 2},
		},
	})
	if ordRec.Code != http.StatusCreated {
		t.Fatalf("create open bill status=%d body=%s", ordRec.Code, ordRec.Body.String())
	}
	var ordEnv struct {
		Data struct {
			ID    string `json:"id"`
			Items []struct {
				ID        string `json:"id"`
				ProductID string `json:"product_id"`
			} `json:"items"`
		} `json:"data"`
	}
	if err := json.Unmarshal(ordRec.Body.Bytes(), &ordEnv); err != nil {
		t.Fatalf("decode order: %v", err)
	}

	// Wrong Manager PIN -> 403 INVALID_MANAGER_PIN
	badPin := doJSONReq(t, env.handler, http.MethodPost, base+"/orders/"+ordEnv.Data.ID+"/void", env.cashierToken, "", map[string]any{
		"action_type":   "VOID_ITEM",
		"order_item_id": ordEnv.Data.Items[0].ID,
		"reason":        "Salah input kasir",
		"manager_pin":   "999999",
	})
	if badPin.Code != http.StatusForbidden {
		t.Fatalf("bad PIN status=%d want 403 body=%s", badPin.Code, badPin.Body.String())
	}

	// Valid Manager PIN -> voids item 0, restores p1 stock from 17 -> 20, recalculates grand_total to 40.000
	goodPin := doJSONReq(t, env.handler, http.MethodPost, base+"/orders/"+ordEnv.Data.ID+"/void", env.cashierToken, "", map[string]any{
		"action_type":   "VOID_ITEM",
		"order_item_id": ordEnv.Data.Items[0].ID,
		"reason":        "Tamu batal pesan nasi goreng",
		"manager_pin":   "123456",
	})
	if goodPin.Code != http.StatusOK {
		t.Fatalf("void item status=%d body=%s", goodPin.Code, goodPin.Body.String())
	}
	var voidedEnv struct {
		Data struct {
			GrandTotalIDR int64 `json:"grand_total_idr"`
		} `json:"data"`
	}
	if err := json.Unmarshal(goodPin.Body.Bytes(), &voidedEnv); err != nil {
		t.Fatalf("decode void item: %v", err)
	}
	if voidedEnv.Data.GrandTotalIDR != 40000 {
		t.Fatalf("recalculated total=%d want 40000", voidedEnv.Data.GrandTotalIDR)
	}

	var stockP1 int32
	if err := env.pool.QueryRow(context.Background(), `SELECT daily_stock FROM products WHERE id = $1`, env.products[0].ID).Scan(&stockP1); err != nil {
		t.Fatalf("query stock p1: %v", err)
	}
	if stockP1 != 20 {
		t.Fatalf("restored p1 stock=%d want 20", stockP1)
	}

	// Void remaining entire order -> restores p2 stock from 18 -> 20 & logs 2nd audit row
	voidOrd := doJSONReq(t, env.handler, http.MethodPost, base+"/orders/"+ordEnv.Data.ID+"/void", env.cashierToken, "", map[string]any{
		"action_type": "VOID_ORDER",
		"reason":      "Tamu pulang darurat",
		"manager_pin": "123456",
	})
	if voidOrd.Code != http.StatusOK {
		t.Fatalf("void order status=%d body=%s", voidOrd.Code, voidOrd.Body.String())
	}

	var stockP2 int32
	if err := env.pool.QueryRow(context.Background(), `SELECT daily_stock FROM products WHERE id = $1`, env.products[1].ID).Scan(&stockP2); err != nil {
		t.Fatalf("query stock p2: %v", err)
	}
	if stockP2 != 20 {
		t.Fatalf("restored p2 stock=%d want 20", stockP2)
	}

	// Manager inspects void audit report
	rep := doJSONReq(t, env.handler, http.MethodGet, fmt.Sprintf("/api/v1/outlets/%s/admin/reports/voids", env.outlet.ID), env.managerToken, "", nil)
	if rep.Code != http.StatusOK {
		t.Fatalf("void report status=%d body=%s", rep.Code, rep.Body.String())
	}
	var repEnv struct {
		Data []struct {
			ActionType string `json:"action_type"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rep.Body.Bytes(), &repEnv); err != nil {
		t.Fatalf("decode void report: %v", err)
	}
	if len(repEnv.Data) != 2 {
		t.Fatalf("void audit rows=%d want 2", len(repEnv.Data))
	}
}

func TestPhase3_OfflineCashSyncDeduplication(t *testing.T) {
	env := setupPhase3Env(t, outlet.DefaultQSRConfig())
	base := fmt.Sprintf("/api/v1/outlets/%s/pos", env.outlet.ID)
	clientID := "offline-cash-" + uuid.NewString()

	payload := map[string]any{
		"orders": []map[string]any{
			{
				"offline_client_id": clientID,
				"order_channel":     "POS_TAKEAWAY",
				"cash_received_idr": 100000,
				"created_at_client": time.Now().UTC().Format(time.RFC3339),
				"items": []map[string]any{
					{"product_id": env.products[0].ID.String(), "quantity": 2},
				},
			},
		},
	}

	first := doJSONReq(t, env.handler, http.MethodPost, base+"/orders/sync-offline", env.cashierToken, "", payload)
	if first.Code != http.StatusOK {
		t.Fatalf("first sync status=%d body=%s", first.Code, first.Body.String())
	}
	var firstEnv struct {
		Data []struct {
			OfflineClientID string `json:"offline_client_id"`
			AlreadySynced   bool   `json:"already_synced"`
			Error           string `json:"error"`
			Order           *struct {
				OrderNumber string `json:"order_number"`
			} `json:"order"`
		} `json:"data"`
	}
	if err := json.Unmarshal(first.Body.Bytes(), &firstEnv); err != nil {
		t.Fatalf("decode first sync: %v", err)
	}
	if len(firstEnv.Data) != 1 || firstEnv.Data[0].Error != "" || firstEnv.Data[0].AlreadySynced || firstEnv.Data[0].Order == nil {
		t.Fatalf("unexpected first sync result: %+v", firstEnv.Data)
	}

	// Replay identical offline batch -> must return already_synced=true without deducting stock twice
	second := doJSONReq(t, env.handler, http.MethodPost, base+"/orders/sync-offline", env.cashierToken, "", payload)
	if second.Code != http.StatusOK {
		t.Fatalf("second sync status=%d body=%s", second.Code, second.Body.String())
	}
	var secondEnv struct {
		Data []struct {
			AlreadySynced bool `json:"already_synced"`
			Order         *struct {
				OrderNumber string `json:"order_number"`
			} `json:"order"`
		} `json:"data"`
	}
	if err := json.Unmarshal(second.Body.Bytes(), &secondEnv); err != nil {
		t.Fatalf("decode second sync: %v", err)
	}
	if len(secondEnv.Data) != 1 || !secondEnv.Data[0].AlreadySynced || secondEnv.Data[0].Order == nil || secondEnv.Data[0].Order.OrderNumber != firstEnv.Data[0].Order.OrderNumber {
		t.Fatalf("dedup failed: first=%+v second=%+v", firstEnv.Data, secondEnv.Data)
	}

	var stock int32
	if err := env.pool.QueryRow(context.Background(), `SELECT daily_stock FROM products WHERE id = $1`, env.products[0].ID).Scan(&stock); err != nil {
		t.Fatalf("query stock: %v", err)
	}
	if stock != 18 {
		t.Fatalf("stock=%d want 18 (must not deduct twice)", stock)
	}
}

func TestPhase3_CafeOrderAheadAndLoyaltyPoints(t *testing.T) {
	cafeCfg := outlet.DefaultQSRConfig()
	cafeCfg.OperationMode = "CAFE_ORDER_AHEAD"
	cafeCfg.RequireCustomerWhatsApp = true
	cafeCfg.AllowOrderAheadPickup = true
	cafeCfg.TaxPB1BPS = 0
	cafeCfg.ServiceChargeBPS = 0
	cafeCfg.RoundingUnit = 0
	env := setupPhase3Env(t, cafeCfg)

	// 1. Missing WhatsApp phone -> 400
	noWA := doJSONReq(t, env.handler, http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", env.outlet.Slug), "", uuid.NewString(), map[string]any{
		"order_channel":      "QR_PICKUP",
		"pickup_eta_minutes": 15,
		"items":              []map[string]any{{"product_id": env.products[1].ID.String(), "quantity": 2}},
	})
	if noWA.Code != http.StatusBadRequest {
		t.Fatalf("missing WA status=%d want 400 body=%s", noWA.Code, noWA.Body.String())
	}

	// 2. Valid Order-Ahead with WA & ETA -> 201
	okOrd := doJSONReq(t, env.handler, http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", env.outlet.Slug), "", uuid.NewString(), map[string]any{
		"order_channel":      "QR_PICKUP",
		"customer_name":      "Ayu",
		"customer_phone":     "081234567890",
		"pickup_eta_minutes": 20,
		"items":              []map[string]any{{"product_id": env.products[1].ID.String(), "quantity": 2}},
	})
	if okOrd.Code != http.StatusCreated {
		t.Fatalf("cafe order status=%d body=%s", okOrd.Code, okOrd.Body.String())
	}
	var ordEnv struct {
		Data struct {
			OrderNumber   string  `json:"order_number"`
			GrandTotalIDR int64   `json:"grand_total_idr"`
			PickupETAAt   *string `json:"pickup_eta_at"`
		} `json:"data"`
	}
	if err := json.Unmarshal(okOrd.Body.Bytes(), &ordEnv); err != nil {
		t.Fatalf("decode cafe order: %v", err)
	}
	if ordEnv.Data.PickupETAAt == nil || *ordEnv.Data.PickupETAAt == "" {
		t.Fatalf("expected pickup_eta_at to be populated")
	}

	// 3. Simulate payment -> awards integer loyalty points (40.000 / 1.000 = 40 pts)
	simPay := doJSONReq(t, env.handler, http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders/%s/dev-simulate-pay", env.outlet.Slug, ordEnv.Data.OrderNumber), "", "", nil)
	if simPay.Code != http.StatusOK {
		t.Fatalf("simulate pay status=%d body=%s", simPay.Code, simPay.Body.String())
	}

	// 4. Query public loyalty endpoint
	loy := doJSONReq(t, env.handler, http.MethodGet, fmt.Sprintf("/api/v1/public/outlets/%s/loyalty?phone=081234567890", env.outlet.Slug), "", "", nil)
	if loy.Code != http.StatusOK {
		t.Fatalf("loyalty status=%d body=%s", loy.Code, loy.Body.String())
	}
	var loyEnv struct {
		Data struct {
			Found         bool  `json:"found"`
			PointsBalance int64 `json:"points_balance"`
			RecentLedgers []struct {
				PointsDelta int64 `json:"points_delta"`
			} `json:"recent_ledgers"`
		} `json:"data"`
	}
	if err := json.Unmarshal(loy.Body.Bytes(), &loyEnv); err != nil {
		t.Fatalf("decode loyalty: %v", err)
	}
	wantPts := ordEnv.Data.GrandTotalIDR / 1000
	if !loyEnv.Data.Found || loyEnv.Data.PointsBalance != wantPts || len(loyEnv.Data.RecentLedgers) != 1 {
		t.Fatalf("loyalty mismatch: got=%+v wantPts=%d", loyEnv.Data, wantPts)
	}
}

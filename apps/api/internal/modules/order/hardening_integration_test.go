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
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
	"golang.org/x/time/rate"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/modules/auth"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/order"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/router"
	"qsr-o2o/api/internal/ws"
)

func TestHardening_RateLimiterReturns429WithRetryAfter(t *testing.T) {
	log := logger.New("test")
	rl := middleware.NewIPRateLimiter(rate.Every(time.Minute), 2, log)
	handler := rl.Middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	for i := 1; i <= 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
		req.RemoteAddr = "203.0.113.10:5555"
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("attempt %d status=%d want 200", i, rec.Code)
		}
	}

	// 3rd request from same IP exceeds burst of 2 -> must return 429 RATE_LIMITED + Retry-After
	req3 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	req3.RemoteAddr = "203.0.113.10:5555"
	rec3 := httptest.NewRecorder()
	handler.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusTooManyRequests {
		t.Fatalf("attempt 3 status=%d want 429 body=%s", rec3.Code, rec3.Body.String())
	}
	if rec3.Header().Get("Retry-After") == "" {
		t.Fatalf("expected Retry-After header on 429 response")
	}
	if !strings.Contains(rec3.Body.String(), `"RATE_LIMITED"`) {
		t.Fatalf("expected RATE_LIMITED error code, got %s", rec3.Body.String())
	}
}

func TestHardening_WSOwnerIDOR_AtomicRefresh_Readyz_And_AYCE(t *testing.T) {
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
		t.Skipf("skipping hardening integration test (pool): %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("skipping hardening integration test (postgres unreachable): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	masterKey := bytes.Repeat([]byte{0x6F}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("NewCrypto: %v", err)
	}
	cfg := &config.Config{
		AppEnv:              "development",
		JWTAccessSecret:     "hardening-access-secret-minimum-32-chars",
		JWTRefreshSecret:    "hardening-refresh-secret-minimum-32-chars",
		JWTAccessTTL:        15 * time.Minute,
		JWTRefreshTTL:       24 * time.Hour,
		EncryptionMasterKey: masterKey,
		CORSAllowedOrigins:  []string{"http://localhost:3000"},
	}
	log := logger.New("test")
	q := db.New(pool)
	bg := context.Background()

	suffix := uuid.NewString()[:8]
	tenantA, err := q.CreateTenant(bg, db.CreateTenantParams{
		Name: "Hardening Tenant A " + suffix, Slug: "h-ten-a-" + suffix, SubscriptionPlan: "PRO", SubscriptionStatus: "ACTIVE", MaxOutlets: 5,
	})
	if err != nil {
		t.Fatalf("CreateTenant A: %v", err)
	}
	tenantB, err := q.CreateTenant(bg, db.CreateTenantParams{
		Name: "Hardening Tenant B " + suffix, Slug: "h-ten-b-" + suffix, SubscriptionPlan: "PRO", SubscriptionStatus: "ACTIVE", MaxOutlets: 5,
	})
	if err != nil {
		t.Fatalf("CreateTenant B: %v", err)
	}
	outletA, err := q.CreateOutlet(bg, db.CreateOutletParams{
		TenantID: tenantA.ID, Name: "Outlet A " + suffix, Slug: "h-out-a-" + suffix, Timezone: "Asia/Jakarta", BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("CreateOutlet A: %v", err)
	}
	outletB, err := q.CreateOutlet(bg, db.CreateOutletParams{
		TenantID: tenantB.ID, Name: "Outlet B " + suffix, Slug: "h-out-b-" + suffix, Timezone: "Asia/Jakarta", BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("CreateOutlet B: %v", err)
	}

	// Configure AYCE max 3 items per batch on Outlet A
	ayceCfg := outlet.DefaultQSRConfig()
	ayceCfg.AYCERules = outlet.AYCERules{
		Enabled:                true,
		SessionDurationMinutes: 90,
		CooldownMinutes:        10,
		MaxItemsPerBatch:       3,
	}
	rawSettings, err := json.Marshal(ayceCfg)
	if err != nil {
		t.Fatalf("marshal ayceCfg: %v", err)
	}
	if _, err := q.UpsertOutletSettings(bg, db.UpsertOutletSettingsParams{
		OutletID: outletA.ID, Config: rawSettings,
	}); err != nil {
		t.Fatalf("UpsertOutletSettings: %v", err)
	}

	encKey, err := cryptoHelper.Encrypt("SIM-Hardening-Key-" + suffix)
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if _, err := q.UpsertOutletPaymentConfig(bg, db.UpsertOutletPaymentConfigParams{
		OutletID: outletA.ID, Provider: "MIDTRANS", IsProduction: false, IsActive: true,
		EncryptedServerKey: encKey, QrisAcquirer: "gopay",
	}); err != nil {
		t.Fatalf("UpsertOutletPaymentConfig: %v", err)
	}

	catA, err := q.CreateCategory(bg, db.CreateCategoryParams{OutletID: outletA.ID, Name: "AYCE Grill", SortOrder: 1})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	prodA, err := q.CreateProduct(bg, db.CreateProductParams{
		OutletID: outletA.ID, CategoryID: catA.ID, Sku: "AYCE-1", Name: "US Shortplate",
		PriceIdr: 0, TrackStock: false, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}

	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("bcrypt: %v", err)
	}
	ownerAEmail := fmt.Sprintf("owner-a-%s@test.local", suffix)
	if _, err := q.CreateUser(bg, db.CreateUserParams{
		TenantID: &tenantA.ID, OutletID: &outletA.ID, FullName: "Owner A",
		Email: ownerAEmail, PasswordHash: string(passHash), Role: "owner",
	}); err != nil {
		t.Fatalf("CreateUser ownerA: %v", err)
	}

	t.Cleanup(func() {
		for _, oid := range []uuid.UUID{outletA.ID, outletB.ID} {
			if _, err := pool.Exec(context.Background(), `DELETE FROM orders WHERE outlet_id = $1`, oid); err != nil {
				t.Logf("cleanup orders: %v", err)
			}
		}
		for _, tid := range []uuid.UUID{tenantA.ID, tenantB.ID} {
			if _, err := pool.Exec(context.Background(), `DELETE FROM users WHERE tenant_id = $1`, tid); err != nil {
				t.Logf("cleanup users: %v", err)
			}
		}
		for _, oid := range []uuid.UUID{outletA.ID, outletB.ID} {
			if _, err := pool.Exec(context.Background(), `DELETE FROM outlets WHERE id = $1`, oid); err != nil {
				t.Logf("cleanup outlets: %v", err)
			}
		}
		for _, tid := range []uuid.UUID{tenantA.ID, tenantB.ID} {
			if _, err := pool.Exec(context.Background(), `DELETE FROM tenants WHERE id = $1`, tid); err != nil {
				t.Logf("cleanup tenants: %v", err)
			}
		}
	})

	wsHub := ws.NewHub(log)
	authSvc := auth.NewService(q, cfg)
	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)
	wsHandler := ws.NewHandler(wsHub, q, cfg.JWTAccessSecret, cfg.CORSAllowedOrigins, cfg.AppEnv, nil, log)

	r := router.New(router.Dependencies{
		Config:         cfg,
		Log:            log,
		DBPool:         pool,
		OutletFinder:   q,
		AuthHandler:    auth.NewHandler(authSvc, log),
		OutletHandler:  outlet.NewHandler(outletSvc, log),
		CatalogHandler: catalog.NewHandler(catalogSvc, log),
		OrderHandler:   order.NewHandler(orderSvc, log),
		PaymentHandler: payment.NewHandler(paymentSvc, log),
		WSHandler:      wsHandler,
	})

	// 1. /readyz must report postgres=ok
	readyRec := doJSONReq(t, r, http.MethodGet, "/readyz", "", "", nil)
	if readyRec.Code != http.StatusOK || !strings.Contains(readyRec.Body.String(), `"postgres":"ok"`) {
		t.Fatalf("/readyz status=%d body=%s", readyRec.Code, readyRec.Body.String())
	}

	// 2. Login Owner A and get access + refresh tokens
	loginRec := doJSONReq(t, r, http.MethodPost, "/api/v1/auth/login", "", "", map[string]string{
		"email": ownerAEmail, "password": "password123",
	})
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login status=%d body=%s", loginRec.Code, loginRec.Body.String())
	}
	var loginEnv struct {
		Data struct {
			AccessToken  string `json:"access_token"`
			RefreshToken string `json:"refresh_token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginEnv); err != nil {
		t.Fatalf("decode login: %v", err)
	}

	// 3. Owner A attempting to subscribe to Tenant B's Outlet B WebSocket MUST be blocked with 403 FORBIDDEN!
	wsReq := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/ws/kds?outlet_id=%s&token=%s", outletB.ID, loginEnv.Data.AccessToken), nil)
	wsRec := httptest.NewRecorder()
	r.ServeHTTP(wsRec, wsReq)
	if wsRec.Code != http.StatusForbidden {
		t.Fatalf("cross-tenant WS owner IDOR status=%d want 403 body=%s", wsRec.Code, wsRec.Body.String())
	}

	// 4. Atomic refresh token rotation: 1st use succeeds, replay of same refresh token MUST fail with 401
	ref1 := doJSONReq(t, r, http.MethodPost, "/api/v1/auth/refresh", "", "", map[string]string{
		"refresh_token": loginEnv.Data.RefreshToken,
	})
	if ref1.Code != http.StatusOK {
		t.Fatalf("first refresh status=%d body=%s", ref1.Code, ref1.Body.String())
	}
	ref2 := doJSONReq(t, r, http.MethodPost, "/api/v1/auth/refresh", "", "", map[string]string{
		"refresh_token": loginEnv.Data.RefreshToken,
	})
	if ref2.Code != http.StatusUnauthorized {
		t.Fatalf("replayed refresh token status=%d want 401 body=%s", ref2.Code, ref2.Body.String())
	}

	// 5. AYCE max_items_per_batch=3 enforcement: 4 items -> 422 MODE_RULE_VIOLATION; 3 items -> 201 Created
	tooMany := doJSONReq(t, r, http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletA.Slug), "", uuid.NewString(), map[string]any{
		"order_channel": "QR_PICKUP",
		"items":         []map[string]any{{"product_id": prodA.ID.String(), "quantity": 4}},
	})
	if tooMany.Code != http.StatusUnprocessableEntity {
		t.Fatalf("AYCE over-limit status=%d want 422 body=%s", tooMany.Code, tooMany.Body.String())
	}
	okBatch := doJSONReq(t, r, http.MethodPost, fmt.Sprintf("/api/v1/public/outlets/%s/orders", outletA.Slug), "", uuid.NewString(), map[string]any{
		"order_channel": "QR_PICKUP",
		"items":         []map[string]any{{"product_id": prodA.ID.String(), "quantity": 3}},
	})
	if okBatch.Code != http.StatusCreated {
		t.Fatalf("AYCE valid batch status=%d want 201 body=%s", okBatch.Code, okBatch.Body.String())
	}
}

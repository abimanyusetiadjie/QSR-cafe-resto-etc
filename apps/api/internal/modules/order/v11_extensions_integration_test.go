package order_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/auth"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/order"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/modules/staff"
	"qsr-o2o/api/internal/modules/superadmin"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/router"
)

func openV11TestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		dbURL = os.Getenv("DATABASE_URL")
	}
	if dbURL == "" {
		dbURL = "postgres://qsr_dev:qsr_dev_password_change_me@localhost:5439/qsr_o2o?sslmode=disable"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	poolCfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		t.Skipf("skipping v1.1 integration test (parse config): %v", err)
	}
	poolCfg.MaxConns = 40

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		t.Skipf("skipping v1.1 integration test (pool): %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("skipping v1.1 integration test (postgres unreachable): %v", err)
	}
	t.Cleanup(func() { pool.Close() })
	return pool
}

// TestConcurrency_50ParallelCheckouts_ZeroOverselling validates atomic stock decrement
// under high concurrency: 50 simultaneous checkouts racing for daily_stock=5 MUST produce
// exactly 5 successful orders, 45 clean 409 OUT_OF_STOCK errors, and final stock == 0.
func TestConcurrency_50ParallelCheckouts_ZeroOverselling(t *testing.T) {
	pool := openV11TestPool(t)
	ctx := context.Background()
	q := db.New(pool)
	log := logger.New("test")

	masterKey := bytes.Repeat([]byte{0x4A}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("new crypto: %v", err)
	}

	suffix := uuid.NewString()[:8]
	tenantRow, err := q.CreateTenant(ctx, db.CreateTenantParams{
		Name:               "Stress Tenant " + suffix,
		Slug:               "stress-tenant-" + suffix,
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
			"DELETE FROM orders WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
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
		Name:            "Stress QSR " + suffix,
		Slug:            "stress-qsr-" + suffix,
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Uji Beban No. 50",
		Phone:           "6281200005050",
		BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("create outlet: %v", err)
	}

	cfgRaw, err := json.Marshal(outlet.DefaultQSRConfig())
	if err != nil {
		t.Fatalf("marshal settings: %v", err)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: outletRow.ID,
		Config:   cfgRaw,
	}); err != nil {
		t.Fatalf("upsert settings: %v", err)
	}

	encKey, err := cryptoHelper.Encrypt("SIM-Stress-Midtrans-Key")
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

	stRow, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID:  outletRow.ID,
		Name:      "Dapur Stress",
		Code:      "STRESS",
		SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create station: %v", err)
	}

	catRow, err := q.CreateCategory(ctx, db.CreateCategoryParams{
		OutletID:  outletRow.ID,
		Name:      "Flash Sale",
		SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("create category: %v", err)
	}

	const initialStock int32 = 5
	prodRow, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID:    outletRow.ID,
		CategoryID:  catRow.ID,
		StationID:   &stRow.ID,
		Sku:         "FLASH-01",
		Name:        "Menu Flash Sale 5 Porsi",
		PriceIdr:    20000,
		TrackStock:  true,
		DailyStock:  initialStock,
		IsAvailable: true,
		SortOrder:   1,
	})
	if err != nil {
		t.Fatalf("create product: %v", err)
	}

	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	paymentSvc := payment.NewService(pool, cryptoHelper, "development", log)
	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, "development", log)

	const totalWorkers = 50
	startGate := make(chan struct{})
	var wg sync.WaitGroup
	var successCount atomic.Int32
	var outOfStockCount atomic.Int32
	var unexpectedErrCount atomic.Int32

	for i := 0; i < totalWorkers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-startGate
			idemKey := fmt.Sprintf("stress-%s-%02d", suffix, idx)
			_, callErr := orderSvc.CreatePublicOrder(ctx, outletRow.Slug, idemKey, order.CreatePublicOrderInput{
				OrderChannel: "QR_PICKUP",
				CustomerName: fmt.Sprintf("Guest %02d", idx),
				Items: []order.CheckoutItemInput{
					{ProductID: prodRow.ID, Quantity: 1},
				},
			})
			if callErr == nil {
				successCount.Add(1)
				return
			}
			var appErr *response.AppError
			if errors.As(callErr, &appErr) && appErr.Code == "OUT_OF_STOCK" {
				outOfStockCount.Add(1)
				return
			}
			unexpectedErrCount.Add(1)
			t.Errorf("worker %d unexpected error: %v", idx, callErr)
		}(i)
	}

	close(startGate)
	wg.Wait()

	if successCount.Load() != initialStock {
		t.Fatalf("expected exactly %d successful checkouts, got %d", initialStock, successCount.Load())
	}
	if outOfStockCount.Load() != int32(totalWorkers)-initialStock {
		t.Fatalf("expected exactly %d OUT_OF_STOCK responses, got %d", int32(totalWorkers)-initialStock, outOfStockCount.Load())
	}
	if unexpectedErrCount.Load() != 0 {
		t.Fatalf("expected 0 unexpected errors, got %d", unexpectedErrCount.Load())
	}

	afterProd, err := q.GetProductByID(ctx, db.GetProductByIDParams{
		OutletID: outletRow.ID,
		ID:       prodRow.ID,
	})
	if err != nil {
		t.Fatalf("reload product: %v", err)
	}
	if afterProd.DailyStock != 0 || afterProd.IsAvailable {
		t.Fatalf("expected final stock=0 and is_available=false, got stock=%d avail=%v", afterProd.DailyStock, afterProd.IsAvailable)
	}
}

// TestV11_OpenBillTableSummary_ModifiersUpload_StaffRBAC_And_Superadmin exercises all new
// v1.1 features end-to-end against PostgreSQL and the full Chi v5 router.
func TestV11_OpenBillTableSummary_ModifiersUpload_StaffRBAC_And_Superadmin(t *testing.T) {
	pool := openV11TestPool(t)
	ctx := context.Background()
	q := db.New(pool)
	log := logger.New("test")

	masterKey := bytes.Repeat([]byte{0x5C}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("new crypto: %v", err)
	}

	tmpUploadDir := t.TempDir()
	cfg := &config.Config{
		AppEnv:              "development",
		JWTAccessSecret:     "v11_test_access_secret_minimum_32_characters_long",
		JWTRefreshSecret:    "v11_test_refresh_secret_minimum_32_characters_long",
		JWTAccessTTL:        15 * time.Minute,
		JWTRefreshTTL:       24 * time.Hour,
		EncryptionMasterKey: masterKey,
		CORSAllowedOrigins:  []string{"http://localhost:3000"},
		UploadDir:           tmpUploadDir,
	}

	authSvc := auth.NewService(q, cfg)
	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)
	staffSvc := staff.NewService(q, log)
	superadminSvc := superadmin.NewService(pool, log)
	catalogHandler := catalog.NewHandler(catalogSvc, log)
	catalogHandler.SetUploadDir(tmpUploadDir)

	apiRouter := router.New(router.Dependencies{
		Config:            cfg,
		Log:               log,
		DBPool:            pool,
		OutletFinder:      q,
		AuthHandler:       auth.NewHandler(authSvc, log),
		OutletHandler:     outlet.NewHandler(outletSvc, log),
		CatalogHandler:    catalogHandler,
		OrderHandler:      order.NewHandler(orderSvc, log),
		PaymentHandler:    payment.NewHandler(paymentSvc, log),
		StaffHandler:      staff.NewHandler(staffSvc, log),
		SuperadminHandler: superadmin.NewHandler(superadminSvc, log),
	})

	suffix := uuid.NewString()[:8]
	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash pass: %v", err)
	}
	saEmail := fmt.Sprintf("sa-%s@test.id", suffix)
	saUser, err := q.CreateUser(ctx, db.CreateUserParams{
		FullName:     "Test Superadmin",
		Email:        saEmail,
		PasswordHash: string(passHash),
		Role:         "superadmin",
	})
	if err != nil {
		t.Fatalf("create superadmin: %v", err)
	}

	var createdTenantID uuid.UUID
	t.Cleanup(func() {
		cleanCtx := context.Background()
		if createdTenantID != uuid.Nil {
			for _, stmt := range []string{
				"DELETE FROM orders WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
				"DELETE FROM table_sessions WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
				"DELETE FROM idempotency_keys WHERE outlet_id IN (SELECT id FROM outlets WHERE tenant_id = $1)",
				"DELETE FROM users WHERE tenant_id = $1",
				"DELETE FROM outlets WHERE tenant_id = $1",
				"DELETE FROM tenants WHERE id = $1",
			} {
				if _, delErr := pool.Exec(cleanCtx, stmt, createdTenantID); delErr != nil {
					t.Logf("cleanup tenant warning (%s): %v", stmt, delErr)
				}
			}
		}
		if _, delErr := pool.Exec(cleanCtx, "DELETE FROM users WHERE id = $1", saUser.ID); delErr != nil {
			t.Logf("cleanup superadmin warning: %v", delErr)
		}
	})

	// 1. Login as Superadmin -> create Tenant + onboard RESTO_OPEN_BILL Outlet atomically.
	saTokens, err := authSvc.Login(ctx, saEmail, "password123")
	if err != nil {
		t.Fatalf("superadmin login: %v", err)
	}

	tenantPayload := fmt.Sprintf(`{"name":"Resto Group %s","slug":"resto-grp-%s","subscription_plan":"PRO","max_outlets":5}`, suffix, suffix)
	reqTenant := httptest.NewRequest(http.MethodPost, "/api/v1/superadmin/tenants", strings.NewReader(tenantPayload))
	reqTenant.Header.Set("Authorization", "Bearer "+saTokens.AccessToken)
	reqTenant.Header.Set("Content-Type", "application/json")
	recTenant := httptest.NewRecorder()
	apiRouter.ServeHTTP(recTenant, reqTenant)
	if recTenant.Code != http.StatusCreated {
		t.Fatalf("create tenant status=%d body=%s", recTenant.Code, recTenant.Body.String())
	}
	var tenantEnv struct {
		Data superadmin.TenantSummary `json:"data"`
	}
	if err := json.Unmarshal(recTenant.Body.Bytes(), &tenantEnv); err != nil {
		t.Fatalf("decode tenant: %v", err)
	}
	createdTenantID = tenantEnv.Data.ID

	ownerEmail := fmt.Sprintf("owner-%s@test.id", suffix)
	outletSlug := "resto-v11-" + suffix
	outletPayload := fmt.Sprintf(
		`{"tenant_id":"%s","name":"Saung V11 %s","slug":"%s","operation_mode":"RESTO_OPEN_BILL","owner_name":"Owner V11","owner_email":"%s","owner_password":"password123"}`,
		createdTenantID.String(), suffix, outletSlug, ownerEmail,
	)
	reqOutlet := httptest.NewRequest(http.MethodPost, "/api/v1/superadmin/outlets", strings.NewReader(outletPayload))
	reqOutlet.Header.Set("Authorization", "Bearer "+saTokens.AccessToken)
	reqOutlet.Header.Set("Content-Type", "application/json")
	recOutlet := httptest.NewRecorder()
	apiRouter.ServeHTTP(recOutlet, reqOutlet)
	if recOutlet.Code != http.StatusCreated {
		t.Fatalf("onboard outlet status=%d body=%s", recOutlet.Code, recOutlet.Body.String())
	}
	var outletEnv struct {
		Data superadmin.OutletSummary `json:"data"`
	}
	if err := json.Unmarshal(recOutlet.Body.Bytes(), &outletEnv); err != nil {
		t.Fatalf("decode outlet: %v", err)
	}
	newOutletID := outletEnv.Data.ID

	// Verify Superadmin Overview returns stats & new outlet.
	reqOverview := httptest.NewRequest(http.MethodGet, "/api/v1/superadmin/overview", nil)
	reqOverview.Header.Set("Authorization", "Bearer "+saTokens.AccessToken)
	recOverview := httptest.NewRecorder()
	apiRouter.ServeHTTP(recOverview, reqOverview)
	if recOverview.Code != http.StatusOK {
		t.Fatalf("superadmin overview status=%d body=%s", recOverview.Code, recOverview.Body.String())
	}

	// 2. Login as new Outlet Owner -> verify RBAC blocks non-superadmin on /superadmin (403).
	ownerTokens, err := authSvc.Login(ctx, ownerEmail, "password123")
	if err != nil {
		t.Fatalf("owner login: %v", err)
	}
	reqForbiddenSA := httptest.NewRequest(http.MethodGet, "/api/v1/superadmin/overview", nil)
	reqForbiddenSA.Header.Set("Authorization", "Bearer "+ownerTokens.AccessToken)
	recForbiddenSA := httptest.NewRecorder()
	apiRouter.ServeHTTP(recForbiddenSA, reqForbiddenSA)
	if recForbiddenSA.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for owner hitting /superadmin, got %d", recForbiddenSA.Code)
	}

	// 3. Admin Upload Product Image (valid minimal PNG header).
	var multiBuf bytes.Buffer
	mw := multipart.NewWriter(&multiBuf)
	fw, err := mw.CreateFormFile("file", "dish.png")
	if err != nil {
		t.Fatalf("create multipart field: %v", err)
	}
	// Valid 1x1 PNG bytes.
	minimalPNG := []byte{
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
		0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
		0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
		0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
		0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
		0x44, 0xae, 0x42, 0x60, 0x82,
	}
	if _, err := fw.Write(minimalPNG); err != nil {
		t.Fatalf("write png bytes: %v", err)
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("close multipart writer: %v", err)
	}
	uploadURL := fmt.Sprintf("/api/v1/outlets/%s/admin/uploads/product-image", newOutletID.String())
	reqUp := httptest.NewRequest(http.MethodPost, uploadURL, &multiBuf)
	reqUp.Header.Set("Authorization", "Bearer "+ownerTokens.AccessToken)
	reqUp.Header.Set("Content-Type", mw.FormDataContentType())
	recUp := httptest.NewRecorder()
	apiRouter.ServeHTTP(recUp, reqUp)
	if recUp.Code != http.StatusCreated {
		t.Fatalf("upload image status=%d body=%s", recUp.Code, recUp.Body.String())
	}
	var upEnv struct {
		Data struct {
			URL string `json:"url"`
		} `json:"data"`
	}
	if err := json.Unmarshal(recUp.Body.Bytes(), &upEnv); err != nil {
		t.Fatalf("decode upload: %v", err)
	}
	savedRel := strings.TrimPrefix(upEnv.Data.URL, "/uploads/")
	if _, statErr := os.Stat(filepath.Join(tmpUploadDir, filepath.FromSlash(savedRel))); statErr != nil {
		t.Fatalf("uploaded image not found on disk: %v", statErr)
	}

	// 4. Admin Modifier Group CRUD + Product Creation with Uploaded Image + Attach Modifier Group.
	mgCreated, err := catalogSvc.CreateModifierGroup(ctx, newOutletID, catalog.CreateModifierGroupInput{
		Name:          "Pilihan Sambal",
		SelectionType: "SINGLE",
		MinSelect:     1,
		MaxSelect:     1,
		IsRequired:    true,
		SortOrder:     1,
	})
	if err != nil {
		t.Fatalf("create modifier group: %v", err)
	}
	modCreated, err := catalogSvc.CreateModifier(ctx, newOutletID, mgCreated.ID, catalog.CreateModifierInput{
		Name:          "Sambal Matah",
		PriceDeltaIDR: 3000,
		IsAvailable:   true,
	})
	if err != nil {
		t.Fatalf("create modifier: %v", err)
	}
	cats, err := q.ListCategoriesByOutlet(ctx, newOutletID)
	if err != nil || len(cats) == 0 {
		t.Fatalf("expected starter category, err=%v len=%d", err, len(cats))
	}
	stations, err := q.ListKitchenStationsByOutlet(ctx, newOutletID)
	if err != nil || len(stations) == 0 {
		t.Fatalf("expected starter station, err=%v len=%d", err, len(stations))
	}
	prodCreated, err := catalogSvc.CreateProduct(ctx, newOutletID, catalog.CreateProductInput{
		CategoryID:   cats[0].ID,
		StationID:    &stations[0].ID,
		SKU:          "V11-01",
		Name:         "Gurame Spesial V11",
		ImageWebPURL: upEnv.Data.URL,
		PriceIDR:     75000,
		TrackStock:   true,
		DailyStock:   10,
		IsAvailable:  true,
	})
	if err != nil {
		t.Fatalf("create product: %v", err)
	}
	if err := catalogSvc.SetProductModifierGroups(ctx, newOutletID, prodCreated.ID, []uuid.UUID{mgCreated.ID}); err != nil {
		t.Fatalf("attach modifier group: %v", err)
	}

	// 5. Public Open Bill Table Running Summary across 2 sequential orders on starter table M-01
	// (open an active dynamic table session first, enforcing DYNAMIC_SESSION_QR).
	tableToken := fmt.Sprintf("qr-%s-m01", outletSlug)
	tablesList, err := q.ListDiningTablesByOutlet(ctx, newOutletID)
	if err != nil || len(tablesList) == 0 {
		t.Fatalf("expected starter dining table, err=%v len=%d", err, len(tablesList))
	}
	sessRow, err := q.CreateTableSession(ctx, db.CreateTableSessionParams{
		OutletID:       newOutletID,
		TableID:        tablesList[0].ID,
		SessionToken:   "sess-v11-" + suffix,
		PinCode:        "4821",
		GuestCount:     2,
		OpenedByUserID: &saUser.ID,
	})
	if err != nil {
		t.Fatalf("open table session: %v", err)
	}
	for batch := 1; batch <= 2; batch++ {
		_, ordErr := orderSvc.CreatePublicOrder(ctx, outletSlug, fmt.Sprintf("ob-%s-%d", suffix, batch), order.CreatePublicOrderInput{
			OrderChannel: "QR_DINE_IN",
			SessionToken: sessRow.SessionToken,
			CustomerName: "Tamu Open Bill",
			Items: []order.CheckoutItemInput{
				{
					ProductID:   prodCreated.ID,
					Quantity:    1,
					ModifierIDs: []uuid.UUID{modCreated.ID},
				},
			},
		})
		if ordErr != nil {
			t.Fatalf("open bill batch %d failed: %v", batch, ordErr)
		}
	}

	reqBill := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/public/outlets/%s/table-bill?table_token=%s", outletSlug, tableToken), nil)
	recBill := httptest.NewRecorder()
	apiRouter.ServeHTTP(recBill, reqBill)
	if recBill.Code != http.StatusOK {
		t.Fatalf("table-bill status=%d body=%s", recBill.Code, recBill.Body.String())
	}
	var billEnv struct {
		Data order.PublicTableBillView `json:"data"`
	}
	if err := json.Unmarshal(recBill.Body.Bytes(), &billEnv); err != nil {
		t.Fatalf("decode table-bill: %v", err)
	}
	if !billEnv.Data.HasActiveSession || billEnv.Data.TotalItemsCount != 2 || billEnv.Data.RemainingDueIDR <= 0 {
		t.Fatalf("unexpected open bill summary: %+v", billEnv.Data)
	}

	// 6. Staff Management & Manager RBAC Boundary.
	mgrEmail := fmt.Sprintf("mgr-%s@test.id", suffix)
	mgrCreated, err := staffSvc.Create(ctx, newOutletID, "owner", staff.CreateStaffInput{
		FullName:   "Manager V11",
		Email:      mgrEmail,
		Password:   "password123",
		Role:       "manager",
		ManagerPin: "654321",
	})
	if err != nil {
		t.Fatalf("create manager staff: %v", err)
	}
	if !mgrCreated.HasManagerPin {
		t.Fatalf("expected has_manager_pin=true")
	}
	// Manager must NOT be allowed to create an owner account.
	_, rbacErr := staffSvc.Create(ctx, newOutletID, "manager", staff.CreateStaffInput{
		FullName: "Rogue Owner",
		Email:    fmt.Sprintf("rogue-%s@test.id", suffix),
		Password: "password123",
		Role:     "owner",
	})
	var rbacAppErr *response.AppError
	if !errors.As(rbacErr, &rbacAppErr) || rbacAppErr.Code != "FORBIDDEN" {
		t.Fatalf("expected FORBIDDEN when manager creates owner, got %v", rbacErr)
	}
}

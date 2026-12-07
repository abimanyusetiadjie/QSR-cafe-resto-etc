package kitchen_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/auth"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/kitchen"
	"qsr-o2o/api/internal/modules/order"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/modules/payment"
	"qsr-o2o/api/internal/modules/printing"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/router"
	"qsr-o2o/api/internal/ws"
)

func TestIsValidStatusTransition(t *testing.T) {
	valid := [][2]string{
		{"QUEUED", "COOKING"},
		{"QUEUED", "CANCELLED"},
		{"COOKING", "READY"},
		{"COOKING", "CANCELLED"},
		{"READY", "SERVED"},
	}
	for _, pair := range valid {
		if !kitchen.IsValidStatusTransition(pair[0], pair[1]) {
			t.Fatalf("expected %s -> %s to be valid", pair[0], pair[1])
		}
	}

	invalid := [][2]string{
		{"QUEUED", "READY"},
		{"QUEUED", "SERVED"},
		{"COOKING", "QUEUED"},
		{"COOKING", "SERVED"},
		{"READY", "COOKING"},
		{"SERVED", "READY"},
		{"CANCELLED", "COOKING"},
	}
	for _, pair := range invalid {
		if kitchen.IsValidStatusTransition(pair[0], pair[1]) {
			t.Fatalf("expected %s -> %s to be rejected", pair[0], pair[1])
		}
	}
}

func TestIntegration_KDS_QueueDisplay_And_PrintAgentWS(t *testing.T) {
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		dbURL = os.Getenv("DATABASE_URL")
	}
	if dbURL == "" {
		dbURL = "postgres://qsr_dev:qsr_dev_password_change_me@localhost:5439/qsr_o2o?sslmode=disable"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping KDS integration test: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("skipping KDS integration test (postgres unreachable): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	masterKey := bytes.Repeat([]byte{0x5C}, 32)
	cryptoHelper, err := config.NewCrypto(masterKey)
	if err != nil {
		t.Fatalf("NewCrypto: %v", err)
	}

	cfg := &config.Config{
		AppEnv:              "test",
		JWTAccessSecret:     "kds-integration-access-secret-minimum-32-chars",
		JWTRefreshSecret:    "kds-integration-refresh-secret-minimum-32-chars",
		JWTAccessTTL:        15 * time.Minute,
		JWTRefreshTTL:       24 * time.Hour,
		EncryptionMasterKey: masterKey,
		CORSAllowedOrigins:  []string{"http://localhost:3000"},
	}
	log := logger.New("test")
	q := db.New(pool)
	wsHub := ws.NewHub(log)

	suffix := uuid.NewString()[:8]
	tenantRow, err := q.CreateTenant(ctx, db.CreateTenantParams{
		Name: "KDS Tenant " + suffix, Slug: "kds-tenant-" + suffix, SubscriptionPlan: "PRO", SubscriptionStatus: "ACTIVE", MaxOutlets: 5,
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	outletRow, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID: tenantRow.ID, Name: "KDS Outlet " + suffix, Slug: "kds-outlet-" + suffix, Timezone: "Asia/Jakarta", BrandPrimaryHex: "#18181B",
	})
	if err != nil {
		t.Fatalf("CreateOutlet: %v", err)
	}
	settingsRaw, err := json.Marshal(outlet.DefaultQSRConfig())
	if err != nil {
		t.Fatalf("marshal settings: %v", err)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{OutletID: outletRow.ID, Config: settingsRaw}); err != nil {
		t.Fatalf("UpsertOutletSettings: %v", err)
	}

	midtransKey := "SIM-KDS-Midtrans-" + suffix
	encKey, err := cryptoHelper.Encrypt(midtransKey)
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if _, err := q.UpsertOutletPaymentConfig(ctx, db.UpsertOutletPaymentConfigParams{
		OutletID: outletRow.ID, Provider: "MIDTRANS", IsProduction: false, IsActive: true, EncryptedServerKey: encKey, QrisAcquirer: "gopay",
	}); err != nil {
		t.Fatalf("UpsertOutletPaymentConfig: %v", err)
	}

	stationRow, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: outletRow.ID, Name: "Dapur Utama", Code: "MAIN", SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateKitchenStation: %v", err)
	}

	// Create kitchen staff user for JWT login.
	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.DefaultCost)
	if err != nil {
		t.Fatalf("bcrypt: %v", err)
	}
	kitchenEmail := "chef-" + suffix + "@test.id"
	if _, err := q.CreateUser(ctx, db.CreateUserParams{
		TenantID: &tenantRow.ID, OutletID: &outletRow.ID, AssignedStationID: &stationRow.ID,
		FullName: "Chef Test", Email: kitchenEmail, PasswordHash: string(passHash), Role: "kitchen",
	}); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}

	// Create Print Agent + Cashier Receipt Printer.
	rawAgentKey := "pa_test_" + suffix
	agentKeySum := sha256.Sum256([]byte(rawAgentKey))
	agentRow, err := q.CreatePrintAgent(ctx, db.CreatePrintAgentParams{
		OutletID: outletRow.ID, Name: "Test MiniPC", AgentKeyHash: hex.EncodeToString(agentKeySum[:]),
	})
	if err != nil {
		t.Fatalf("CreatePrintAgent: %v", err)
	}
	if _, err := q.CreatePrinter(ctx, db.CreatePrinterParams{
		OutletID: outletRow.ID, PrintAgentID: &agentRow.ID, Name: "Kasir 80mm", Role: "CASHIER_RECEIPT",
		ConnectionType: "TCP_LAN", ConnectionTarget: "127.0.0.1:9100", PaperWidthMm: 80, Copies: 1, IsActive: true,
	}); err != nil {
		t.Fatalf("CreatePrinter: %v", err)
	}

	// Create catalog item + modifier.
	catRow, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: outletRow.ID, Name: "Mie", SortOrder: 1})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	mgRow, err := q.CreateModifierGroup(ctx, db.CreateModifierGroupParams{
		OutletID: outletRow.ID, Name: "Level Pedas", SelectionType: "SINGLE", MinSelect: 1, MaxSelect: 1, IsRequired: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateModifierGroup: %v", err)
	}
	modRow, err := q.CreateModifier(ctx, db.CreateModifierParams{
		OutletID: outletRow.ID, ModifierGroupID: mgRow.ID, Name: "Level 6", PriceDeltaIdr: 2000, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateModifier: %v", err)
	}
	prodRow, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID: outletRow.ID, CategoryID: catRow.ID, StationID: &stationRow.ID, Sku: "MIE-KDS",
		Name: "Mie Pedas KDS", PriceIdr: 15000, TrackStock: false, DailyStock: 0, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	if err := q.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
		ProductID: prodRow.ID, ModifierGroupID: mgRow.ID, SortOrder: 1,
	}); err != nil {
		t.Fatalf("AttachModifierGroupToProduct: %v", err)
	}

	authSvc := auth.NewService(q, cfg)
	outletSvc := outlet.NewService(q, cryptoHelper)
	catalogSvc := catalog.NewService(q, nil, log)
	printingSvc := printing.NewService(q, wsHub, log)
	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	paymentSvc.SetRealtime(wsHub, printingSvc)
	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, nil, cfg.AppEnv, log)
	orderSvc.SetRealtime(wsHub, printingSvc)
	kitchenSvc := kitchen.NewService(pool, outletSvc, wsHub, log)
	wsHandler := ws.NewHandler(wsHub, q, cfg.JWTAccessSecret, cfg.CORSAllowedOrigins, cfg.AppEnv, printingSvc, log)

	httpHandler := router.New(router.Dependencies{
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
		WSHandler:       wsHandler,
	})

	srv := httptest.NewServer(httpHandler)
	t.Cleanup(srv.Close)

	// 1. Connect Print Agent over real outbound WebSocket.
	wsBase := "ws" + strings.TrimPrefix(srv.URL, "http")
	agentConn, _, err := websocket.Dial(ctx, wsBase+"/ws/print-agent", &websocket.DialOptions{
		HTTPHeader: http.Header{"X-Agent-Key": []string{rawAgentKey}},
	})
	if err != nil {
		t.Fatalf("dial print-agent ws: %v", err)
	}
	defer func() {
		if closeErr := agentConn.Close(websocket.StatusNormalClosure, "done"); closeErr != nil {
			t.Logf("close agent conn: %v", closeErr)
		}
	}()

	// Wait briefly until hub registers the agent online.
	deadline := time.Now().Add(2 * time.Second)
	for !wsHub.IsPrintAgentOnline(outletRow.ID) && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if !wsHub.IsPrintAgentOnline(outletRow.ID) {
		t.Fatalf("expected print agent to be marked ONLINE in ws hub")
	}

	// 2. Login as kitchen user to obtain JWT.
	loginBody, err := json.Marshal(map[string]string{"email": kitchenEmail, "password": "password123"})
	if err != nil {
		t.Fatalf("marshal login: %v", err)
	}
	loginResp, err := http.Post(srv.URL+"/api/v1/auth/login", "application/json", bytes.NewReader(loginBody))
	if err != nil {
		t.Fatalf("login post: %v", err)
	}
	var loginParsed struct {
		Data auth.TokenPair `json:"data"`
	}
	if err := json.NewDecoder(loginResp.Body).Decode(&loginParsed); err != nil {
		t.Fatalf("decode login: %v", err)
	}
	if closeErr := loginResp.Body.Close(); closeErr != nil {
		t.Fatalf("close login body: %v", closeErr)
	}
	jwtToken := loginParsed.Data.AccessToken

	// 2b. Connect KDS WebSocket (Tab 2) and Queue TV WebSocket (Tab 3) BEFORE payment settlement.
	kdsWS, _, err := websocket.Dial(ctx, fmt.Sprintf("%s/ws/kds?outlet_id=%s&token=%s", wsBase, outletRow.ID.String(), jwtToken), nil)
	if err != nil {
		t.Fatalf("dial kds ws: %v", err)
	}
	defer func() {
		if closeErr := kdsWS.Close(websocket.StatusNormalClosure, "done"); closeErr != nil {
			t.Logf("close kds ws: %v", closeErr)
		}
	}()
	// Consume initial PRINT_AGENT_STATUS snapshot frame on KDS WS.
	if _, initFrame, err := kdsWS.Read(ctx); err != nil {
		t.Fatalf("read initial kds ws status: %v", err)
	} else if !strings.Contains(string(initFrame), ws.EventPrintAgentStatus) {
		t.Fatalf("expected initial PRINT_AGENT_STATUS on KDS WS, got %s", string(initFrame))
	}

	queueWS, _, err := websocket.Dial(ctx, fmt.Sprintf("%s/ws/queue?outlet_slug=%s", wsBase, outletRow.Slug), nil)
	if err != nil {
		t.Fatalf("dial queue ws: %v", err)
	}
	defer func() {
		if closeErr := queueWS.Close(websocket.StatusNormalClosure, "done"); closeErr != nil {
			t.Logf("close queue ws: %v", closeErr)
		}
	}()

	// 3. Create public order, connect Customer Order Tracker WS (Tab 1), then settle via Midtrans webhook.
	checkoutPayload, err := json.Marshal(order.CreatePublicOrderInput{
		OrderChannel: "QR_PICKUP",
		CustomerName: "Dewi",
		Items: []order.CheckoutItemInput{
			{ProductID: prodRow.ID, Quantity: 1, ModifierIDs: []uuid.UUID{modRow.ID}, Notes: "Pedas pisah"},
		},
	})
	if err != nil {
		t.Fatalf("marshal checkout: %v", err)
	}
	coReq, err := http.NewRequestWithContext(ctx, http.MethodPost, srv.URL+"/api/v1/public/outlets/"+outletRow.Slug+"/orders", bytes.NewReader(checkoutPayload))
	if err != nil {
		t.Fatalf("new checkout req: %v", err)
	}
	coReq.Header.Set("Content-Type", "application/json")
	coReq.Header.Set("Idempotency-Key", "kds-idem-"+suffix)
	coResp, err := http.DefaultClient.Do(coReq)
	if err != nil {
		t.Fatalf("do checkout: %v", err)
	}
	var coParsed struct {
		Data order.OrderDetailView `json:"data"`
	}
	if err := json.NewDecoder(coResp.Body).Decode(&coParsed); err != nil {
		t.Fatalf("decode checkout: %v", err)
	}
	if closeErr := coResp.Body.Close(); closeErr != nil {
		t.Fatalf("close checkout body: %v", closeErr)
	}

	// Connect Tab 1 Customer Order Tracker WebSocket before payment settles.
	orderWS, _, err := websocket.Dial(ctx, fmt.Sprintf("%s/ws/orders/%s?outlet_slug=%s", wsBase, coParsed.Data.OrderNumber, outletRow.Slug), nil)
	if err != nil {
		t.Fatalf("dial order tracker ws: %v", err)
	}
	defer func() {
		if closeErr := orderWS.Close(websocket.StatusNormalClosure, "done"); closeErr != nil {
			t.Logf("close order ws: %v", closeErr)
		}
	}()

	grossStr := fmt.Sprintf("%d.00", coParsed.Data.GrandTotalIDR)
	sigSum := sha512.Sum512([]byte(coParsed.Data.OrderNumber + "200" + grossStr + midtransKey))
	whBody := fmt.Sprintf(`{"transaction_id":"tx-kds-%s","order_id":"%s","status_code":"200","gross_amount":"%s","transaction_status":"settlement","signature_key":"%s"}`,
		suffix, coParsed.Data.OrderNumber, grossStr, hex.EncodeToString(sigSum[:]))
	whResp, err := http.Post(srv.URL+"/api/v1/webhooks/midtrans/"+outletRow.ID.String(), "application/json", strings.NewReader(whBody))
	if err != nil {
		t.Fatalf("webhook post: %v", err)
	}
	if whResp.StatusCode != http.StatusOK {
		t.Fatalf("webhook status = %d, want 200", whResp.StatusCode)
	}
	if closeErr := whResp.Body.Close(); closeErr != nil {
		t.Fatalf("close wh body: %v", closeErr)
	}

	// 3b. Verify instant real-time WebSocket delivery across Tab 1 (Order), Tab 2 (KDS full card), and Tab 3 (Queue).
	wsCheckCtx, wsCheckCancel := context.WithTimeout(ctx, 2*time.Second)
	defer wsCheckCancel()

	_, orderFrame, err := orderWS.Read(wsCheckCtx)
	if err != nil {
		t.Fatalf("Tab 1 order WS missed ORDER_PAYMENT_PAID: %v", err)
	}
	if !strings.Contains(string(orderFrame), ws.EventOrderPaymentPaid) {
		t.Fatalf("Tab 1 expected ORDER_PAYMENT_PAID, got %s", string(orderFrame))
	}

	_, kdsFrame, err := kdsWS.Read(wsCheckCtx)
	if err != nil {
		t.Fatalf("Tab 2 KDS WS missed KDS_TICKET_CREATED: %v", err)
	}
	var kdsEvt struct {
		Type    string                 `json:"type"`
		Payload kitchen.TicketCardView `json:"payload"`
	}
	if err := json.Unmarshal(kdsFrame, &kdsEvt); err != nil {
		t.Fatalf("unmarshal Tab 2 KDS_TICKET_CREATED: %v", err)
	}
	if kdsEvt.Type != ws.EventKDSTicketCreated || len(kdsEvt.Payload.Items) != 1 || len(kdsEvt.Payload.Items[0].Modifiers) != 1 {
		t.Fatalf("Tab 2 expected full TicketCardView with items+modifiers, got %+v", kdsEvt)
	}

	_, queueFrame, err := queueWS.Read(wsCheckCtx)
	if err != nil {
		t.Fatalf("Tab 3 Queue WS missed KDS_TICKET_CREATED: %v", err)
	}
	if !strings.Contains(string(queueFrame), ws.EventKDSTicketCreated) {
		t.Fatalf("Tab 3 expected KDS_TICKET_CREATED, got %s", string(queueFrame))
	}

	// 4. Print Agent must receive PRINT_JOB_DISPATCH in real time and send PRINT_JOB_ACK.
	readCtx, readCancel := context.WithTimeout(ctx, 3*time.Second)
	defer readCancel()
	_, msgBytes, err := agentConn.Read(readCtx)
	if err != nil {
		t.Fatalf("print agent read dispatch failed: %v", err)
	}
	var dispatchEvt struct {
		Type    string                    `json:"type"`
		Payload printing.DispatchEnvelope `json:"payload"`
	}
	if err := json.Unmarshal(msgBytes, &dispatchEvt); err != nil {
		t.Fatalf("unmarshal dispatch event: %v", err)
	}
	if dispatchEvt.Type != ws.EventPrintJobDispatch {
		t.Fatalf("expected PRINT_JOB_DISPATCH, got %s", dispatchEvt.Type)
	}
	if dispatchEvt.Payload.JobType != "RECEIPT" || dispatchEvt.Payload.PaperWidthMM != 80 {
		t.Fatalf("unexpected print job payload: %+v", dispatchEvt.Payload)
	}

	ackBytes, err := json.Marshal(map[string]string{
		"type":         ws.EventPrintJobAck,
		"print_job_id": dispatchEvt.Payload.PrintJobID.String(),
		"status":       "PRINTED",
	})
	if err != nil {
		t.Fatalf("marshal ack: %v", err)
	}
	if err := agentConn.Write(ctx, websocket.MessageText, ackBytes); err != nil {
		t.Fatalf("write ack: %v", err)
	}

	// 5. Fetch KDS tickets board & verify modifier + note snapshot.
	kdsReq, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/api/v1/outlets/"+outletRow.ID.String()+"/kds/tickets", nil)
	if err != nil {
		t.Fatalf("new kds req: %v", err)
	}
	kdsReq.Header.Set("Authorization", "Bearer "+jwtToken)
	kdsResp, err := http.DefaultClient.Do(kdsReq)
	if err != nil {
		t.Fatalf("do kds req: %v", err)
	}
	var kdsParsed struct {
		Data kitchen.KDSBoardResponse `json:"data"`
	}
	if err := json.NewDecoder(kdsResp.Body).Decode(&kdsParsed); err != nil {
		t.Fatalf("decode kds: %v", err)
	}
	if closeErr := kdsResp.Body.Close(); closeErr != nil {
		t.Fatalf("close kds body: %v", closeErr)
	}
	if len(kdsParsed.Data.Tickets) != 1 {
		t.Fatalf("expected 1 KDS ticket, got %d", len(kdsParsed.Data.Tickets))
	}
	tk := kdsParsed.Data.Tickets[0]
	if len(tk.Items) != 1 || len(tk.Items[0].Modifiers) != 1 || tk.Items[0].Modifiers[0].Name != "Level 6" {
		t.Fatalf("expected modifier 'Level 6' on KDS ticket, got %+v", tk.Items)
	}

	// 6. Illegal transition QUEUED -> SERVED must be rejected with 422.
	patchStatus := func(next string) int {
		b, _ := json.Marshal(map[string]string{"status": next})
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPatch, srv.URL+"/api/v1/outlets/"+outletRow.ID.String()+"/kds/tickets/"+tk.ID.String()+"/status", bytes.NewReader(b))
		if reqErr != nil {
			t.Fatalf("new patch req: %v", reqErr)
		}
		req.Header.Set("Authorization", "Bearer "+jwtToken)
		req.Header.Set("Content-Type", "application/json")
		resp, doErr := http.DefaultClient.Do(req)
		if doErr != nil {
			t.Fatalf("do patch req: %v", doErr)
		}
		if closeErr := resp.Body.Close(); closeErr != nil {
			t.Fatalf("close patch body: %v", closeErr)
		}
		return resp.StatusCode
	}

	if code := patchStatus("SERVED"); code != http.StatusUnprocessableEntity {
		t.Fatalf("illegal QUEUED->SERVED status = %d, want 422", code)
	}
	if code := patchStatus("COOKING"); code != http.StatusOK {
		t.Fatalf("QUEUED->COOKING status = %d, want 200", code)
	}
	// Verify Tab 1 Customer Tracker and Tab 3 Queue TV both receive KDS_TICKET_UPDATED instantly.
	updCtx, updCancel := context.WithTimeout(ctx, 2*time.Second)
	defer updCancel()
	if _, f, err := orderWS.Read(updCtx); err != nil || !strings.Contains(string(f), `"COOKING"`) {
		t.Fatalf("Tab 1 missed real-time COOKING update: err=%v frame=%s", err, string(f))
	}
	if _, f, err := queueWS.Read(updCtx); err != nil || !strings.Contains(string(f), `"COOKING"`) {
		t.Fatalf("Tab 3 missed real-time COOKING update: err=%v frame=%s", err, string(f))
	}
	if code := patchStatus("READY"); code != http.StatusOK {
		t.Fatalf("COOKING->READY status = %d, want 200", code)
	}
	if _, f, err := orderWS.Read(updCtx); err != nil || !strings.Contains(string(f), `"READY"`) {
		t.Fatalf("Tab 1 missed real-time READY update: err=%v frame=%s", err, string(f))
	}
	if _, f, err := queueWS.Read(updCtx); err != nil || !strings.Contains(string(f), `"READY"`) {
		t.Fatalf("Tab 3 missed real-time READY update: err=%v frame=%s", err, string(f))
	}

	// 7. Public Queue Display must now show the order in the "ready" column.
	qResp, err := http.Get(srv.URL + "/api/v1/public/outlets/" + outletRow.Slug + "/queue-display")
	if err != nil {
		t.Fatalf("get queue display: %v", err)
	}
	var qParsed struct {
		Data kitchen.QueueDisplayResponse `json:"data"`
	}
	if err := json.NewDecoder(qResp.Body).Decode(&qParsed); err != nil {
		t.Fatalf("decode queue display: %v", err)
	}
	if closeErr := qResp.Body.Close(); closeErr != nil {
		t.Fatalf("close queue body: %v", closeErr)
	}
	if len(qParsed.Data.Ready) != 1 || len(qParsed.Data.Preparing) != 0 {
		t.Fatalf("expected 1 ready & 0 preparing on queue display, got ready=%d preparing=%d",
			len(qParsed.Data.Ready), len(qParsed.Data.Preparing))
	}

	// 8. Transition READY -> SERVED marks parent order COMPLETED.
	if code := patchStatus("SERVED"); code != http.StatusOK {
		t.Fatalf("READY->SERVED status = %d, want 200", code)
	}
	finalOrder, err := q.GetOrderByIDAndOutlet(ctx, db.GetOrderByIDAndOutletParams{
		OutletID: outletRow.ID,
		ID:       coParsed.Data.ID,
	})
	if err != nil {
		t.Fatalf("GetOrderByIDAndOutlet: %v", err)
	}
	if finalOrder.Status != "COMPLETED" {
		t.Fatalf("final order status = %s, want COMPLETED", finalOrder.Status)
	}
}

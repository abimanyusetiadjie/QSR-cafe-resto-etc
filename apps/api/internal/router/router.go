package router

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	chimw "github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/time/rate"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/middleware"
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
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/ws"
)

// Dependencies wires all HTTP and WebSocket handlers into Chi v5.
type Dependencies struct {
	Config           *config.Config
	Log              *slog.Logger
	DBPool           *pgxpool.Pool
	Redis            *redis.Client
	OutletFinder     db.Querier
	AuthHandler     *auth.Handler
	OutletHandler   *outlet.Handler
	CatalogHandler  *catalog.Handler
	OrderHandler    *order.Handler
	PaymentHandler  *payment.Handler
	KitchenHandler  *kitchen.Handler
	PrintingHandler *printing.Handler
	ShiftHandler     *shift.Handler
	CRMHandler       *crm.Handler
	FoodcourtHandler *foodcourt.Handler
	AnalyticsHandler *analytics.Handler
	WSHandler        *ws.Handler
}

// New builds the Chi v5 HTTP + WebSocket router.
func New(deps Dependencies) http.Handler {
	r := chi.NewRouter()

	r.Use(chimw.RequestID)
	r.Use(chimw.RealIP)
	r.Use(chimw.Recoverer)
	r.Use(middleware.CORS(deps.Config.CORSAllowedOrigins))

	// WebSocket endpoints are mounted OUTSIDE the 30s HTTP timeout middleware.
	if deps.WSHandler != nil {
		r.Route("/ws", func(wsr chi.Router) {
			wsr.Get("/kds", deps.WSHandler.ServeKDS)
			wsr.Get("/queue", deps.WSHandler.ServePublicQueue)
			wsr.Get("/orders/{order_number}", deps.WSHandler.ServeOrderTracker)
			wsr.Get("/print-agent", deps.WSHandler.ServePrintAgent)
		})
	}

	// Standard HTTP REST routes with 30s timeout and structured JSON access logging.
	r.Group(func(hr chi.Router) {
		hr.Use(chimw.Timeout(30 * time.Second))
		hr.Use(middleware.RequestLogger(deps.Log))

		hr.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
			response.JSON(w, r, http.StatusOK, map[string]string{
				"status": "ok",
				"env":    deps.Config.AppEnv,
			})
		})

		hr.Get("/readyz", func(w http.ResponseWriter, r *http.Request) {
			pingCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()

			dbStatus := "skipped"
			if deps.DBPool != nil {
				if err := deps.DBPool.Ping(pingCtx); err != nil {
					response.Error(w, r, deps.Log, response.NewAppError(
						http.StatusServiceUnavailable,
						"SERVICE_UNAVAILABLE",
						"Koneksi PostgreSQL tidak siap.",
						map[string]any{"postgres": "down"},
						err,
					))
					return
				}
				dbStatus = "ok"
			}

			redisStatus := "skipped"
			if deps.Redis != nil {
				if err := deps.Redis.Ping(pingCtx).Err(); err != nil {
					redisStatus = "degraded"
				} else {
					redisStatus = "ok"
				}
			}

			response.JSON(w, r, http.StatusOK, map[string]string{
				"status":   "ready",
				"env":      deps.Config.AppEnv,
				"postgres": dbStatus,
				"redis":    redisStatus,
			})
		})

		loginLimiter := middleware.NewIPRateLimiter(rate.Every(3*time.Second), 20, deps.Log)
		voidLimiter := middleware.NewIPRateLimiter(rate.Every(3*time.Second), 15, deps.Log)
		publicOrderLimiter := middleware.NewIPRateLimiter(rate.Every(time.Second), 30, deps.Log)
		loyaltyLimiter := middleware.NewIPRateLimiter(rate.Every(2*time.Second), 15, deps.Log)

		hr.Route("/api/v1", func(api chi.Router) {
			// Auth routes
			api.Route("/auth", func(ar chi.Router) {
				ar.With(loginLimiter.Middleware).Post("/login", deps.AuthHandler.Login)
				ar.Post("/refresh", deps.AuthHandler.Refresh)
				ar.Group(func(pr chi.Router) {
					pr.Use(middleware.RequireAuth(deps.Config.JWTAccessSecret, deps.Log))
					pr.Post("/logout", deps.AuthHandler.Logout)
					pr.Get("/me", deps.AuthHandler.Me)
				})
			})

			// Public guest customer, Queue TV & WhatsApp Loyalty routes
			api.Route("/public/outlets/{slug}", func(pub chi.Router) {
				pub.Get("/bootstrap", deps.OutletHandler.PublicBootstrap)
				pub.Get("/catalog", deps.CatalogHandler.PublicCatalog)
				pub.With(publicOrderLimiter.Middleware).Post("/orders", deps.OrderHandler.CreatePublicOrder)
				pub.Get("/orders/{order_number}", deps.OrderHandler.GetPublicOrder)
				if deps.KitchenHandler != nil {
					pub.Get("/queue-display", deps.KitchenHandler.PublicQueueDisplay)
				}
				if deps.CRMHandler != nil {
					pub.With(loyaltyLimiter.Middleware).Get("/loyalty", deps.CRMHandler.PublicLoyalty)
				}
				if deps.Config.AppEnv != "production" {
					pub.Post("/orders/{order_number}/dev-simulate-pay", deps.OrderHandler.SimulateDevPay)
				}
			})

			// Payment gateway webhooks
			api.Route("/webhooks", func(wh chi.Router) {
				wh.Post("/midtrans/{outlet_id}", deps.PaymentHandler.MidtransWebhook)
				wh.Post("/xendit/{outlet_id}", deps.PaymentHandler.XenditWebhook)
			})

			// Authenticated, outlet-scoped routes
			api.Route("/outlets/{outlet_id}", func(or chi.Router) {
				or.Use(middleware.RequireAuth(deps.Config.JWTAccessSecret, deps.Log))
				or.Use(middleware.RequireOutletScope(deps.OutletFinder, deps.Log))

				// POS Terminal & Open Bill Management
				or.Route("/pos", func(pos chi.Router) {
					pos.Use(middleware.RequireRoles(deps.Log, "superadmin", "owner", "manager", "cashier"))
					pos.Get("/bootstrap", deps.OutletHandler.POSBootstrap)
					pos.Get("/catalog", deps.CatalogHandler.POSCatalog)

					if deps.ShiftHandler != nil {
						pos.Get("/shifts/active", deps.ShiftHandler.GetActive)
						pos.Post("/shifts/open", deps.ShiftHandler.Open)
						pos.Post("/shifts/{shift_id}/cash-movements", deps.ShiftHandler.AddCashMovement)
						pos.Post("/shifts/{shift_id}/close", deps.ShiftHandler.Close)
					}

					pos.Get("/tables", deps.OrderHandler.ListPOSTables)
					pos.Post("/tables/{table_id}/open-session", deps.OrderHandler.OpenTableSession)
					pos.Post("/table-sessions/{session_id}/move", deps.OrderHandler.MoveTableSession)
					pos.Post("/table-sessions/merge", deps.OrderHandler.MergeTableSessions)

					pos.Get("/orders", deps.OrderHandler.ListActivePOSOrders)
					pos.Post("/orders", deps.OrderHandler.CreatePOSOrder)
					pos.Post("/orders/sync-offline", deps.OrderHandler.SyncOfflineOrders)
					pos.Post("/orders/{order_id}/pay", deps.OrderHandler.PayPOSOrder)
					pos.Post("/orders/{order_id}/split", deps.OrderHandler.SplitPOSOrder)
					pos.With(voidLimiter.Middleware).Post("/orders/{order_id}/void", deps.OrderHandler.VoidPOSOrder)
					pos.Post("/orders/{order_id}/reprint", deps.OrderHandler.ReprintPOSOrder)
				})

				// KDS & Queue TV
				if deps.KitchenHandler != nil {
					or.Route("/kds", func(kds chi.Router) {
						kds.Use(middleware.RequireRoles(deps.Log, "superadmin", "owner", "manager", "cashier", "kitchen"))
						kds.Get("/tickets", deps.KitchenHandler.ListTickets)
						kds.Patch("/tickets/{ticket_id}/status", deps.KitchenHandler.UpdateTicketStatus)
						kds.Get("/queue-display", deps.KitchenHandler.QueueDisplay)
					})
				}

				// Back-Office Admin
				or.Route("/admin", func(adm chi.Router) {
					adm.Use(middleware.RequireRoles(deps.Log, "superadmin", "owner", "manager"))
					adm.Get("/settings", deps.OutletHandler.GetSettings)
					adm.Put("/settings", deps.OutletHandler.UpdateSettings)
					adm.Get("/payment-configs", deps.OutletHandler.ListPaymentConfigs)
					adm.Put("/payment-configs", deps.OutletHandler.UpsertPaymentConfig)
					adm.Get("/stations", deps.OutletHandler.ListStations)
					adm.Post("/stations", deps.OutletHandler.CreateStation)
					adm.Get("/tables", deps.OutletHandler.ListTables)
					adm.Post("/tables", deps.OutletHandler.CreateTable)

					adm.Post("/categories", deps.CatalogHandler.CreateCategory)
					adm.Post("/products", deps.CatalogHandler.CreateProduct)
					adm.Put("/products/{product_id}", deps.CatalogHandler.UpdateProduct)
					adm.Delete("/products/{product_id}", deps.CatalogHandler.DeleteProduct)
					adm.Patch("/products/{product_id}/stock", deps.CatalogHandler.UpdateProductStock)

					if deps.FoodcourtHandler != nil {
						adm.Get("/vendors", deps.FoodcourtHandler.ListVendors)
						adm.Post("/vendors", deps.FoodcourtHandler.CreateVendor)
						adm.Put("/vendors/{vendor_id}", deps.FoodcourtHandler.UpdateVendor)
						adm.Get("/reports/foodcourt-ledger", deps.FoodcourtHandler.LedgerReport)
						adm.Post("/reports/foodcourt-ledger/settle", deps.FoodcourtHandler.SettleLedgers)
					}
					if deps.AnalyticsHandler != nil {
						adm.Get("/reports/sales", deps.AnalyticsHandler.SalesReport)
					}
					if deps.PrintingHandler != nil {
						adm.Get("/print-agents", deps.PrintingHandler.ListAgents)
						adm.Post("/print-agents", deps.PrintingHandler.CreateAgent)
						adm.Get("/printers", deps.PrintingHandler.ListPrinters)
						adm.Post("/printers", deps.PrintingHandler.CreatePrinter)
						adm.Post("/printers/{printer_id}/test", deps.PrintingHandler.TestPrint)
					}
					if deps.CRMHandler != nil {
						adm.Get("/waha-config", deps.CRMHandler.GetWahaConfig)
						adm.Put("/waha-config", deps.CRMHandler.UpsertWahaConfig)
						adm.Post("/waha/test", deps.CRMHandler.TestWaha)
					}
					if deps.ShiftHandler != nil {
						adm.Get("/reports/shifts", deps.ShiftHandler.ListReport)
					}
					adm.Get("/reports/voids", deps.OrderHandler.ListVoidAudits)
				})
			})
		})
	})

	return r
}

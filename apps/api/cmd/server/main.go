package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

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
	"qsr-o2o/api/internal/modules/promo"
	"qsr-o2o/api/internal/modules/shift"
	"qsr-o2o/api/internal/modules/staff"
	"qsr-o2o/api/internal/modules/superadmin"
	"qsr-o2o/api/internal/pkg/logger"
	"qsr-o2o/api/internal/router"
	"qsr-o2o/api/internal/ws"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		slog.New(slog.NewJSONHandler(os.Stderr, nil)).Error("failed to load config", "err", err)
		os.Exit(1)
	}

	log := logger.New(cfg.AppEnv)
	slog.SetDefault(log)

	cryptoHelper, err := config.NewCrypto(cfg.EncryptionMasterKey)
	if err != nil {
		log.Error("failed to initialize AES-256-GCM crypto", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		log.Error("failed to parse database url", "err", err)
		os.Exit(1)
	}
	poolCfg.MaxConns = 30
	poolCfg.MinConns = 5
	poolCfg.MaxConnLifetime = 30 * time.Minute
	poolCfg.MaxConnIdleTime = 5 * time.Minute
	poolCfg.HealthCheckPeriod = 1 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		log.Error("failed to create pgx pool", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		log.Error("failed to ping postgresql", "err", err)
		os.Exit(1)
	}

	rdb := redis.NewClient(&redis.Options{
		Addr:     cfg.RedisAddr,
		Password: cfg.RedisPassword,
	})
	defer func() {
		if closeErr := rdb.Close(); closeErr != nil {
			log.Warn("failed to close redis client", "err", closeErr)
		}
	}()

	if err := rdb.Ping(ctx).Err(); err != nil {
		log.Warn("redis ping failed at startup; catalog cache will fall back to postgresql", "err", err)
	}

	asynqClient := asynq.NewClient(asynq.RedisClientOpt{
		Addr:     cfg.RedisAddr,
		Password: cfg.RedisPassword,
	})
	defer func() {
		if closeErr := asynqClient.Close(); closeErr != nil {
			log.Warn("failed to close asynq client", "err", closeErr)
		}
	}()

	queries := db.New(pool)
	wsHub := ws.NewHub(log)

	authSvc := auth.NewService(queries, cfg)
	outletSvc := outlet.NewService(queries, cryptoHelper)
	catalogSvc := catalog.NewService(queries, rdb, log)
	catalogSvc.SetHub(wsHub)
	printingSvc := printing.NewService(queries, wsHub, log)
	crmSvc := crm.NewService(queries, cryptoHelper, asynqClient, log)
	shiftSvc := shift.NewService(pool, log)
	shiftSvc.SetPrinting(printingSvc)
	foodcourtSvc := foodcourt.NewService(queries, log)
	foodcourtSvc.SetCacheInvalidator(catalogSvc)
	analyticsSvc := analytics.NewService(queries, log)
	promoSvc := promo.NewService(queries, log)
	staffSvc := staff.NewService(queries, log)
	superadminSvc := superadmin.NewService(pool, log)
	catalogHandler := catalog.NewHandler(catalogSvc, log)
	catalogHandler.SetUploadDir(cfg.UploadDir)

	paymentSvc := payment.NewService(pool, cryptoHelper, cfg.AppEnv, log)
	paymentSvc.SetRealtime(wsHub, printingSvc)
	paymentSvc.SetCRM(crmSvc)

	orderSvc := order.NewService(pool, outletSvc, catalogSvc, paymentSvc, asynqClient, cfg.AppEnv, log)
	orderSvc.SetRealtime(wsHub, printingSvc)
	orderSvc.SetCRM(crmSvc)
	orderSvc.SetPromo(promoSvc)

	kitchenSvc := kitchen.NewService(pool, outletSvc, wsHub, log)
	wsHandler := ws.NewHandler(wsHub, queries, cfg.JWTAccessSecret, cfg.CORSAllowedOrigins, cfg.AppEnv, printingSvc, log)

	httpHandler := router.New(router.Dependencies{
		Config:           cfg,
		Log:              log,
		DBPool:           pool,
		Redis:            rdb,
		OutletFinder:     queries,
		AuthHandler:     auth.NewHandler(authSvc, log),
		OutletHandler:     outlet.NewHandler(outletSvc, log),
		CatalogHandler:    catalogHandler,
		OrderHandler:      order.NewHandler(orderSvc, log),
		PaymentHandler:    payment.NewHandler(paymentSvc, log),
		KitchenHandler:    kitchen.NewHandler(kitchenSvc, log),
		PrintingHandler:   printing.NewHandler(printingSvc, log),
		PromoHandler:      promo.NewHandler(promoSvc, log),
		ShiftHandler:      shift.NewHandler(shiftSvc, log),
		CRMHandler:        crm.NewHandler(crmSvc, log),
		FoodcourtHandler:  foodcourt.NewHandler(foodcourtSvc, log),
		AnalyticsHandler:  analytics.NewHandler(analyticsSvc, log),
		StaffHandler:      staff.NewHandler(staffSvc, log),
		SuperadminHandler: superadmin.NewHandler(superadminSvc, log),
		WSHandler:         wsHandler,
	})

	srv := &http.Server{
		Addr:              ":" + cfg.APIPort,
		Handler:           httpHandler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       0,
		WriteTimeout:      0,
		IdleTimeout:       120 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		log.Info("qsr api server listening", "addr", srv.Addr, "env", cfg.AppEnv)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case <-ctx.Done():
		log.Info("shutdown signal received")
	case err := <-errCh:
		if err != nil {
			log.Error("http server error", "err", err)
			os.Exit(1)
		}
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Error("graceful shutdown failed", "err", err)
		os.Exit(1)
	}
	log.Info("qsr api server stopped cleanly")
}

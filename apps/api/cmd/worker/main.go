package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/catalog"
	"qsr-o2o/api/internal/modules/crm"
	"qsr-o2o/api/internal/modules/order"
	"qsr-o2o/api/internal/pkg/logger"
)

const taskTypeMaintenanceCleanup = "maintenance:cleanup_expired"

func main() {
	cfg, err := config.Load()
	if err != nil {
		slog.New(slog.NewJSONHandler(os.Stderr, nil)).Error("worker failed to load config", "err", err)
		os.Exit(1)
	}

	log := logger.New(cfg.AppEnv)
	slog.SetDefault(log)

	cryptoHelper, err := config.NewCrypto(cfg.EncryptionMasterKey)
	if err != nil {
		log.Error("worker crypto init failed", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		log.Error("worker failed to parse database url", "err", err)
		os.Exit(1)
	}
	poolCfg.MaxConns = 10
	poolCfg.MinConns = 2
	poolCfg.MaxConnLifetime = 30 * time.Minute
	poolCfg.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		log.Error("worker failed to create pgx pool", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	rdb := redis.NewClient(&redis.Options{
		Addr:     cfg.RedisAddr,
		Password: cfg.RedisPassword,
	})
	defer func() {
		if closeErr := rdb.Close(); closeErr != nil {
			log.Warn("worker failed to close redis client", "err", closeErr)
		}
	}()

	queries := db.New(pool)
	catalogSvc := catalog.NewService(queries, rdb, log)
	expireHandler := order.NewExpireQRISHandler(pool, catalogSvc, log)
	crmSvc := crm.NewService(queries, cryptoHelper, nil, log)
	wahaHandler := crm.NewWahaReceiptHandler(crmSvc, log)

	redisOpt := asynq.RedisClientOpt{
		Addr:     cfg.RedisAddr,
		Password: cfg.RedisPassword,
	}

	srv := asynq.NewServer(
		redisOpt,
		asynq.Config{
			Concurrency: 10,
			Queues: map[string]int{
				"critical": 6,
				"default":  3,
				"low":      1,
			},
		},
	)

	mux := asynq.NewServeMux()
	mux.Handle(order.TaskTypeExpireQRIS, expireHandler)
	mux.Handle(crm.TaskTypeSendWahaReceipt, wahaHandler)
	mux.HandleFunc(taskTypeMaintenanceCleanup, func(taskCtx context.Context, _ *asynq.Task) error {
		purgedKeys, err := queries.PurgeExpiredIdempotencyKeys(taskCtx)
		if err != nil {
			return fmt.Errorf("maintenance.cleanup: purge idempotency_keys: %w", err)
		}
		purgedTokens, err := queries.PurgeExpiredRefreshTokens(taskCtx)
		if err != nil {
			return fmt.Errorf("maintenance.cleanup: purge refresh_tokens: %w", err)
		}
		log.Info("periodic maintenance cleanup completed",
			"purged_idempotency_keys", purgedKeys,
			"purged_refresh_tokens", purgedTokens,
		)
		return nil
	})

	loc, locErr := time.LoadLocation("Asia/Jakarta")
	if locErr != nil {
		loc = time.FixedZone("WIB", 7*3600)
	}
	scheduler := asynq.NewScheduler(redisOpt, &asynq.SchedulerOpts{Location: loc})
	if _, err := scheduler.Register("@every 6h", asynq.NewTask(taskTypeMaintenanceCleanup, nil), asynq.Queue("low")); err != nil {
		log.Warn("failed registering periodic cleanup task", "err", err)
	}

	go func() {
		if err := scheduler.Run(); err != nil {
			log.Warn("asynq scheduler stopped", "err", err)
		}
	}()

	go func() {
		<-ctx.Done()
		log.Info("asynq worker shutting down")
		scheduler.Shutdown()
		srv.Shutdown()
	}()

	log.Info("qsr asynq worker started with periodic maintenance scheduler", "redis", cfg.RedisAddr)
	if err := srv.Run(mux); err != nil {
		log.Error("asynq worker exited with error", "err", err)
		os.Exit(1)
	}
}

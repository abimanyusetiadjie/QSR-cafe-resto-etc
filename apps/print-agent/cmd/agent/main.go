package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"
	"github.com/joho/godotenv"

	"qsr-o2o/print-agent/internal/escpos"
	"qsr-o2o/print-agent/internal/queue"
)

const (
	agentVersion     = "1.0.0"
	maxPrintAttempts = 5
)

type wsEnvelope struct {
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload"`
}

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(log)

	for _, candidate := range []string{".env", "../../.env"} {
		if _, statErr := os.Stat(candidate); statErr == nil {
			if err := godotenv.Load(candidate); err != nil {
				log.Error("failed reading env file", "path", candidate, "err", err)
				os.Exit(1)
			}
			break
		}
	}

	wsURL := strings.TrimSpace(os.Getenv("PRINT_AGENT_WS_URL"))
	if wsURL == "" {
		wsURL = "ws://localhost:8080/ws/print-agent"
	}
	agentKey := strings.TrimSpace(os.Getenv("PRINT_AGENT_KEY"))
	if agentKey == "" {
		log.Error("PRINT_AGENT_KEY is required")
		os.Exit(1)
	}
	dryRun := strings.EqualFold(strings.TrimSpace(os.Getenv("PRINT_AGENT_DRY_RUN")), "true")
	statePath := strings.TrimSpace(os.Getenv("PRINT_AGENT_STATE_FILE"))
	if statePath == "" {
		statePath = filepath.Join("data", "print-agent-state.json")
	}

	store, err := queue.Open(statePath)
	if err != nil {
		log.Error("failed opening local retry queue", "path", statePath, "err", err)
		os.Exit(1)
	}
	dispatcher := escpos.NewDispatcher(dryRun, 5*time.Second, log)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	startedAt := time.Now()
	backoff := 1 * time.Second
	const maxBackoff = 30 * time.Second

	log.Info("qsr local print agent starting",
		"version", agentVersion,
		"ws_url", wsURL,
		"dry_run", dryRun,
		"state_file", statePath,
	)

	for {
		if ctx.Err() != nil {
			log.Info("print agent shutting down cleanly")
			return
		}

		connErr := runSession(ctx, wsURL, agentKey, startedAt, store, dispatcher, log)
		if ctx.Err() != nil {
			log.Info("print agent stopped")
			return
		}

		log.Warn("wss connection ended; reconnecting with backoff",
			"backoff_sec", int(backoff.Seconds()),
			"err", connErr,
		)

		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff *= 2
		if backoff > maxBackoff {
			backoff = maxBackoff
		}
	}
}

func runSession(
	ctx context.Context,
	wsURL string,
	agentKey string,
	startedAt time.Time,
	store *queue.Store,
	dispatcher *escpos.Dispatcher,
	log *slog.Logger,
) error {
	dialCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(dialCtx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{
			"X-Agent-Key":     []string{agentKey},
			"X-Agent-Version": []string{agentVersion},
		},
	})
	if err != nil {
		return fmt.Errorf("agent.runSession: dial %s: %w", wsURL, err)
	}
	defer func() {
		if closeErr := conn.CloseNow(); closeErr != nil {
			log.Debug("agent.runSession: close conn", "err", closeErr)
		}
	}()

	log.Info("connected to cloud backend via outbound WSS", "ws_url", wsURL)

	var writeMu sync.Mutex
	sendJSON := func(payload any) error {
		raw, mErr := json.Marshal(payload)
		if mErr != nil {
			return fmt.Errorf("marshal outgoing ws message: %w", mErr)
		}
		writeMu.Lock()
		defer writeMu.Unlock()
		wCtx, wCancel := context.WithTimeout(ctx, 10*time.Second)
		defer wCancel()
		if wErr := conn.Write(wCtx, websocket.MessageText, raw); wErr != nil {
			return fmt.Errorf("write outgoing ws message: %w", wErr)
		}
		return nil
	}

	executeJob := func(job queue.Job) {
		if store.IsAlreadyPrinted(job.PrintJobID) {
			if ackErr := sendJSON(map[string]string{
				"type":         "PRINT_JOB_ACK",
				"print_job_id": job.PrintJobID,
				"status":       "PRINTED",
				"error":        "",
			}); ackErr != nil {
				log.Warn("failed sending duplicate-skip ACK", "job_id", job.PrintJobID, "err", ackErr)
			}
			return
		}

		rawESC, preview := escpos.FormatDocument(job.JobType, job.PaperWidthMM, job.Document)
		printErr := dispatcher.Send(ctx, escpos.PrinterTarget{
			Name:             job.PrinterName,
			ConnectionType:   job.ConnectionType,
			ConnectionTarget: job.ConnectionTarget,
		}, rawESC, preview, job.Copies)

		if printErr != nil {
			log.Error("failed printing job", "job_id", job.PrintJobID, "printer", job.PrinterName, "err", printErr)
			exhausted, recErr := store.RecordFailure(job.PrintJobID, printErr.Error(), maxPrintAttempts)
			if recErr != nil {
				log.Error("failed recording local queue failure", "job_id", job.PrintJobID, "err", recErr)
			}
			if exhausted {
				if ackErr := sendJSON(map[string]string{
					"type":         "PRINT_JOB_ACK",
					"print_job_id": job.PrintJobID,
					"status":       "FAILED",
					"error":        printErr.Error(),
				}); ackErr != nil {
					log.Warn("failed sending FAILED ACK", "job_id", job.PrintJobID, "err", ackErr)
				}
			}
			return
		}

		if err := store.MarkPrinted(job.PrintJobID); err != nil {
			log.Error("failed marking job printed locally", "job_id", job.PrintJobID, "err", err)
		}
		if ackErr := sendJSON(map[string]string{
			"type":         "PRINT_JOB_ACK",
			"print_job_id": job.PrintJobID,
			"status":       "PRINTED",
			"error":        "",
		}); ackErr != nil {
			log.Warn("failed sending PRINTED ACK", "job_id", job.PrintJobID, "err", ackErr)
		} else {
			log.Info("print job completed", "job_id", job.PrintJobID, "type", job.JobType, "printer", job.PrinterName)
		}
	}

	sessionCtx, sessionCancel := context.WithCancel(ctx)
	defer sessionCancel()

	// Heartbeat every 15 seconds + periodic retry of locally queued jobs.
	go func() {
		hbTicker := time.NewTicker(15 * time.Second)
		retryTicker := time.NewTicker(10 * time.Second)
		defer hbTicker.Stop()
		defer retryTicker.Stop()

		for {
			select {
			case <-sessionCtx.Done():
				return
			case <-hbTicker.C:
				if err := sendJSON(map[string]any{
					"type":        "AGENT_HEARTBEAT",
					"app_version": agentVersion,
					"uptime_sec":  int64(time.Since(startedAt).Seconds()),
				}); err != nil {
					log.Warn("heartbeat send failed", "err", err)
					sessionCancel()
					return
				}
			case <-retryTicker.C:
				for _, pendingJob := range store.PendingJobs() {
					go executeJob(pendingJob)
				}
			}
		}
	}()

	for {
		_, data, readErr := conn.Read(sessionCtx)
		if readErr != nil {
			return fmt.Errorf("agent.runSession: read frame: %w", readErr)
		}
		var env wsEnvelope
		if err := json.Unmarshal(data, &env); err != nil {
			log.Warn("ignoring invalid JSON frame from cloud", "err", err)
			continue
		}
		if env.Type == "PRINT_JOB_DISPATCH" {
			var job queue.Job
			if err := json.Unmarshal(env.Payload, &job); err != nil {
				log.Warn("failed decoding PRINT_JOB_DISPATCH payload", "err", err)
				continue
			}
			enqueued, err := store.Enqueue(job)
			if err != nil {
				log.Error("failed enqueueing job locally", "job_id", job.PrintJobID, "err", err)
				continue
			}
			if !enqueued {
				// Already printed previously; ack immediately so server stops re-dispatching.
				go executeJob(job)
				continue
			}
			go executeJob(job)
		}
	}
}

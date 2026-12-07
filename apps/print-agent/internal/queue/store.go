package queue

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"qsr-o2o/print-agent/internal/escpos"
)

// Job mirrors the PRINT_JOB_DISPATCH payload received from the cloud API.
type Job struct {
	PrintJobID       string          `json:"print_job_id"`
	JobType          string          `json:"job_type"`
	PrinterName      string          `json:"printer_name"`
	ConnectionType   string          `json:"connection_type"`
	ConnectionTarget string          `json:"connection_target"`
	PaperWidthMM     int16           `json:"paper_width_mm"`
	Copies           int16           `json:"copies"`
	Document         escpos.Document `json:"document"`
	Attempts         int             `json:"attempts"`
	LastError        string          `json:"last_error,omitempty"`
	EnqueuedAt       time.Time       `json:"enqueued_at"`
}

type persistedState struct {
	PrintedIDs map[string]time.Time `json:"printed_ids"`
	Pending    map[string]Job       `json:"pending"`
}

// Store provides crash-safe local deduplication and retry queueing using atomic JSON writes
// so the print-agent remains 100% pure Go (CGO_ENABLED=0) across Windows, Linux, and ARM64.
type Store struct {
	path  string
	mu    sync.Mutex
	state persistedState
}

// Open loads or initializes the local state file at path.
func Open(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("queue.Open: mkdir: %w", err)
	}
	s := &Store{
		path: path,
		state: persistedState{
			PrintedIDs: make(map[string]time.Time),
			Pending:    make(map[string]Job),
		},
	}

	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return s, nil
		}
		return nil, fmt.Errorf("queue.Open: read state file: %w", err)
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &s.state); err != nil {
			return nil, fmt.Errorf("queue.Open: unmarshal state file: %w", err)
		}
		if s.state.PrintedIDs == nil {
			s.state.PrintedIDs = make(map[string]time.Time)
		}
		if s.state.Pending == nil {
			s.state.Pending = make(map[string]Job)
		}
	}
	return s, nil
}

// IsAlreadyPrinted returns true if printJobID was already successfully printed locally.
func (s *Store) IsAlreadyPrinted(printJobID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.state.PrintedIDs[printJobID]
	return ok
}

// Enqueue saves a job into the local pending retry queue unless it was already printed.
// Returns false if skipped as duplicate.
func (s *Store) Enqueue(job Job) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, done := s.state.PrintedIDs[job.PrintJobID]; done {
		return false, nil
	}
	if _, queued := s.state.Pending[job.PrintJobID]; !queued {
		if job.EnqueuedAt.IsZero() {
			job.EnqueuedAt = time.Now().UTC()
		}
		s.state.Pending[job.PrintJobID] = job
		if err := s.flushLocked(); err != nil {
			return false, fmt.Errorf("queue.Enqueue: flush: %w", err)
		}
	}
	return true, nil
}

// MarkPrinted records printJobID as printed, removes it from pending, and prunes old entries (>7 days).
func (s *Store) MarkPrinted(printJobID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().UTC()
	s.state.PrintedIDs[printJobID] = now
	delete(s.state.Pending, printJobID)

	cutoff := now.Add(-7 * 24 * time.Hour)
	for id, ts := range s.state.PrintedIDs {
		if ts.Before(cutoff) {
			delete(s.state.PrintedIDs, id)
		}
	}
	if err := s.flushLocked(); err != nil {
		return fmt.Errorf("queue.MarkPrinted: flush: %w", err)
	}
	return nil
}

// RecordFailure increments attempt counter for a job; drops from pending after maxAttempts.
func (s *Store) RecordFailure(printJobID, errMsg string, maxAttempts int) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	job, ok := s.state.Pending[printJobID]
	if !ok {
		return false, nil
	}
	job.Attempts++
	job.LastError = errMsg
	exhausted := job.Attempts >= maxAttempts
	if exhausted {
		delete(s.state.Pending, printJobID)
	} else {
		s.state.Pending[printJobID] = job
	}
	if err := s.flushLocked(); err != nil {
		return exhausted, fmt.Errorf("queue.RecordFailure: flush: %w", err)
	}
	return exhausted, nil
}

// PendingJobs returns a snapshot of all locally queued jobs awaiting retry.
func (s *Store) PendingJobs() []Job {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Job, 0, len(s.state.Pending))
	for _, j := range s.state.Pending {
		out = append(out, j)
	}
	return out
}

func (s *Store) flushLocked() error {
	raw, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal state: %w", err)
	}
	dir := filepath.Dir(s.path)
	tmp, err := os.CreateTemp(dir, "queue-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(raw); err != nil {
		if closeErr := tmp.Close(); closeErr != nil {
			return fmt.Errorf("write temp: %w (close: %v)", err, closeErr)
		}
		return fmt.Errorf("write temp: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close temp: %w", err)
	}
	if err := os.Rename(tmpName, s.path); err != nil {
		return fmt.Errorf("rename temp to state: %w", err)
	}
	return nil
}

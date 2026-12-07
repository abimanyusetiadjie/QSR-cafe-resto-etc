package queue

import (
	"path/filepath"
	"testing"
)

func TestStore_DeduplicationAndPersistence(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "state.json")

	s, err := Open(statePath)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	job := Job{
		PrintJobID:       "job-001",
		JobType:          "RECEIPT",
		PrinterName:      "Kasir 80mm",
		ConnectionType:   "TCP_LAN",
		ConnectionTarget: "127.0.0.1:9100",
		PaperWidthMM:     80,
		Copies:           1,
	}

	enqueued, err := s.Enqueue(job)
	if err != nil || !enqueued {
		t.Fatalf("first Enqueue = (%v, %v), want (true, nil)", enqueued, err)
	}
	if len(s.PendingJobs()) != 1 {
		t.Fatalf("expected 1 pending job, got %d", len(s.PendingJobs()))
	}

	if err := s.MarkPrinted("job-001"); err != nil {
		t.Fatalf("MarkPrinted: %v", err)
	}
	if len(s.PendingJobs()) != 0 {
		t.Fatalf("expected 0 pending jobs after MarkPrinted")
	}

	// Re-open from disk to prove persistence across daemon restarts.
	reopened, err := Open(statePath)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	if !reopened.IsAlreadyPrinted("job-001") {
		t.Fatalf("expected job-001 to remain marked printed after restart")
	}
	dupEnqueued, err := reopened.Enqueue(job)
	if err != nil || dupEnqueued {
		t.Fatalf("duplicate Enqueue = (%v, %v), want (false, nil)", dupEnqueued, err)
	}
}

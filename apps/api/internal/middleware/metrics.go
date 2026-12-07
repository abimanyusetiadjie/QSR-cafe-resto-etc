package middleware

import (
	"fmt"
	"net/http"
	"runtime"
	"sync/atomic"
	"time"
)

// MetricsCollector tracks lightweight lock-free HTTP & runtime telemetry in Prometheus exposition format.
type MetricsCollector struct {
	startedAt         time.Time
	requestsTotal     atomic.Int64
	requests2xx       atomic.Int64
	requests4xx       atomic.Int64
	requests5xx       atomic.Int64
	inFlightRequests  atomic.Int64
	totalDurationUsec atomic.Int64
}

// NewMetricsCollector creates a new Prometheus-compatible MetricsCollector.
func NewMetricsCollector() *MetricsCollector {
	return &MetricsCollector{startedAt: time.Now()}
}

type statusCaptureWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusCaptureWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

// Middleware instruments every HTTP request with latency and status buckets.
func (m *MetricsCollector) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		m.inFlightRequests.Add(1)
		defer m.inFlightRequests.Add(-1)

		sw := &statusCaptureWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)

		m.requestsTotal.Add(1)
		m.totalDurationUsec.Add(time.Since(start).Microseconds())
		switch {
		case sw.status >= 500:
			m.requests5xx.Add(1)
		case sw.status >= 400:
			m.requests4xx.Add(1)
		default:
			m.requests2xx.Add(1)
		}
	})
}

// Handler serves Prometheus text exposition format at GET /metrics.
func (m *MetricsCollector) Handler(w http.ResponseWriter, _ *http.Request) {
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	w.WriteHeader(http.StatusOK)

	uptimeSec := int64(time.Since(m.startedAt).Seconds())
	if _, err := fmt.Fprintf(w,
		"# HELP qsr_api_uptime_seconds API process uptime in seconds\n"+
			"# TYPE qsr_api_uptime_seconds gauge\n"+
			"qsr_api_uptime_seconds %d\n"+
			"# HELP qsr_http_requests_total Total HTTP requests processed\n"+
			"# TYPE qsr_http_requests_total counter\n"+
			"qsr_http_requests_total %d\n"+
			"qsr_http_requests_status_total{class=\"2xx\"} %d\n"+
			"qsr_http_requests_status_total{class=\"4xx\"} %d\n"+
			"qsr_http_requests_status_total{class=\"5xx\"} %d\n"+
			"# HELP qsr_http_requests_in_flight Current in-flight HTTP requests\n"+
			"# TYPE qsr_http_requests_in_flight gauge\n"+
			"qsr_http_requests_in_flight %d\n"+
			"# HELP qsr_http_request_duration_microseconds_total Cumulative request duration\n"+
			"# TYPE qsr_http_request_duration_microseconds_total counter\n"+
			"qsr_http_request_duration_microseconds_total %d\n"+
			"# HELP qsr_go_goroutines Current number of goroutines\n"+
			"# TYPE qsr_go_goroutines gauge\n"+
			"qsr_go_goroutines %d\n"+
			"# HELP qsr_go_mem_alloc_bytes Current allocated heap bytes\n"+
			"# TYPE qsr_go_mem_alloc_bytes gauge\n"+
			"qsr_go_mem_alloc_bytes %d\n",
		uptimeSec,
		m.requestsTotal.Load(),
		m.requests2xx.Load(),
		m.requests4xx.Load(),
		m.requests5xx.Load(),
		m.inFlightRequests.Load(),
		m.totalDurationUsec.Load(),
		runtime.NumGoroutine(),
		mem.Alloc,
	); err != nil {
		return
	}
}

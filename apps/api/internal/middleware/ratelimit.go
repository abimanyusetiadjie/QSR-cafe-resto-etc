package middleware

import (
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"qsr-o2o/api/internal/pkg/response"
)

type visitorLimiter struct {
	limiter  *rate.Limiter
	lastSeen time.Time
}

// IPRateLimiter enforces per-client-IP token-bucket rate limits with automatic stale cleanup.
type IPRateLimiter struct {
	mu       sync.Mutex
	visitors map[string]*visitorLimiter
	r        rate.Limit
	burst    int
	log      *slog.Logger
}

// NewIPRateLimiter constructs a rate limiter with rate r and burst size,
// pruning inactive IP entries every 5 minutes to prevent unbounded memory growth.
func NewIPRateLimiter(r rate.Limit, burst int, log *slog.Logger) *IPRateLimiter {
	rl := &IPRateLimiter{
		visitors: make(map[string]*visitorLimiter),
		r:        r,
		burst:    burst,
		log:      log,
	}
	go rl.cleanupLoop()
	return rl
}

func (rl *IPRateLimiter) cleanupLoop() {
	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		cutoff := time.Now().Add(-15 * time.Minute)
		rl.mu.Lock()
		for ip, v := range rl.visitors {
			if v.lastSeen.Before(cutoff) {
				delete(rl.visitors, ip)
			}
		}
		rl.mu.Unlock()
	}
}

func (rl *IPRateLimiter) allow(ip string) bool {
	now := time.Now()
	rl.mu.Lock()
	defer rl.mu.Unlock()
	v, exists := rl.visitors[ip]
	if !exists {
		v = &visitorLimiter{
			limiter:  rate.NewLimiter(rl.r, rl.burst),
			lastSeen: now,
		}
		rl.visitors[ip] = v
	} else {
		v.lastSeen = now
	}
	return v.limiter.Allow()
}

// Middleware returns a Chi-compatible HTTP middleware that rejects excess traffic with 429 RATE_LIMITED.
func (rl *IPRateLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := ExtractClientIP(r)
		if !rl.allow(ip) {
			w.Header().Set("Retry-After", "60")
			response.Error(w, r, rl.log, response.NewAppError(
				http.StatusTooManyRequests,
				"RATE_LIMITED",
				"Terlalu banyak permintaan. Silakan coba lagi beberapa saat lagi.",
				nil,
				nil,
			))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ExtractClientIP determines the caller IP address respecting reverse-proxy headers.
func ExtractClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		parts := strings.Split(xff, ",")
		if len(parts) > 0 {
			first := strings.TrimSpace(parts[0])
			if first != "" {
				return first
			}
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}

package middleware

import (
	"net/http"
	"strings"
)

type wildcardOrigin struct {
	prefix string
	suffix string
}

// CORS returns a standard net/http CORS middleware allowing configured exact origins
// and safe wildcard subdomain patterns (for example "https://*.vercel.app").
func CORS(allowedOrigins []string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(allowedOrigins))
	wildcards := make([]wildcardOrigin, 0)
	allowAll := false
	for _, raw := range allowedOrigins {
		o := strings.TrimRight(strings.TrimSpace(raw), "/")
		if o == "" {
			continue
		}
		if o == "*" {
			allowAll = true
			continue
		}
		if idx := strings.Index(o, "*."); idx > 0 {
			// Example: "https://*.vercel.app" -> prefix "https://", suffix ".vercel.app"
			wildcards = append(wildcards, wildcardOrigin{
				prefix: o[:idx],
				suffix: o[idx+1:],
			})
			continue
		}
		allowed[o] = struct{}{}
	}

	isAllowedOrigin := func(origin string) bool {
		if allowAll {
			return true
		}
		if _, ok := allowed[origin]; ok {
			return true
		}
		for _, wc := range wildcards {
			if strings.HasPrefix(origin, wc.prefix) && strings.HasSuffix(origin, wc.suffix) {
				middle := origin[len(wc.prefix) : len(origin)-len(wc.suffix)]
				if len(middle) > 0 && !strings.ContainsAny(middle, "/@ ") {
					return true
				}
			}
		}
		return false
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			origin := strings.TrimRight(r.Header.Get("Origin"), "/")
			if origin != "" {
				if isAllowedOrigin(origin) {
					w.Header().Set("Access-Control-Allow-Origin", origin)
				}
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Credentials", "true")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Accept, Authorization, Content-Type, Idempotency-Key, X-Table-Session, X-Agent-Key")
			}

			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

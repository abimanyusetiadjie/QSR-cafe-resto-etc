package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCORS_ExactAndWildcardVercelOrigins(t *testing.T) {
	mw := CORS([]string{"https://order.kopisenja.id", "https://*.vercel.app"})
	handler := mw(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	cases := []struct {
		name   string
		origin string
		allow  bool
	}{
		{"exact prod domain", "https://order.kopisenja.id", true},
		{"vercel preview subdomain", "https://qsr-cafe-git-main.vercel.app", true},
		{"reject http downgrade", "http://qsr-cafe.vercel.app", false},
		{"reject lookalike domain", "https://evil-vercel.app", false},
		{"reject path injection", "https://bad/x.vercel.app", false},
		{"reject unrelated domain", "https://attacker.example.com", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/v1/healthz", nil)
			req.Header.Set("Origin", tc.origin)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			got := rec.Header().Get("Access-Control-Allow-Origin")
			if tc.allow && got != tc.origin {
				t.Fatalf("expected Allow-Origin=%q, got %q", tc.origin, got)
			}
			if !tc.allow && got != "" {
				t.Fatalf("expected empty Allow-Origin for %q, got %q", tc.origin, got)
			}
		})
	}
}

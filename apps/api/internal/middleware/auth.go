package middleware

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/pkg/response"
)

type ctxKey string

const (
	ctxKeyClaims   ctxKey = "auth_claims"
	ctxKeyOutletID ctxKey = "scoped_outlet_id"
)

// Claims represents validated JWT authentication claims.
type Claims struct {
	UserID            uuid.UUID  `json:"uid"`
	TenantID          *uuid.UUID `json:"tid,omitempty"`
	OutletID          *uuid.UUID `json:"oid,omitempty"`
	AssignedStationID *uuid.UUID `json:"sid,omitempty"`
	VendorID          *uuid.UUID `json:"vid,omitempty"`
	Role              string     `json:"role"`
	Email             string     `json:"email"`
	jwt.RegisteredClaims
}

// OutletTenantFinder resolves an outlet to verify tenant isolation for owners.
type OutletTenantFinder interface {
	GetOutletByID(ctx context.Context, id uuid.UUID) (db.Outlet, error)
}

// ClaimsFromContext retrieves JWT claims from context if present.
func ClaimsFromContext(ctx context.Context) (*Claims, bool) {
	c, ok := ctx.Value(ctxKeyClaims).(*Claims)
	return c, ok
}

// OutletIDFromContext retrieves the validated outlet UUID from context.
func OutletIDFromContext(ctx context.Context) (uuid.UUID, bool) {
	id, ok := ctx.Value(ctxKeyOutletID).(uuid.UUID)
	return id, ok
}

// WithOutletID attaches a validated outlet UUID to context (useful in tests & public slug resolvers).
func WithOutletID(ctx context.Context, outletID uuid.UUID) context.Context {
	return context.WithValue(ctx, ctxKeyOutletID, outletID)
}

// RequireAuth verifies Bearer JWT tokens and populates Claims into request context.
func RequireAuth(jwtSecret string, log *slog.Logger) func(http.Handler) http.Handler {
	secretBytes := []byte(jwtSecret)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
			if !strings.HasPrefix(authHeader, "Bearer ") {
				response.Error(w, r, log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Token autentikasi diperlukan.", nil, nil))
				return
			}
			rawToken := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
			if rawToken == "" {
				response.Error(w, r, log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Token autentikasi kosong.", nil, nil))
				return
			}

			claims := &Claims{}
			token, err := jwt.ParseWithClaims(rawToken, claims, func(t *jwt.Token) (any, error) {
				if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
					return nil, fmt.Errorf("middleware.RequireAuth: unexpected signing method %v", t.Header["alg"])
				}
				return secretBytes, nil
			})
			if err != nil || !token.Valid {
				response.Error(w, r, log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Token tidak valid atau telah kedaluwarsa.", nil, err))
				return
			}

			ctx := context.WithValue(r.Context(), ctxKeyClaims, claims)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// RequireRoles enforces RBAC role membership on authenticated routes.
func RequireRoles(log *slog.Logger, allowedRoles ...string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(allowedRoles))
	for _, role := range allowedRoles {
		allowed[role] = struct{}{}
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := ClaimsFromContext(r.Context())
			if !ok {
				response.Error(w, r, log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi autentikasi tidak ditemukan.", nil, nil))
				return
			}
			if _, ok := allowed[claims.Role]; !ok {
				response.Error(w, r, log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Peran Anda tidak memiliki akses ke resource ini.", nil, nil))
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RequireOutletScope validates :outlet_id URL param and enforces strict multi-tenant isolation.
func RequireOutletScope(finder OutletTenantFinder, log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := ClaimsFromContext(r.Context())
			if !ok {
				response.Error(w, r, log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Sesi autentikasi tidak ditemukan.", nil, nil))
				return
			}

			outletIDStr := chi.URLParam(r, "outlet_id")
			outletID, err := uuid.Parse(outletIDStr)
			if err != nil {
				response.Error(w, r, log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format outlet_id tidak valid.", nil, err))
				return
			}

			switch claims.Role {
			case "superadmin":
				// Superadmin can access any active outlet.
			case "owner":
				if claims.TenantID == nil {
					response.Error(w, r, log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Akun owner tidak terikat tenant.", nil, nil))
					return
				}
				outletRow, err := finder.GetOutletByID(r.Context(), outletID)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						response.Error(w, r, log, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err))
						return
					}
					response.Error(w, r, log, fmt.Errorf("middleware.RequireOutletScope: lookup outlet: %w", err))
					return
				}
				if outletRow.TenantID != *claims.TenantID {
					response.Error(w, r, log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet bukan milik tenant Anda.", nil, nil))
					return
				}
			default:
				if claims.OutletID == nil || *claims.OutletID != outletID {
					response.Error(w, r, log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Akses dibatasi hanya untuk outlet Anda.", nil, nil))
					return
				}
			}

			ctx := WithOutletID(r.Context(), outletID)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

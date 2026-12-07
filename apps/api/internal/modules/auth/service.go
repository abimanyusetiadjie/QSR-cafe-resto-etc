package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
)

// UserProfile is the safe public representation of an authenticated staff user.
type UserProfile struct {
	ID                uuid.UUID  `json:"id"`
	TenantID          *uuid.UUID `json:"tenant_id,omitempty"`
	OutletID          *uuid.UUID `json:"outlet_id,omitempty"`
	AssignedStationID *uuid.UUID `json:"assigned_station_id,omitempty"`
	VendorID          *uuid.UUID `json:"vendor_id,omitempty"`
	FullName          string     `json:"full_name"`
	Email             string     `json:"email"`
	Role              string     `json:"role"`
}

// TokenPair represents an access JWT and an opaque refresh token.
type TokenPair struct {
	AccessToken  string      `json:"access_token"`
	RefreshToken string      `json:"refresh_token"`
	ExpiresInSec int64       `json:"expires_in_sec"`
	User         UserProfile `json:"user"`
}

// Service handles authentication and token lifecycle.
type Service struct {
	queries db.Querier
	cfg     *config.Config
}

// NewService creates an auth Service.
func NewService(queries db.Querier, cfg *config.Config) *Service {
	return &Service{queries: queries, cfg: cfg}
}

// Login validates credentials and returns a JWT access token + persisted refresh token.
func (s *Service) Login(ctx context.Context, email, password string) (*TokenPair, error) {
	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	user, err := s.queries.GetUserByEmail(ctx, cleanEmail)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Email atau password salah.", nil, nil)
		}
		return nil, fmt.Errorf("auth.Login: lookup user: %w", err)
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(password)); err != nil {
		return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Email atau password salah.", nil, nil)
	}

	return s.issueTokenPair(ctx, user)
}

// Refresh atomically consumes a valid refresh token (preventing replay/race) and issues a new pair.
func (s *Service) Refresh(ctx context.Context, rawRefreshToken string) (*TokenPair, error) {
	tokenHash := hashToken(rawRefreshToken)
	rt, err := s.queries.ConsumeValidRefreshTokenByHash(ctx, tokenHash)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Refresh token tidak valid atau kedaluwarsa.", nil, nil)
		}
		return nil, fmt.Errorf("auth.Refresh: consume token: %w", err)
	}

	user, err := s.queries.GetUserByID(ctx, rt.UserID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Akun tidak aktif.", nil, nil)
		}
		return nil, fmt.Errorf("auth.Refresh: lookup user: %w", err)
	}

	return s.issueTokenPair(ctx, user)
}

// Logout revokes the supplied refresh token.
func (s *Service) Logout(ctx context.Context, rawRefreshToken string) error {
	if strings.TrimSpace(rawRefreshToken) == "" {
		return nil
	}
	if err := s.queries.RevokeRefreshTokenByHash(ctx, hashToken(rawRefreshToken)); err != nil {
		return fmt.Errorf("auth.Logout: revoke token: %w", err)
	}
	return nil
}

// Me returns the active profile for userID.
func (s *Service) Me(ctx context.Context, userID uuid.UUID) (*UserProfile, error) {
	user, err := s.queries.GetUserByID(ctx, userID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Pengguna tidak ditemukan.", nil, nil)
		}
		return nil, fmt.Errorf("auth.Me: lookup user: %w", err)
	}
	p := toProfile(user)
	return &p, nil
}

func (s *Service) issueTokenPair(ctx context.Context, user db.User) (*TokenPair, error) {
	now := time.Now().UTC()
	claims := middleware.Claims{
		UserID:            user.ID,
		TenantID:          user.TenantID,
		OutletID:          user.OutletID,
		AssignedStationID: user.AssignedStationID,
		VendorID:          user.VendorID,
		Role:              user.Role,
		Email:             user.Email,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   user.ID.String(),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(s.cfg.JWTAccessTTL)),
		},
	}

	jwtToken := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	accessStr, err := jwtToken.SignedString([]byte(s.cfg.JWTAccessSecret))
	if err != nil {
		return nil, fmt.Errorf("auth.issueTokenPair: sign jwt: %w", err)
	}

	rawRefresh, err := generateOpaqueToken(32)
	if err != nil {
		return nil, fmt.Errorf("auth.issueTokenPair: generate refresh token: %w", err)
	}

	_, err = s.queries.InsertRefreshToken(ctx, db.InsertRefreshTokenParams{
		UserID:    user.ID,
		TokenHash: hashToken(rawRefresh),
		ExpiresAt: now.Add(s.cfg.JWTRefreshTTL),
	})
	if err != nil {
		return nil, fmt.Errorf("auth.issueTokenPair: persist refresh token: %w", err)
	}

	return &TokenPair{
		AccessToken:  accessStr,
		RefreshToken: rawRefresh,
		ExpiresInSec: int64(s.cfg.JWTAccessTTL.Seconds()),
		User:         toProfile(user),
	}, nil
}

func toProfile(u db.User) UserProfile {
	return UserProfile{
		ID:                u.ID,
		TenantID:          u.TenantID,
		OutletID:          u.OutletID,
		AssignedStationID: u.AssignedStationID,
		VendorID:          u.VendorID,
		FullName:          u.FullName,
		Email:             u.Email,
		Role:              u.Role,
	}
}

func generateOpaqueToken(numBytes int) (string, error) {
	b := make([]byte, numBytes)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("auth.generateOpaqueToken: rand.Read: %w", err)
	}
	return hex.EncodeToString(b), nil
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

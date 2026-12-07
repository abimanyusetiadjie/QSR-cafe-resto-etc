package superadmin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/pkg/response"
)

var slugPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$`)

// PlatformStats summarizes global SaaS platform health and GMV.
type PlatformStats struct {
	TotalTenants    int64 `json:"total_tenants"`
	ActiveOutlets   int64 `json:"active_outlets"`
	ActiveUsers     int64 `json:"active_users"`
	PaidOrdersTotal int64 `json:"paid_orders_total"`
	GrossGMVIDR     int64 `json:"gross_gmv_idr"`
}

// TenantSummary represents one SaaS customer organization.
type TenantSummary struct {
	ID                 uuid.UUID `json:"id"`
	Name               string    `json:"name"`
	Slug               string    `json:"slug"`
	SubscriptionPlan   string    `json:"subscription_plan"`
	SubscriptionStatus string    `json:"subscription_status"`
	MaxOutlets         int32     `json:"max_outlets"`
	OutletCount        int64     `json:"outlet_count"`
	CreatedAt          time.Time `json:"created_at"`
}

// OutletSummary represents one active store across all tenants.
type OutletSummary struct {
	ID            uuid.UUID `json:"id"`
	TenantID      uuid.UUID `json:"tenant_id"`
	TenantName    string    `json:"tenant_name"`
	TenantSlug    string    `json:"tenant_slug"`
	Name          string    `json:"name"`
	Slug          string    `json:"slug"`
	Address       string    `json:"address"`
	Phone         string    `json:"phone"`
	OperationMode string    `json:"operation_mode"`
	BillingMode   string    `json:"billing_mode"`
	IsActive      bool      `json:"is_active"`
	CreatedAt     time.Time `json:"created_at"`
}

// OverviewResponse aggregates all platform data for the /superadmin dashboard.
type OverviewResponse struct {
	Stats   PlatformStats   `json:"stats"`
	Tenants []TenantSummary `json:"tenants"`
	Outlets []OutletSummary `json:"outlets"`
}

// CreateTenantInput creates a new multi-tenant organization.
type CreateTenantInput struct {
	Name             string `json:"name" validate:"required,min=2,max=120"`
	Slug             string `json:"slug" validate:"required,min=3,max=64"`
	SubscriptionPlan string `json:"subscription_plan" validate:"required,oneof=STARTER PRO ENTERPRISE"`
	MaxOutlets       int32  `json:"max_outlets" validate:"required,gte=1,lte=500"`
}

// OnboardOutletInput provisions a new outlet with default config, initial station, table, and owner user.
type OnboardOutletInput struct {
	TenantID        uuid.UUID `json:"tenant_id" validate:"required"`
	Name            string    `json:"name" validate:"required,min=2,max=120"`
	Slug            string    `json:"slug" validate:"required,min=3,max=64"`
	Address         string    `json:"address" validate:"max=250"`
	Phone           string    `json:"phone" validate:"max=30"`
	OperationMode   string    `json:"operation_mode" validate:"required,oneof=QSR_PAY_FIRST CAFE_ORDER_AHEAD RESTO_OPEN_BILL FOODCOURT_MULTI_TENANT"`
	BrandPrimaryHex string    `json:"brand_primary_hex" validate:"max=7"`
	OwnerName       string    `json:"owner_name" validate:"max=100"`
	OwnerEmail      string    `json:"owner_email" validate:"omitempty,email,max=150"`
	OwnerPassword   string    `json:"owner_password" validate:"omitempty,min=8,max=72"`
}

// Service implements SaaS Superadmin provisioning and platform telemetry.
type Service struct {
	pool    *pgxpool.Pool
	queries *db.Queries
	log     *slog.Logger
}

// NewService creates a Superadmin Service.
func NewService(pool *pgxpool.Pool, log *slog.Logger) *Service {
	return &Service{
		pool:    pool,
		queries: db.New(pool),
		log:     log,
	}
}

func normalizeSlug(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

// GetOverview returns platform-wide counts, tenants, and outlets.
func (s *Service) GetOverview(ctx context.Context) (*OverviewResponse, error) {
	statsRow, err := s.queries.GetSuperadminPlatformStats(ctx)
	if err != nil {
		return nil, fmt.Errorf("superadmin.GetOverview: stats: %w", err)
	}
	tenantRows, err := s.queries.ListAllTenantsWithOutletCount(ctx)
	if err != nil {
		return nil, fmt.Errorf("superadmin.GetOverview: tenants: %w", err)
	}
	outletRows, err := s.queries.ListAllOutletsWithTenant(ctx)
	if err != nil {
		return nil, fmt.Errorf("superadmin.GetOverview: outlets: %w", err)
	}

	tenants := make([]TenantSummary, 0, len(tenantRows))
	for _, t := range tenantRows {
		tenants = append(tenants, TenantSummary{
			ID:                 t.ID,
			Name:               t.Name,
			Slug:               t.Slug,
			SubscriptionPlan:   t.SubscriptionPlan,
			SubscriptionStatus: t.SubscriptionStatus,
			MaxOutlets:         t.MaxOutlets,
			OutletCount:        t.OutletCount,
			CreatedAt:          t.CreatedAt,
		})
	}

	outlets := make([]OutletSummary, 0, len(outletRows))
	for _, o := range outletRows {
		outlets = append(outlets, OutletSummary{
			ID:            o.ID,
			TenantID:      o.TenantID,
			TenantName:    o.TenantName,
			TenantSlug:    o.TenantSlug,
			Name:          o.Name,
			Slug:          o.Slug,
			Address:       o.Address,
			Phone:         o.Phone,
			OperationMode: o.OperationMode,
			BillingMode:   o.BillingMode,
			IsActive:      o.IsActive,
			CreatedAt:     o.CreatedAt,
		})
	}

	return &OverviewResponse{
		Stats: PlatformStats{
			TotalTenants:    statsRow.TotalTenants,
			ActiveOutlets:   statsRow.ActiveOutlets,
			ActiveUsers:     statsRow.ActiveUsers,
			PaidOrdersTotal: statsRow.PaidOrdersTotal,
			GrossGMVIDR:     statsRow.GrossGmvIdr,
		},
		Tenants: tenants,
		Outlets: outlets,
	}, nil
}

// CreateTenant registers a new SaaS customer organization.
func (s *Service) CreateTenant(ctx context.Context, in CreateTenantInput) (TenantSummary, error) {
	slug := normalizeSlug(in.Slug)
	if !slugPattern.MatchString(slug) {
		return TenantSummary{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Slug tenant harus huruf kecil, angka, dan tanda hubung (min 3 karakter).", nil, nil)
	}
	row, err := s.queries.CreateTenant(ctx, db.CreateTenantParams{
		Name:               strings.TrimSpace(in.Name),
		Slug:               slug,
		SubscriptionPlan:   in.SubscriptionPlan,
		SubscriptionStatus: "ACTIVE",
		MaxOutlets:         in.MaxOutlets,
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return TenantSummary{}, response.NewAppError(http.StatusConflict, "DUPLICATE_SLUG", "Slug tenant sudah digunakan.", nil, err)
		}
		return TenantSummary{}, fmt.Errorf("superadmin.CreateTenant: %w", err)
	}
	return TenantSummary{
		ID:                 row.ID,
		Name:               row.Name,
		Slug:               row.Slug,
		SubscriptionPlan:   row.SubscriptionPlan,
		SubscriptionStatus: row.SubscriptionStatus,
		MaxOutlets:         row.MaxOutlets,
		OutletCount:        0,
		CreatedAt:          row.CreatedAt,
	}, nil
}

// OnboardOutlet atomically creates an outlet, default operational settings, starter station,
// default table M-01, starter category, and optional owner account.
func (s *Service) OnboardOutlet(ctx context.Context, in OnboardOutletInput) (OutletSummary, error) {
	slug := normalizeSlug(in.Slug)
	if !slugPattern.MatchString(slug) {
		return OutletSummary{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Slug outlet harus huruf kecil, angka, dan tanda hubung (min 3 karakter).", nil, nil)
	}

	tenantRow, err := s.queries.GetTenantByID(ctx, in.TenantID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return OutletSummary{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Tenant tidak ditemukan.", nil, err)
		}
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: lookup tenant: %w", err)
	}

	brandHex := strings.TrimSpace(in.BrandPrimaryHex)
	if brandHex == "" {
		brandHex = "#18181B"
	}

	cfg := outlet.DefaultQSRConfig()
	cfg.OperationMode = in.OperationMode
	switch in.OperationMode {
	case "CAFE_ORDER_AHEAD":
		cfg.BillingMode = "PAY_FIRST"
		cfg.AllowOrderAheadPickup = true
		cfg.RequireCustomerWhatsApp = true
	case "RESTO_OPEN_BILL":
		cfg.BillingMode = "OPEN_BILL"
		cfg.TableSessionMode = "DYNAMIC_SESSION_QR"
		cfg.ServiceChargeBPS = 500
	case "FOODCOURT_MULTI_TENANT":
		cfg.BillingMode = "PAY_FIRST"
		cfg.FoodcourtRules = outlet.FoodcourtRules{
			Enabled:              true,
			DefaultCommissionBPS: 1500,
		}
	default:
		cfg.BillingMode = "PAY_FIRST"
	}

	settingsRaw, err := json.Marshal(cfg)
	if err != nil {
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: marshal settings: %w", err)
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: begin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(ctx); rbErr != nil && !errors.Is(rbErr, pgx.ErrTxClosed) && s.log != nil {
			s.log.Warn("superadmin.OnboardOutlet: rollback failed", "err", rbErr)
		}
	}()

	qtx := db.New(tx)

	createdOutlet, err := qtx.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantRow.ID,
		Name:            strings.TrimSpace(in.Name),
		Slug:            slug,
		Timezone:        "Asia/Jakarta",
		Address:         strings.TrimSpace(in.Address),
		Phone:           strings.TrimSpace(in.Phone),
		BrandPrimaryHex: brandHex,
		LogoUrl:         "",
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return OutletSummary{}, response.NewAppError(http.StatusConflict, "DUPLICATE_SLUG", "Slug outlet sudah digunakan.", nil, err)
		}
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: create outlet: %w", err)
	}

	if _, err := qtx.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: createdOutlet.ID,
		Config:   settingsRaw,
	}); err != nil {
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: upsert settings: %w", err)
	}

	if _, err := qtx.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID:  createdOutlet.ID,
		Name:      "Dapur Utama",
		Code:      "MAIN",
		SortOrder: 1,
	}); err != nil {
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: create default station: %w", err)
	}

	if _, err := qtx.CreateCategory(ctx, db.CreateCategoryParams{
		OutletID:  createdOutlet.ID,
		Name:      "Menu Utama",
		SortOrder: 1,
	}); err != nil {
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: create default category: %w", err)
	}

	if _, err := qtx.CreateDiningTable(ctx, db.CreateDiningTableParams{
		OutletID:      createdOutlet.ID,
		Code:          "M-01",
		Label:         "Meja M-01",
		Area:          "UTAMA",
		Capacity:      4,
		StaticQrToken: fmt.Sprintf("qr-%s-m01", slug),
	}); err != nil {
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: create starter table: %w", err)
	}

	if strings.TrimSpace(in.OwnerEmail) != "" {
		ownerPass := strings.TrimSpace(in.OwnerPassword)
		if len(ownerPass) < 8 {
			return OutletSummary{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Password owner awal minimal 8 karakter.", nil, nil)
		}
		passHash, err := bcrypt.GenerateFromPassword([]byte(ownerPass), bcrypt.DefaultCost)
		if err != nil {
			return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: hash owner password: %w", err)
		}
		pinHash, err := bcrypt.GenerateFromPassword([]byte("123456"), bcrypt.DefaultCost)
		if err != nil {
			return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: hash default pin: %w", err)
		}
		ownerName := strings.TrimSpace(in.OwnerName)
		if ownerName == "" {
			ownerName = "Owner " + createdOutlet.Name
		}
		tID := tenantRow.ID
		oID := createdOutlet.ID
		if _, err := qtx.CreateUser(ctx, db.CreateUserParams{
			TenantID:       &tID,
			OutletID:       &oID,
			FullName:       ownerName,
			Email:          strings.ToLower(strings.TrimSpace(in.OwnerEmail)),
			PasswordHash:   string(passHash),
			Role:           "owner",
			ManagerPinHash: pgtype.Text{String: string(pinHash), Valid: true},
		}); err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "23505" {
				return OutletSummary{}, response.NewAppError(http.StatusConflict, "DUPLICATE_EMAIL", "Email owner sudah terdaftar.", nil, err)
			}
			return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: create owner user: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return OutletSummary{}, fmt.Errorf("superadmin.OnboardOutlet: commit: %w", err)
	}

	return OutletSummary{
		ID:            createdOutlet.ID,
		TenantID:      createdOutlet.TenantID,
		TenantName:    tenantRow.Name,
		TenantSlug:    tenantRow.Slug,
		Name:          createdOutlet.Name,
		Slug:          createdOutlet.Slug,
		Address:       createdOutlet.Address,
		Phone:         createdOutlet.Phone,
		OperationMode: cfg.OperationMode,
		BillingMode:   cfg.BillingMode,
		IsActive:      createdOutlet.IsActive,
		CreatedAt:     createdOutlet.CreatedAt,
	}, nil
}

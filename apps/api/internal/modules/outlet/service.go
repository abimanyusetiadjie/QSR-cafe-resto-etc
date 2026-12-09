package outlet

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/pkg/response"
)

// PublicOutletInfo exposes safe outlet metadata to guest customers.
type PublicOutletInfo struct {
	ID              uuid.UUID `json:"id"`
	Name            string    `json:"name"`
	Slug            string    `json:"slug"`
	Timezone        string    `json:"timezone"`
	Address         string    `json:"address"`
	Phone           string    `json:"phone"`
	BrandPrimaryHex string    `json:"brand_primary_hex"`
	LogoURL         string    `json:"logo_url"`
}

// PublicTableInfo describes the resolved dining table from a QR token.
type PublicTableInfo struct {
	ID           uuid.UUID  `json:"id"`
	Code         string     `json:"code"`
	Label        string     `json:"label"`
	Area         string     `json:"area"`
	SessionID    *uuid.UUID `json:"session_id,omitempty"`
	SessionToken string     `json:"session_token,omitempty"`
}

// PublicBootstrapResponse is returned by GET /api/v1/public/outlets/:slug/bootstrap.
type PublicBootstrapResponse struct {
	Outlet      PublicOutletInfo `json:"outlet"`
	Settings    SettingsConfig   `json:"settings"`
	StoreStatus StoreOrderStatus `json:"store_status"`
	Table       *PublicTableInfo `json:"table,omitempty"`
}

// UpdateOrderIntakeInput toggles manual pause/resume of QR ordering from POS or Admin.
type UpdateOrderIntakeInput struct {
	AcceptingQROrders bool   `json:"accepting_qr_orders"`
	PauseReason       string `json:"pause_reason" validate:"max=200"`
}

// UpdateBrandingInput updates outlet white-label identity, theme preset, WiFi/IG receipt info, PBJT label & stamp card.
type UpdateBrandingInput struct {
	BrandPrimaryHex string           `json:"brand_primary_hex" validate:"omitempty,max=16"`
	LogoURL         string           `json:"logo_url" validate:"omitempty,max=300"`
	CoverImageURL   string           `json:"cover_image_url" validate:"omitempty,max=300"`
	ThemePreset     string           `json:"theme_preset" validate:"omitempty,oneof=CLASSIC ESPRESSO MATCHA TERRACOTTA"`
	InstagramHandle string           `json:"instagram_handle" validate:"omitempty,max=64"`
	WifiSSID        string           `json:"wifi_ssid" validate:"omitempty,max=64"`
	WifiPassword    string           `json:"wifi_password" validate:"omitempty,max=64"`
	TaxLabel        string           `json:"tax_label" validate:"omitempty,max=32"`
	StampCard       *StampCardConfig `json:"stamp_card,omitempty"`
}

// BrandingUpdateResult returns the updated outlet metadata and settings.
type BrandingUpdateResult struct {
	Outlet   PublicOutletInfo `json:"outlet"`
	Settings SettingsConfig   `json:"settings"`
}

// PaymentConfigSummary is returned to admins without exposing decrypted secrets.
type PaymentConfigSummary struct {
	Provider           string `json:"provider"`
	IsProduction       bool   `json:"is_production"`
	IsActive           bool   `json:"is_active"`
	HasServerKey       bool   `json:"has_server_key"`
	ServerKeyLast4     string `json:"server_key_last4,omitempty"`
	HasWebhookToken    bool   `json:"has_webhook_token"`
	QRISAcquirer       string `json:"qris_acquirer"`
}

// UpsertPaymentConfigInput captures BYO Payment Gateway credentials from Admin.
type UpsertPaymentConfigInput struct {
	Provider     string `json:"provider" validate:"required,oneof=MIDTRANS XENDIT"`
	IsProduction bool   `json:"is_production"`
	IsActive     bool   `json:"is_active"`
	ServerKey    string `json:"server_key" validate:"required,min=8"`
	ClientKey    string `json:"client_key"`
	WebhookToken string `json:"webhook_token"`
	QRISAcquirer string `json:"qris_acquirer"`
}

// Service manages outlets, settings, stations, tables, and payment credentials.
type Service struct {
	queries db.Querier
	crypto  *config.Crypto
}

// NewService creates an outlet Service.
func NewService(queries db.Querier, crypto *config.Crypto) *Service {
	return &Service{queries: queries, crypto: crypto}
}

// GetPublicBootstrap resolves an outlet by slug along with validated settings and optional QR table.
func (s *Service) GetPublicBootstrap(ctx context.Context, slug, tableToken, sessionToken string) (*PublicBootstrapResponse, error) {
	o, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("outlet.GetPublicBootstrap: lookup outlet: %w", err)
	}

	settingsCfg, err := s.GetSettings(ctx, o.ID)
	if err != nil {
		return nil, fmt.Errorf("outlet.GetPublicBootstrap: load settings: %w", err)
	}

	res := &PublicBootstrapResponse{
		Outlet: PublicOutletInfo{
			ID:              o.ID,
			Name:            o.Name,
			Slug:            o.Slug,
			Timezone:        o.Timezone,
			Address:         o.Address,
			Phone:           o.Phone,
			BrandPrimaryHex: o.BrandPrimaryHex,
			LogoURL:         o.LogoUrl,
		},
		Settings:    settingsCfg,
		StoreStatus: settingsCfg.CheckOrderAvailability(time.Now(), o.Timezone),
	}

	if sessionToken != "" {
		sess, err := s.queries.GetActiveTableSessionByToken(ctx, db.GetActiveTableSessionByTokenParams{
			OutletID:     o.ID,
			SessionToken: sessionToken,
		})
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("outlet.GetPublicBootstrap: lookup table session: %w", err)
		}
		if err == nil {
			tbl, tblErr := s.queries.GetDiningTableByID(ctx, db.GetDiningTableByIDParams{
				OutletID: o.ID,
				ID:       sess.TableID,
			})
			if tblErr == nil {
				sessID := sess.ID
				res.Table = &PublicTableInfo{
					ID:           tbl.ID,
					Code:         tbl.Code,
					Label:        tbl.Label,
					Area:         tbl.Area,
					SessionID:    &sessID,
					SessionToken: sess.SessionToken,
				}
			}
		}
	} else if tableToken != "" {
		tbl, err := s.queries.GetDiningTableByStaticToken(ctx, db.GetDiningTableByStaticTokenParams{
			OutletID:      o.ID,
			StaticQrToken: tableToken,
		})
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("outlet.GetPublicBootstrap: lookup table token: %w", err)
		}
		if err == nil {
			res.Table = &PublicTableInfo{
				ID:    tbl.ID,
				Code:  tbl.Code,
				Label: tbl.Label,
				Area:  tbl.Area,
			}
		}
	}

	return res, nil
}

// GetSettings loads and parses outlet_settings.config for an outlet.
func (s *Service) GetSettings(ctx context.Context, outletID uuid.UUID) (SettingsConfig, error) {
	row, err := s.queries.GetOutletSettings(ctx, outletID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return DefaultQSRConfig(), nil
		}
		return SettingsConfig{}, fmt.Errorf("outlet.GetSettings: query: %w", err)
	}
	return ParseSettingsConfig(row.Config)
}

// UpdateSettings validates and stores outlet_settings.config.
func (s *Service) UpdateSettings(ctx context.Context, outletID uuid.UUID, cfg SettingsConfig) (SettingsConfig, error) {
	if err := cfg.Validate(); err != nil {
		return SettingsConfig{}, err
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return SettingsConfig{}, fmt.Errorf("outlet.UpdateSettings: marshal: %w", err)
	}
	if _, err := s.queries.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: outletID,
		Config:   raw,
	}); err != nil {
		return SettingsConfig{}, fmt.Errorf("outlet.UpdateSettings: upsert: %w", err)
	}
	return cfg, nil
}

// UpdateBranding updates outlet visual branding (logo, primary hex, cover, theme, WiFi/IG, PBJT label, stamp card).
func (s *Service) UpdateBranding(ctx context.Context, outletID uuid.UUID, in UpdateBrandingInput) (*BrandingUpdateResult, error) {
	hexVal := strings.TrimSpace(in.BrandPrimaryHex)
	if hexVal != "" && !strings.HasPrefix(hexVal, "#") {
		hexVal = "#" + hexVal
	}
	updatedOutlet, err := s.queries.UpdateOutletBranding(ctx, db.UpdateOutletBrandingParams{
		OutletID:        outletID,
		BrandPrimaryHex: hexVal,
		LogoUrl:         strings.TrimSpace(in.LogoURL),
	})
	if err != nil {
		return nil, fmt.Errorf("outlet.UpdateBranding: update outlet row: %w", err)
	}

	cfg, err := s.GetSettings(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("outlet.UpdateBranding: load settings: %w", err)
	}
	cfg.CoverImageURL = strings.TrimSpace(in.CoverImageURL)
	if strings.TrimSpace(in.ThemePreset) != "" {
		cfg.ThemePreset = strings.ToUpper(strings.TrimSpace(in.ThemePreset))
	}
	cfg.InstagramHandle = strings.TrimSpace(in.InstagramHandle)
	cfg.WifiSSID = strings.TrimSpace(in.WifiSSID)
	cfg.WifiPassword = strings.TrimSpace(in.WifiPassword)
	if strings.TrimSpace(in.TaxLabel) != "" {
		cfg.TaxLabel = strings.TrimSpace(in.TaxLabel)
	}
	if in.StampCard != nil {
		target := in.StampCard.TargetStamps
		if target < 3 {
			target = 10
		}
		if target > 30 {
			target = 30
		}
		cfg.StampCard = StampCardConfig{
			Enabled:      in.StampCard.Enabled,
			TargetStamps: target,
			RewardText:   strings.TrimSpace(in.StampCard.RewardText),
		}
	}

	savedCfg, err := s.UpdateSettings(ctx, outletID, cfg)
	if err != nil {
		return nil, err
	}
	return &BrandingUpdateResult{
		Outlet: PublicOutletInfo{
			ID:              updatedOutlet.ID,
			Name:            updatedOutlet.Name,
			Slug:            updatedOutlet.Slug,
			Timezone:        updatedOutlet.Timezone,
			Address:         updatedOutlet.Address,
			Phone:           updatedOutlet.Phone,
			BrandPrimaryHex: updatedOutlet.BrandPrimaryHex,
			LogoURL:         updatedOutlet.LogoUrl,
		},
		Settings: savedCfg,
	}, nil
}

// CreateTableInput creates a new dining table in Admin.
type CreateTableInput struct {
	Code     string `json:"code" validate:"required,min=1,max=20"`
	Label    string `json:"label" validate:"required,min=1,max=50"`
	Area     string `json:"area" validate:"max=50"`
	Capacity int32  `json:"capacity" validate:"gte=1,lte=40"`
}

// CreateStationInput creates a new kitchen station in Admin.
type CreateStationInput struct {
	VendorID  *uuid.UUID `json:"vendor_id"`
	Name      string     `json:"name" validate:"required,min=2,max=80"`
	Code      string     `json:"code" validate:"required,min=2,max=24"`
	SortOrder int32      `json:"sort_order"`
}

// ListPaymentConfigs returns masked payment gateway configuration summaries (never exposes plaintext secrets).
func (s *Service) ListPaymentConfigs(ctx context.Context, outletID uuid.UUID) ([]PaymentConfigSummary, error) {
	rows, err := s.queries.ListOutletPaymentConfigsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("outlet.ListPaymentConfigs: %w", err)
	}
	out := make([]PaymentConfigSummary, 0, len(rows))
	for _, row := range rows {
		last4 := ""
		if row.EncryptedServerKey != "" && s.crypto != nil {
			if plain, decErr := s.crypto.Decrypt(row.EncryptedServerKey); decErr == nil && len(plain) >= 4 {
				last4 = plain[len(plain)-4:]
			}
		}
		out = append(out, PaymentConfigSummary{
			Provider:        row.Provider,
			IsProduction:    row.IsProduction,
			IsActive:        row.IsActive,
			HasServerKey:    row.EncryptedServerKey != "",
			ServerKeyLast4:  last4,
			HasWebhookToken: row.EncryptedWebhookToken != "",
			QRISAcquirer:    row.QrisAcquirer,
		})
	}
	return out, nil
}

// UpsertPaymentConfig encrypts BYO Payment Gateway credentials with AES-256-GCM before storage.
func (s *Service) UpsertPaymentConfig(ctx context.Context, outletID uuid.UUID, in UpsertPaymentConfigInput) (*PaymentConfigSummary, error) {
	encServer, err := s.crypto.Encrypt(strings.TrimSpace(in.ServerKey))
	if err != nil {
		return nil, fmt.Errorf("outlet.UpsertPaymentConfig: encrypt server key: %w", err)
	}
	encClient, err := s.crypto.Encrypt(strings.TrimSpace(in.ClientKey))
	if err != nil {
		return nil, fmt.Errorf("outlet.UpsertPaymentConfig: encrypt client key: %w", err)
	}
	encWebhook, err := s.crypto.Encrypt(strings.TrimSpace(in.WebhookToken))
	if err != nil {
		return nil, fmt.Errorf("outlet.UpsertPaymentConfig: encrypt webhook token: %w", err)
	}
	acquirer := strings.TrimSpace(in.QRISAcquirer)
	if acquirer == "" {
		acquirer = "gopay"
	}

	row, err := s.queries.UpsertOutletPaymentConfig(ctx, db.UpsertOutletPaymentConfigParams{
		OutletID:              outletID,
		Provider:              in.Provider,
		IsProduction:          in.IsProduction,
		IsActive:              in.IsActive,
		EncryptedServerKey:    encServer,
		EncryptedClientKey:    encClient,
		EncryptedWebhookToken: encWebhook,
		QrisAcquirer:          acquirer,
	})
	if err != nil {
		return nil, fmt.Errorf("outlet.UpsertPaymentConfig: upsert: %w", err)
	}

	last4 := ""
	trimmedKey := strings.TrimSpace(in.ServerKey)
	if len(trimmedKey) >= 4 {
		last4 = trimmedKey[len(trimmedKey)-4:]
	}

	return &PaymentConfigSummary{
		Provider:        row.Provider,
		IsProduction:    row.IsProduction,
		IsActive:        row.IsActive,
		HasServerKey:    row.EncryptedServerKey != "",
		ServerKeyLast4:  last4,
		HasWebhookToken: row.EncryptedWebhookToken != "",
		QRISAcquirer:    row.QrisAcquirer,
	}, nil
}

// GetOutletBootstrapByID returns outlet metadata and settings for authenticated POS terminals.
func (s *Service) GetOutletBootstrapByID(ctx context.Context, outletID uuid.UUID) (*PublicBootstrapResponse, error) {
	o, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("outlet.GetOutletBootstrapByID: lookup outlet: %w", err)
	}
	settingsCfg, err := s.GetSettings(ctx, o.ID)
	if err != nil {
		return nil, fmt.Errorf("outlet.GetOutletBootstrapByID: load settings: %w", err)
	}
	return &PublicBootstrapResponse{
		Outlet: PublicOutletInfo{
			ID:              o.ID,
			Name:            o.Name,
			Slug:            o.Slug,
			Timezone:        o.Timezone,
			Address:         o.Address,
			Phone:           o.Phone,
			BrandPrimaryHex: o.BrandPrimaryHex,
			LogoURL:         o.LogoUrl,
		},
		Settings:    settingsCfg,
		StoreStatus: settingsCfg.CheckOrderAvailability(time.Now(), o.Timezone),
	}, nil
}

// ListStations lists active kitchen stations for an outlet.
func (s *Service) ListStations(ctx context.Context, outletID uuid.UUID) ([]db.KitchenStation, error) {
	rows, err := s.queries.ListKitchenStationsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("outlet.ListStations: %w", err)
	}
	return rows, nil
}

// ListTables lists active dining tables for an outlet.
func (s *Service) ListTables(ctx context.Context, outletID uuid.UUID) ([]db.DiningTable, error) {
	rows, err := s.queries.ListDiningTablesByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("outlet.ListTables: %w", err)
	}
	return rows, nil
}

// CreateTable creates a new dining table with a unique static QR token.
func (s *Service) CreateTable(ctx context.Context, outletID uuid.UUID, in CreateTableInput) (db.DiningTable, error) {
	area := strings.TrimSpace(in.Area)
	if area == "" {
		area = "MAIN"
	}
	codeClean := strings.ToUpper(strings.TrimSpace(in.Code))
	qrToken := fmt.Sprintf("qr-%s-%s", outletID.String()[:8], strings.ToLower(codeClean))
	row, err := s.queries.CreateDiningTable(ctx, db.CreateDiningTableParams{
		OutletID:      outletID,
		Code:          codeClean,
		Label:         strings.TrimSpace(in.Label),
		Area:          area,
		Capacity:      in.Capacity,
		StaticQrToken: qrToken,
	})
	if err != nil {
		return db.DiningTable{}, fmt.Errorf("outlet.CreateTable: %w", err)
	}
	return row, nil
}

// CreateStation creates a new kitchen station (optionally linked to a Food Court vendor).
func (s *Service) CreateStation(ctx context.Context, outletID uuid.UUID, in CreateStationInput) (db.KitchenStation, error) {
	row, err := s.queries.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID:  outletID,
		VendorID:  in.VendorID,
		Name:      strings.TrimSpace(in.Name),
		Code:      strings.ToUpper(strings.TrimSpace(in.Code)),
		SortOrder: in.SortOrder,
	})
	if err != nil {
		return db.KitchenStation{}, fmt.Errorf("outlet.CreateStation: %w", err)
	}
	return row, nil
}

// UpdateOrderIntake toggles QR order intake pause/resume without replacing other outlet settings.
func (s *Service) UpdateOrderIntake(ctx context.Context, outletID uuid.UUID, in UpdateOrderIntakeInput) (SettingsConfig, error) {
	cfg, err := s.GetSettings(ctx, outletID)
	if err != nil {
		return SettingsConfig{}, err
	}
	cfg.AcceptingQROrders = boolPtr(in.AcceptingQROrders)
	if in.AcceptingQROrders {
		cfg.PauseReason = ""
	} else {
		cfg.PauseReason = strings.TrimSpace(in.PauseReason)
	}
	return s.UpdateSettings(ctx, outletID, cfg)
}

// DeleteTable deactivates a dining table for an outlet.
func (s *Service) DeleteTable(ctx context.Context, outletID, tableID uuid.UUID) error {
	affected, err := s.queries.DeleteDiningTableByOutlet(ctx, db.DeleteDiningTableByOutletParams{
		OutletID: outletID,
		ID:       tableID,
	})
	if err != nil {
		return fmt.Errorf("outlet.DeleteTable: %w", err)
	}
	if affected == 0 {
		return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Meja tidak ditemukan.", nil, nil)
	}
	return nil
}

// DeletePrinter deactivates a printer for an outlet.
func (s *Service) DeletePrinter(ctx context.Context, outletID, printerID uuid.UUID) error {
	affected, err := s.queries.DeletePrinterByOutlet(ctx, db.DeletePrinterByOutletParams{
		OutletID: outletID,
		ID:       printerID,
	})
	if err != nil {
		return fmt.Errorf("outlet.DeletePrinter: %w", err)
	}
	if affected == 0 {
		return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Printer tidak ditemukan.", nil, nil)
	}
	return nil
}

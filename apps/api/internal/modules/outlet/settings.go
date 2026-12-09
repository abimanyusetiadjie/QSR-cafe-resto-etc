package outlet

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"qsr-o2o/api/internal/pkg/response"
)

// OperatingHoursConfig controls optional daily open/close window in outlet local timezone.
type OperatingHoursConfig struct {
	Enabled   bool   `json:"enabled"`
	OpenTime  string `json:"open_time"`
	CloseTime string `json:"close_time"`
}

// StoreOrderStatus exposes real-time QR order acceptance state to Customer PWA & POS.
type StoreOrderStatus struct {
	IsOpen            bool   `json:"is_open"`
	AcceptingQROrders bool   `json:"accepting_qr_orders"`
	Reason            string `json:"reason,omitempty"`
}

// AYCERules governs optional All-You-Can-Eat batching limits.
type AYCERules struct {
	Enabled                bool `json:"enabled"`
	SessionDurationMinutes int  `json:"session_duration_minutes"`
	CooldownMinutes        int  `json:"cooldown_minutes"`
	MaxItemsPerBatch       int  `json:"max_items_per_batch"`
}

// FoodcourtRules governs multi-tenant revenue sharing configuration.
type FoodcourtRules struct {
	Enabled              bool  `json:"enabled"`
	DefaultCommissionBPS int32 `json:"default_commission_bps"`
}

// StampCardConfig controls optional visual coffee/QSR stamp card progression.
type StampCardConfig struct {
	Enabled      bool   `json:"enabled"`
	TargetStamps int    `json:"target_stamps"`
	RewardText   string `json:"reward_text"`
}

// KDSThresholds defines warning and critical kitchen wait times in minutes.
type KDSThresholds struct {
	WarningMinutes  int `json:"warning_minutes"`
	CriticalMinutes int `json:"critical_minutes"`
}

// SettingsConfig matches the mandatory JSONB contract in docs/SCHEMA.md.
type SettingsConfig struct {
	OperationMode           string         `json:"operation_mode"`
	BillingMode             string         `json:"billing_mode"`
	TableSessionMode        string         `json:"table_session_mode"`
	AllowOrderAheadPickup   bool           `json:"allow_order_ahead_pickup"`
	RequireCustomerWhatsApp bool           `json:"require_customer_whatsapp"`
	TaxPB1BPS               int32          `json:"tax_pb1_bps"`
	ServiceChargeBPS        int32          `json:"service_charge_bps"`
	TaxInclusive            bool           `json:"tax_inclusive"`
	RoundingUnit            int64          `json:"rounding_unit"`
	QRISExpiryMinutes       int            `json:"qris_expiry_minutes"`
	AYCERules               AYCERules      `json:"ayce_rules"`
	FoodcourtRules          FoodcourtRules `json:"foodcourt_rules"`
	KDSThresholds            KDSThresholds        `json:"kds_thresholds"`
	ReceiptFooterText        string               `json:"receipt_footer_text"`
	AcceptingQROrders        *bool                `json:"accepting_qr_orders,omitempty"`
	PauseReason              string               `json:"pause_reason,omitempty"`
	OperatingHours           OperatingHoursConfig `json:"operating_hours"`
	LoyaltyRedeemIDRPerPoint int64                `json:"loyalty_redeem_idr_per_point"`
	TaxLabel                 string               `json:"tax_label,omitempty"`
	CoverImageURL            string               `json:"cover_image_url,omitempty"`
	ThemePreset              string               `json:"theme_preset,omitempty"`
	InstagramHandle          string               `json:"instagram_handle,omitempty"`
	WifiSSID                 string               `json:"wifi_ssid,omitempty"`
	WifiPassword             string               `json:"wifi_password,omitempty"`
	StampCard                StampCardConfig      `json:"stamp_card"`
}

// EffectiveTaxLabel returns the configured Indonesian tax label (PB1 or PBJT 10%).
func (c SettingsConfig) EffectiveTaxLabel() string {
	trimmed := strings.TrimSpace(c.TaxLabel)
	if trimmed == "" {
		return "PB1"
	}
	return trimmed
}

func boolPtr(v bool) *bool { return &v }

// IsAcceptingQROrders returns true unless explicitly paused by staff.
func (c SettingsConfig) IsAcceptingQROrders() bool {
	if c.AcceptingQROrders == nil {
		return true
	}
	return *c.AcceptingQROrders
}

// EffectiveLoyaltyRedeemIDR returns IDR value per redeemed loyalty point (default Rp100/pt).
func (c SettingsConfig) EffectiveLoyaltyRedeemIDR() int64 {
	if c.LoyaltyRedeemIDRPerPoint <= 0 {
		return 100
	}
	return c.LoyaltyRedeemIDRPerPoint
}

func parseClockMinutes(hhmm string) (int, bool) {
	parts := strings.Split(strings.TrimSpace(hhmm), ":")
	if len(parts) != 2 {
		return 0, false
	}
	var h, m int
	if _, err := fmt.Sscanf(parts[0], "%d", &h); err != nil || h < 0 || h > 23 {
		return 0, false
	}
	if _, err := fmt.Sscanf(parts[1], "%d", &m); err != nil || m < 0 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

// CheckOrderAvailability checks both manual pause switch and daily operating hours in outlet timezone.
func (c SettingsConfig) CheckOrderAvailability(now time.Time, tz string) StoreOrderStatus {
	if !c.IsAcceptingQROrders() {
		reason := strings.TrimSpace(c.PauseReason)
		if reason == "" {
			reason = "Pemesanan QR sedang dijeda sementara karena dapur sedang padat. Silakan coba beberapa menit lagi."
		}
		return StoreOrderStatus{
			IsOpen:            false,
			AcceptingQROrders: false,
			Reason:            reason,
		}
	}

	if c.OperatingHours.Enabled {
		openMin, okOpen := parseClockMinutes(c.OperatingHours.OpenTime)
		closeMin, okClose := parseClockMinutes(c.OperatingHours.CloseTime)
		if okOpen && okClose && openMin != closeMin {
			loc, err := time.LoadLocation(tz)
			if err != nil {
				loc = time.FixedZone("WIB", 7*3600)
			}
			localNow := now.In(loc)
			curMin := localNow.Hour()*60 + localNow.Minute()

			var within bool
			if openMin < closeMin {
				within = curMin >= openMin && curMin < closeMin
			} else {
				// Overnight window (e.g. 17:00 - 02:00)
				within = curMin >= openMin || curMin < closeMin
			}
			if !within {
				return StoreOrderStatus{
					IsOpen:            false,
					AcceptingQROrders: true,
					Reason:            fmt.Sprintf("Outlet sedang tutup. Jam operasional: %s – %s.", c.OperatingHours.OpenTime, c.OperatingHours.CloseTime),
				}
			}
		}
	}

	return StoreOrderStatus{
		IsOpen:            true,
		AcceptingQROrders: true,
	}
}

// DefaultQSRConfig returns the default QSR_PAY_FIRST settings configuration.
func DefaultQSRConfig() SettingsConfig {
	return SettingsConfig{
		OperationMode:           "QSR_PAY_FIRST",
		BillingMode:             "PAY_FIRST",
		TableSessionMode:        "STATIC_QR",
		AllowOrderAheadPickup:   true,
		RequireCustomerWhatsApp: false,
		TaxPB1BPS:               1000,
		ServiceChargeBPS:        500,
		TaxInclusive:            false,
		RoundingUnit:            100,
		QRISExpiryMinutes:       10,
		AYCERules: AYCERules{
			Enabled:                false,
			SessionDurationMinutes: 90,
			CooldownMinutes:        10,
			MaxItemsPerBatch:       6,
		},
		FoodcourtRules: FoodcourtRules{
			Enabled:              false,
			DefaultCommissionBPS: 1500,
		},
		KDSThresholds: KDSThresholds{
			WarningMinutes:  10,
			CriticalMinutes: 20,
		},
		ReceiptFooterText: "Terima kasih telah berkunjung!",
		AcceptingQROrders: boolPtr(true),
		OperatingHours: OperatingHoursConfig{
			Enabled:   false,
			OpenTime:  "09:00",
			CloseTime: "22:00",
		},
		LoyaltyRedeemIDRPerPoint: 100,
		TaxLabel:                 "PB1",
		ThemePreset:              "CLASSIC",
		StampCard: StampCardConfig{
			Enabled:      false,
			TargetStamps: 10,
			RewardText:   "Gratis 1 Menu Pilihan",
		},
	}
}

// Validate enforces the strict schema contract before persisting outlet_settings.config.
func (c SettingsConfig) Validate() error {
	switch c.OperationMode {
	case "QSR_PAY_FIRST", "CAFE_ORDER_AHEAD", "RESTO_OPEN_BILL", "FOODCOURT_MULTI_TENANT":
	default:
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "operation_mode tidak valid.", nil, nil)
	}

	switch c.BillingMode {
	case "PAY_FIRST", "OPEN_BILL":
	default:
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "billing_mode harus PAY_FIRST atau OPEN_BILL.", nil, nil)
	}

	switch c.TableSessionMode {
	case "STATIC_QR", "DYNAMIC_SESSION_QR":
	default:
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "table_session_mode harus STATIC_QR atau DYNAMIC_SESSION_QR.", nil, nil)
	}

	if c.TaxPB1BPS < 0 || c.TaxPB1BPS > 10000 {
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "tax_pb1_bps harus di antara 0..10000.", nil, nil)
	}
	if c.ServiceChargeBPS < 0 || c.ServiceChargeBPS > 10000 {
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "service_charge_bps harus di antara 0..10000.", nil, nil)
	}
	if c.FoodcourtRules.DefaultCommissionBPS < 0 || c.FoodcourtRules.DefaultCommissionBPS > 10000 {
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "default_commission_bps harus di antara 0..10000.", nil, nil)
	}

	switch c.RoundingUnit {
	case 0, 100, 500, 1000:
	default:
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "rounding_unit harus 0, 100, 500, atau 1000.", nil, nil)
	}

	if c.QRISExpiryMinutes < 5 || c.QRISExpiryMinutes > 30 {
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "qris_expiry_minutes harus antara 5..30 menit.", nil, nil)
	}

	if c.KDSThresholds.WarningMinutes <= 0 || c.KDSThresholds.CriticalMinutes <= c.KDSThresholds.WarningMinutes {
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "kds_thresholds tidak valid (critical harus lebih besar dari warning).", nil, nil)
	}

	switch strings.ToUpper(strings.TrimSpace(c.ThemePreset)) {
	case "", "CLASSIC", "ESPRESSO", "MATCHA", "TERRACOTTA":
	default:
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "theme_preset harus CLASSIC, ESPRESSO, MATCHA, atau TERRACOTTA.", nil, nil)
	}

	return nil
}

// ParseSettingsConfig unmarshals JSONB bytes into SettingsConfig.
func ParseSettingsConfig(raw []byte) (SettingsConfig, error) {
	cfg := DefaultQSRConfig()
	if len(raw) == 0 {
		return cfg, nil
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return cfg, fmt.Errorf("outlet.ParseSettingsConfig: unmarshal: %w", err)
	}
	return cfg, nil
}

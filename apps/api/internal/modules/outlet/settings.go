package outlet

import (
	"encoding/json"
	"fmt"
	"net/http"

	"qsr-o2o/api/internal/pkg/response"
)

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
	KDSThresholds           KDSThresholds  `json:"kds_thresholds"`
	ReceiptFooterText       string         `json:"receipt_footer_text"`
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

package crm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// PointsPerThousandIDR awards 1 loyalty point per Rp1.000 spent (strict integer division).
const PointsPerThousandIDR int64 = 1000

// WahaConfigSummary hides decrypted API key secrets from admin responses.
type WahaConfigSummary struct {
	IsEnabled   bool   `json:"is_enabled"`
	APIURL      string `json:"api_url"`
	SessionName string `json:"session_name"`
	HasAPIKey   bool   `json:"has_api_key"`
}

// UpsertWahaConfigInput captures per-outlet WAHA settings.
type UpsertWahaConfigInput struct {
	IsEnabled   bool   `json:"is_enabled"`
	APIURL      string `json:"api_url" validate:"omitempty,url"`
	SessionName string `json:"session_name" validate:"required,min=1,max=64"`
	APIKey      string `json:"api_key"`
}

// PublicLoyaltyResponse is returned by GET /api/v1/public/outlets/:slug/loyalty?phone=...
type PublicLoyaltyResponse struct {
	Found            bool             `json:"found"`
	PhoneE164        string           `json:"phone_e164"`
	Name             string           `json:"name"`
	PointsBalance    int64            `json:"points_balance"`
	StampsCount      int32            `json:"stamps_count"`
	StampCardEnabled bool             `json:"stamp_card_enabled"`
	StampTarget      int              `json:"stamp_target"`
	StampRewardText  string           `json:"stamp_reward_text"`
	RecentLedgers    []db.PointLedger `json:"recent_ledgers"`
}

// CustomerSummary exposes UU PDP data-minimized customer records to Back-Office Admin.
type CustomerSummary struct {
	ID            uuid.UUID  `json:"id"`
	Name          string     `json:"name"`
	PhoneMasked   string     `json:"phone_masked"`
	PointsBalance int64      `json:"points_balance"`
	StampsCount   int32      `json:"stamps_count"`
	IsAnonymized  bool       `json:"is_anonymized"`
	AnonymizedAt  *time.Time `json:"anonymized_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

func maskPhoneForPDP(phone string) string {
	clean := strings.TrimSpace(phone)
	if strings.HasPrefix(clean, "ANON-") {
		return "TERANONIMISASI"
	}
	if len(clean) <= 7 {
		return "****"
	}
	return clean[:5] + "****" + clean[len(clean)-3:]
}

// Service handles WhatsApp loyalty points and WAHA notification dispatching.
type Service struct {
	queries     db.Querier
	crypto      *config.Crypto
	asynqClient *asynq.Client
	httpClient  *http.Client
	log         *slog.Logger
}

// NewService creates a crm Service.
func NewService(queries db.Querier, crypto *config.Crypto, asynqClient *asynq.Client, log *slog.Logger) *Service {
	return &Service{
		queries:     queries,
		crypto:      crypto,
		asynqClient: asynqClient,
		httpClient:  &http.Client{Timeout: 10 * time.Second},
		log:         log,
	}
}

// GetWahaConfig returns masked WAHA config for an outlet.
func (s *Service) GetWahaConfig(ctx context.Context, outletID uuid.UUID) (*WahaConfigSummary, error) {
	row, err := s.queries.GetOutletWahaConfig(ctx, outletID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return &WahaConfigSummary{IsEnabled: false, SessionName: "default"}, nil
		}
		return nil, fmt.Errorf("crm.GetWahaConfig: %w", err)
	}
	return &WahaConfigSummary{
		IsEnabled:   row.IsEnabled,
		APIURL:      row.ApiUrl,
		SessionName: row.SessionName,
		HasAPIKey:   row.EncryptedApiKey != "",
	}, nil
}

// UpsertWahaConfig encrypts the WAHA API key with AES-256-GCM before storage.
func (s *Service) UpsertWahaConfig(ctx context.Context, outletID uuid.UUID, in UpsertWahaConfigInput) (*WahaConfigSummary, error) {
	encKey := ""
	if strings.TrimSpace(in.APIKey) != "" {
		encrypted, err := s.crypto.Encrypt(strings.TrimSpace(in.APIKey))
		if err != nil {
			return nil, fmt.Errorf("crm.UpsertWahaConfig: encrypt api key: %w", err)
		}
		encKey = encrypted
	} else {
		// Preserve existing encrypted API key when updating URL/session without rotating key.
		if existing, err := s.queries.GetOutletWahaConfig(ctx, outletID); err == nil {
			encKey = existing.EncryptedApiKey
		}
	}

	row, err := s.queries.UpsertOutletWahaConfig(ctx, db.UpsertOutletWahaConfigParams{
		OutletID:        outletID,
		IsEnabled:       in.IsEnabled,
		ApiUrl:          strings.TrimRight(strings.TrimSpace(in.APIURL), "/"),
		SessionName:     strings.TrimSpace(in.SessionName),
		EncryptedApiKey: encKey,
	})
	if err != nil {
		return nil, fmt.Errorf("crm.UpsertWahaConfig: upsert: %w", err)
	}
	return &WahaConfigSummary{
		IsEnabled:   row.IsEnabled,
		APIURL:      row.ApiUrl,
		SessionName: row.SessionName,
		HasAPIKey:   row.EncryptedApiKey != "",
	}, nil
}

// AwardLoyaltyPointsTx upserts customer by Indonesian E.164 phone and awards integer points inside pgx.Tx.
func (s *Service) AwardLoyaltyPointsTx(
	ctx context.Context,
	qtx *db.Queries,
	tenantID, outletID, orderID uuid.UUID,
	rawPhone, customerName string,
	grandTotalIDR int64,
) (pointsEarned int64, newBalance int64, err error) {
	normPhone, ok := validator.NormalizeIndonesianPhone(rawPhone)
	if !ok {
		return 0, 0, nil
	}
	earned := grandTotalIDR / PointsPerThousandIDR
	if earned <= 0 {
		return 0, 0, nil
	}

	cust, err := qtx.UpsertCustomerByPhone(ctx, db.UpsertCustomerByPhoneParams{
		TenantID:  tenantID,
		OutletID:  outletID,
		PhoneE164: normPhone,
		Name:      strings.TrimSpace(customerName),
	})
	if err != nil {
		return 0, 0, fmt.Errorf("crm.AwardLoyaltyPointsTx: upsert customer: %w", err)
	}

	oid := orderID
	if _, err := qtx.InsertPointLedger(ctx, db.InsertPointLedgerParams{
		OutletID:    outletID,
		CustomerID:  cust.ID,
		OrderID:     &oid,
		DeltaPoints: earned,
		Reason:      "EARN",
	}); err != nil {
		return 0, 0, fmt.Errorf("crm.AwardLoyaltyPointsTx: insert ledger: %w", err)
	}

	updated, err := qtx.IncrementCustomerPoints(ctx, db.IncrementCustomerPointsParams{
		CustomerID:  cust.ID,
		DeltaPoints: earned,
	})
	if err != nil {
		return 0, 0, fmt.Errorf("crm.AwardLoyaltyPointsTx: increment balance: %w", err)
	}
	if _, stampErr := qtx.IncrementCustomerStamps(ctx, db.IncrementCustomerStampsParams{
		CustomerID:  cust.ID,
		DeltaStamps: 1,
	}); stampErr != nil {
		return 0, 0, fmt.Errorf("crm.AwardLoyaltyPointsTx: increment stamps: %w", stampErr)
	}
	return earned, updated.PointsBalance, nil
}

// RedeemLoyaltyPointsTx atomically deducts loyalty points inside pgx.Tx and computes the exact IDR discount.
func (s *Service) RedeemLoyaltyPointsTx(
	ctx context.Context,
	qtx *db.Queries,
	tenantID, outletID uuid.UUID,
	orderID *uuid.UUID,
	rawPhone string,
	pointsToRedeem int64,
	idrPerPoint int64,
	maxDiscountIDR int64,
) (redeemedPoints int64, discountIDR int64, customerID *uuid.UUID, err error) {
	if pointsToRedeem <= 0 {
		return 0, 0, nil, nil
	}
	if idrPerPoint <= 0 {
		idrPerPoint = 100
	}
	normPhone, ok := validator.NormalizeIndonesianPhone(rawPhone)
	if !ok {
		return 0, 0, nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nomor WhatsApp valid wajib diisi untuk menukar poin loyalitas.", nil, nil)
	}

	cust, err := qtx.GetCustomerByTenantAndPhone(ctx, db.GetCustomerByTenantAndPhoneParams{
		TenantID:  tenantID,
		PhoneE164: normPhone,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, 0, nil, response.NewAppError(http.StatusUnprocessableEntity, "INSUFFICIENT_POINTS", "Nomor WhatsApp Anda belum memiliki saldo poin.", nil, err)
		}
		return 0, 0, nil, fmt.Errorf("crm.RedeemLoyaltyPointsTx: lookup customer: %w", err)
	}

	// Cap points so customer never over-burns points beyond remaining bill amount.
	if maxDiscountIDR > 0 {
		maxUsefulPoints := (maxDiscountIDR + idrPerPoint - 1) / idrPerPoint
		if pointsToRedeem > maxUsefulPoints {
			pointsToRedeem = maxUsefulPoints
		}
	}
	if pointsToRedeem <= 0 {
		return 0, 0, nil, nil
	}

	if _, err := qtx.DecrementCustomerPointsAtomic(ctx, db.DecrementCustomerPointsAtomicParams{
		CustomerID: cust.ID,
		Points:     pointsToRedeem,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, 0, nil, response.NewAppError(
				http.StatusUnprocessableEntity,
				"INSUFFICIENT_POINTS",
				fmt.Sprintf("Saldo poin tidak mencukupi (tersedia %d poin).", cust.PointsBalance),
				map[string]any{"available_points": cust.PointsBalance},
				err,
			)
		}
		return 0, 0, nil, fmt.Errorf("crm.RedeemLoyaltyPointsTx: deduct points: %w", err)
	}

	if _, err := qtx.InsertPointLedger(ctx, db.InsertPointLedgerParams{
		OutletID:    outletID,
		CustomerID:  cust.ID,
		OrderID:     orderID,
		DeltaPoints: -pointsToRedeem,
		Reason:      "REDEEM",
	}); err != nil {
		return 0, 0, nil, fmt.Errorf("crm.RedeemLoyaltyPointsTx: insert redeem ledger: %w", err)
	}

	disc := pointsToRedeem * idrPerPoint
	if maxDiscountIDR > 0 && disc > maxDiscountIDR {
		disc = maxDiscountIDR
	}
	cid := cust.ID
	return pointsToRedeem, disc, &cid, nil
}

// GetPublicLoyaltyByPhone returns current points and history for a guest phone number.
func (s *Service) GetPublicLoyaltyByPhone(ctx context.Context, slug, rawPhone string) (*PublicLoyaltyResponse, error) {
	normPhone, ok := validator.NormalizeIndonesianPhone(rawPhone)
	if !ok {
		return nil, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format nomor WhatsApp tidak valid (contoh: 0812xxxxxxxx).", nil, nil)
	}

	outletRow, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("crm.GetPublicLoyaltyByPhone: lookup outlet: %w", err)
	}

	settingsCfg := outlet.DefaultQSRConfig()
	if sRow, sErr := s.queries.GetOutletSettings(ctx, outletRow.ID); sErr == nil {
		if parsed, pErr := outlet.ParseSettingsConfig(sRow.Config); pErr == nil {
			settingsCfg = parsed
		}
	}
	stampTarget := settingsCfg.StampCard.TargetStamps
	if stampTarget <= 0 {
		stampTarget = 10
	}

	cust, err := s.queries.GetCustomerByTenantAndPhone(ctx, db.GetCustomerByTenantAndPhoneParams{
		TenantID:  outletRow.TenantID,
		PhoneE164: normPhone,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return &PublicLoyaltyResponse{
				Found:            false,
				PhoneE164:        normPhone,
				PointsBalance:    0,
				StampsCount:      0,
				StampCardEnabled: settingsCfg.StampCard.Enabled,
				StampTarget:      stampTarget,
				StampRewardText:  settingsCfg.StampCard.RewardText,
				RecentLedgers:    []db.PointLedger{},
			}, nil
		}
		return nil, fmt.Errorf("crm.GetPublicLoyaltyByPhone: lookup customer: %w", err)
	}

	ledgers, err := s.queries.ListPointLedgersByCustomer(ctx, db.ListPointLedgersByCustomerParams{
		OutletID:   outletRow.ID,
		CustomerID: cust.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("crm.GetPublicLoyaltyByPhone: list ledgers: %w", err)
	}

	return &PublicLoyaltyResponse{
		Found:            true,
		PhoneE164:        cust.PhoneE164,
		Name:             cust.Name,
		PointsBalance:    cust.PointsBalance,
		StampsCount:      cust.StampsCount,
		StampCardEnabled: settingsCfg.StampCard.Enabled,
		StampTarget:      stampTarget,
		StampRewardText:  settingsCfg.StampCard.RewardText,
		RecentLedgers:    ledgers,
	}, nil
}

// ListCustomers returns UU PDP data-minimized customers for an outlet in Admin.
func (s *Service) ListCustomers(ctx context.Context, outletID uuid.UUID) ([]CustomerSummary, error) {
	rows, err := s.queries.ListCustomersByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("crm.ListCustomers: %w", err)
	}
	out := make([]CustomerSummary, 0, len(rows))
	for _, r := range rows {
		out = append(out, CustomerSummary{
			ID:            r.ID,
			Name:          r.Name,
			PhoneMasked:   maskPhoneForPDP(r.PhoneE164),
			PointsBalance: r.PointsBalance,
			StampsCount:   r.StampsCount,
			IsAnonymized:  r.AnonymizedAt != nil,
			AnonymizedAt:  r.AnonymizedAt,
			CreatedAt:     r.CreatedAt,
			UpdatedAt:     r.UpdatedAt,
		})
	}
	return out, nil
}

// AnonymizeCustomer fulfills UU PDP No. 27/2022 Right-to-Erasure while preserving order accounting.
func (s *Service) AnonymizeCustomer(ctx context.Context, outletID, customerID uuid.UUID) (*CustomerSummary, error) {
	existing, err := s.queries.GetCustomerByIDAndOutlet(ctx, db.GetCustomerByIDAndOutletParams{
		OutletID: outletID,
		ID:       customerID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Data pelanggan tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("crm.AnonymizeCustomer: lookup customer: %w", err)
	}
	oldPhone := existing.PhoneE164
	if strings.HasPrefix(oldPhone, "ANON-") {
		oldPhone = ""
	}

	updated, err := s.queries.AnonymizeCustomerByOutlet(ctx, db.AnonymizeCustomerByOutletParams{
		OutletID: outletID,
		ID:       customerID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Data pelanggan tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("crm.AnonymizeCustomer: anonymize customer: %w", err)
	}
	if err := s.queries.AnonymizeOrderCustomerPII(ctx, db.AnonymizeOrderCustomerPIIParams{
		OutletID:   outletID,
		CustomerID: &customerID,
		PhoneE164:  oldPhone,
	}); err != nil {
		return nil, fmt.Errorf("crm.AnonymizeCustomer: scrub order PII: %w", err)
	}
	return &CustomerSummary{
		ID:            updated.ID,
		Name:          updated.Name,
		PhoneMasked:   maskPhoneForPDP(updated.PhoneE164),
		PointsBalance: updated.PointsBalance,
		StampsCount:   updated.StampsCount,
		IsAnonymized:  updated.AnonymizedAt != nil,
		AnonymizedAt:  updated.AnonymizedAt,
		CreatedAt:     updated.CreatedAt,
		UpdatedAt:     updated.UpdatedAt,
	}, nil
}

// EnqueueReceiptNotification queues an async WAHA digital receipt + loyalty points message.
func (s *Service) EnqueueReceiptNotification(ctx context.Context, payload SendWahaReceiptPayload) {
	if s.asynqClient == nil || payload.PhoneE164 == "" {
		return
	}
	task, err := NewSendWahaReceiptTask(payload)
	if err != nil {
		if s.log != nil {
			s.log.Warn("crm.EnqueueReceiptNotification: build task failed", "err", err)
		}
		return
	}
	if _, err := s.asynqClient.EnqueueContext(ctx, task, asynq.MaxRetry(3)); err != nil && s.log != nil {
		s.log.Warn("crm.EnqueueReceiptNotification: enqueue failed", "order_number", payload.OrderNumber, "err", err)
	}
}

// SendWahaText sends a single WhatsApp text message via the outlet's configured WAHA server.
func (s *Service) SendWahaText(ctx context.Context, outletID uuid.UUID, rawPhone, text string) error {
	normPhone, ok := validator.NormalizeIndonesianPhone(rawPhone)
	if !ok {
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nomor WhatsApp tujuan tidak valid.", nil, nil)
	}

	wahaCfg, err := s.queries.GetOutletWahaConfig(ctx, outletID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "WAHA belum dikonfigurasi pada outlet ini.", nil, err)
		}
		return fmt.Errorf("crm.SendWahaText: lookup config: %w", err)
	}
	if !wahaCfg.IsEnabled || strings.TrimSpace(wahaCfg.ApiUrl) == "" {
		return response.NewAppError(http.StatusUnprocessableEntity, "MODE_RULE_VIOLATION", "Integrasi WAHA outlet sedang nonaktif.", nil, nil)
	}

	apiKey, err := s.crypto.Decrypt(wahaCfg.EncryptedApiKey)
	if err != nil {
		return fmt.Errorf("crm.SendWahaText: decrypt api key: %w", err)
	}

	bodyBytes, err := json.Marshal(map[string]string{
		"session": wahaCfg.SessionName,
		"chatId":  normPhone + "@c.us",
		"text":    strings.TrimSpace(text),
	})
	if err != nil {
		return fmt.Errorf("crm.SendWahaText: marshal body: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(wahaCfg.ApiUrl, "/")+"/api/sendText", bytes.NewReader(bodyBytes))
	if err != nil {
		return fmt.Errorf("crm.SendWahaText: build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if apiKey != "" {
		req.Header.Set("X-Api-Key", apiKey)
	}

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("crm.SendWahaText: send request: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && s.log != nil {
			s.log.Warn("crm.SendWahaText: close response body", "err", closeErr)
		}
	}()

	if resp.StatusCode >= 400 {
		msgBytes, readErr := io.ReadAll(io.LimitReader(resp.Body, 4096))
		if readErr != nil {
			return fmt.Errorf("crm.SendWahaText: waha HTTP %d (read body err: %w)", resp.StatusCode, readErr)
		}
		return fmt.Errorf("crm.SendWahaText: waha HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msgBytes)))
	}
	return nil
}

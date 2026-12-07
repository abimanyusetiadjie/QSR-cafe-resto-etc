package payment

import (
	"bytes"
	"context"
	"crypto/sha512"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

// QRISChargeRequest contains integer IDR inputs to generate a dynamic QRIS invoice.
type QRISChargeRequest struct {
	OrderNumber   string
	AmountIDR     int64
	ExpiryMinutes int
	Acquirer      string
	MerchantName  string
}

// QRISChargeResult is returned by payment gateway adapters.
type QRISChargeResult struct {
	Provider            string
	ExternalReferenceID string
	QRISString          string
	ExpiresAt           time.Time
}

// Gateway abstracts Midtrans, Xendit, and local simulator adapters.
type Gateway interface {
	CreateQRIS(ctx context.Context, req QRISChargeRequest) (*QRISChargeResult, error)
}

// MidtransGateway integrates with Midtrans Core API v2 (/v2/charge).
type MidtransGateway struct {
	ServerKey    string
	IsProduction bool
	HTTPClient   *http.Client
}

// CreateQRIS generates a dynamic QRIS via Midtrans Core API.
func (g *MidtransGateway) CreateQRIS(ctx context.Context, req QRISChargeRequest) (*QRISChargeResult, error) {
	baseURL := "https://api.sandbox.midtrans.com/v2"
	if g.IsProduction {
		baseURL = "https://api.midtrans.com/v2"
	}
	acquirer := strings.TrimSpace(req.Acquirer)
	if acquirer == "" {
		acquirer = "gopay"
	}
	expiry := req.ExpiryMinutes
	if expiry <= 0 {
		expiry = 10
	}

	payload := map[string]any{
		"payment_type": "qris",
		"transaction_details": map[string]any{
			"order_id":     req.OrderNumber,
			"gross_amount": req.AmountIDR,
		},
		"qris": map[string]any{
			"acquirer": acquirer,
		},
		"custom_expiry": map[string]any{
			"expiry_duration": expiry,
			"unit":            "minute",
		},
	}

	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("payment.MidtransGateway.CreateQRIS: marshal: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/charge", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, fmt.Errorf("payment.MidtransGateway.CreateQRIS: build request: %w", err)
	}
	authVal := base64.StdEncoding.EncodeToString([]byte(g.ServerKey + ":"))
	httpReq.Header.Set("Authorization", "Basic "+authVal)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "application/json")

	client := g.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 12 * time.Second}
	}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("payment.MidtransGateway.CreateQRIS: do request: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil {
			slog.Default().Warn("payment.MidtransGateway.CreateQRIS: close body failed", "err", closeErr)
		}
	}()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("payment.MidtransGateway.CreateQRIS: read body: %w", err)
	}

	var parsed struct {
		StatusCode    string `json:"status_code"`
		StatusMessage string `json:"status_message"`
		OrderID       string `json:"order_id"`
		TransactionID string `json:"transaction_id"`
		QRString      string `json:"qr_string"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return nil, fmt.Errorf("payment.MidtransGateway.CreateQRIS: unmarshal response: %w", err)
	}
	if resp.StatusCode >= 400 || (parsed.StatusCode != "200" && parsed.StatusCode != "201") {
		return nil, fmt.Errorf("payment.MidtransGateway.CreateQRIS: gateway rejected (%s): %s", parsed.StatusCode, parsed.StatusMessage)
	}

	refID := parsed.OrderID
	if refID == "" {
		refID = req.OrderNumber
	}

	return &QRISChargeResult{
		Provider:            "MIDTRANS",
		ExternalReferenceID: refID,
		QRISString:          parsed.QRString,
		ExpiresAt:           time.Now().UTC().Add(time.Duration(expiry) * time.Minute),
	}, nil
}

// XenditGateway integrates with Xendit QR Codes API (v2).
type XenditGateway struct {
	SecretKey  string
	HTTPClient *http.Client
}

// CreateQRIS generates a dynamic QRIS via Xendit /qr_codes.
func (g *XenditGateway) CreateQRIS(ctx context.Context, req QRISChargeRequest) (*QRISChargeResult, error) {
	expiry := req.ExpiryMinutes
	if expiry <= 0 {
		expiry = 10
	}
	expiresAt := time.Now().UTC().Add(time.Duration(expiry) * time.Minute)

	payload := map[string]any{
		"reference_id": req.OrderNumber,
		"type":         "DYNAMIC",
		"currency":     "IDR",
		"amount":       req.AmountIDR,
		"expires_at":   expiresAt.Format(time.RFC3339),
	}

	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("payment.XenditGateway.CreateQRIS: marshal: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.xendit.co/qr_codes", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, fmt.Errorf("payment.XenditGateway.CreateQRIS: build request: %w", err)
	}
	authVal := base64.StdEncoding.EncodeToString([]byte(g.SecretKey + ":"))
	httpReq.Header.Set("Authorization", "Basic "+authVal)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("api-version", "2022-07-31")

	client := g.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 12 * time.Second}
	}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("payment.XenditGateway.CreateQRIS: do request: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil {
			slog.Default().Warn("payment.MidtransGateway.CreateQRIS: close body failed", "err", closeErr)
		}
	}()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("payment.XenditGateway.CreateQRIS: read body: %w", err)
	}

	var parsed struct {
		ID          string `json:"id"`
		ReferenceID string `json:"reference_id"`
		QRString    string `json:"qr_string"`
		Message     string `json:"message"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return nil, fmt.Errorf("payment.XenditGateway.CreateQRIS: unmarshal response: %w", err)
	}
	if resp.StatusCode >= 400 || parsed.QRString == "" {
		return nil, fmt.Errorf("payment.XenditGateway.CreateQRIS: gateway rejected (%d): %s", resp.StatusCode, parsed.Message)
	}

	refID := parsed.ReferenceID
	if refID == "" {
		refID = req.OrderNumber
	}

	return &QRISChargeResult{
		Provider:            "XENDIT",
		ExternalReferenceID: refID,
		QRISString:          parsed.QRString,
		ExpiresAt:           expiresAt,
	}, nil
}

// SimulatorGateway produces a deterministic EMVCo-style test QRIS payload in development mode
// when an outlet has not configured live Midtrans/Xendit credentials yet.
type SimulatorGateway struct {
	ProviderName string
}

// CreateQRIS creates a local test QRIS string with valid CRC16-CCITT checksum.
func (g *SimulatorGateway) CreateQRIS(_ context.Context, req QRISChargeRequest) (*QRISChargeResult, error) {
	expiry := req.ExpiryMinutes
	if expiry <= 0 {
		expiry = 10
	}
	provider := g.ProviderName
	if provider == "" {
		provider = "MIDTRANS"
	}
	merchant := strings.ToUpper(strings.TrimSpace(req.MerchantName))
	if merchant == "" {
		merchant = "QSR DEMO OUTLET"
	}
	if len(merchant) > 25 {
		merchant = merchant[:25]
	}

	qrString := buildTestEMVCoQRIS(merchant, req.OrderNumber, req.AmountIDR)
	return &QRISChargeResult{
		Provider:            provider,
		ExternalReferenceID: req.OrderNumber,
		QRISString:          qrString,
		ExpiresAt:           time.Now().UTC().Add(time.Duration(expiry) * time.Minute),
	}, nil
}

// VerifyMidtransSignature validates SHA-512(order_id + status_code + gross_amount + server_key)
// using constant-time comparison to prevent timing side-channel attacks.
func VerifyMidtransSignature(orderID, statusCode, grossAmount, serverKey, signatureKey string) bool {
	if orderID == "" || statusCode == "" || grossAmount == "" || serverKey == "" || signatureKey == "" {
		return false
	}
	sum := sha512.Sum512([]byte(orderID + statusCode + grossAmount + serverKey))
	expected := hex.EncodeToString(sum[:])
	provided := strings.ToLower(strings.TrimSpace(signatureKey))
	return subtle.ConstantTimeCompare([]byte(expected), []byte(provided)) == 1
}

// VerifyXenditCallbackToken validates Xendit x-callback-token in constant time.
func VerifyXenditCallbackToken(expectedToken, providedToken string) bool {
	if expectedToken == "" || providedToken == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(expectedToken), []byte(strings.TrimSpace(providedToken))) == 1
}

func tlv(tag, val string) string {
	return fmt.Sprintf("%s%02d%s", tag, len(val), val)
}

func crc16CCITT(input string) string {
	var crc uint16 = 0xFFFF
	for i := 0; i < len(input); i++ {
		crc ^= uint16(input[i]) << 8
		for j := 0; j < 8; j++ {
			if (crc & 0x8000) != 0 {
				crc = (crc << 1) ^ 0x1021
			} else {
				crc <<= 1
			}
		}
	}
	return fmt.Sprintf("%04X", crc)
}

func buildTestEMVCoQRIS(merchantName, orderRef string, amountIDR int64) string {
	merchantAcc := tlv("00", "ID.CO.QRIS.WWW") + tlv("02", "ID1026000000001") + tlv("03", "UMI")
	refVal := orderRef
	if len(refVal) > 25 {
		refVal = refVal[:25]
	}
	additional := tlv("05", refVal)
	body := tlv("00", "01") +
		tlv("01", "12") +
		tlv("51", merchantAcc) +
		tlv("52", "5812") +
		tlv("53", "360") +
		tlv("54", fmt.Sprintf("%d", amountIDR)) +
		tlv("58", "ID") +
		tlv("59", merchantName) +
		tlv("60", "JAKARTA") +
		tlv("62", additional) +
		"6304"
	return body + crc16CCITT(body)
}

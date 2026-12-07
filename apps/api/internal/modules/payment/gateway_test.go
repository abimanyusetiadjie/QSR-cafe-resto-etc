package payment

import (
	"context"
	"crypto/sha512"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"qsr-o2o/api/internal/pkg/logger"
)

func computeMidtransSig(orderID, statusCode, grossAmount, serverKey string) string {
	sum := sha512.Sum512([]byte(orderID + statusCode + grossAmount + serverKey))
	return hex.EncodeToString(sum[:])
}

func TestVerifyMidtransSignature(t *testing.T) {
	serverKey := "SB-Mid-server-TestKey12345"
	orderID := "ORD-20261206-0001-ABCD"
	statusCode := "200"
	grossAmount := "23100.00"
	validSig := computeMidtransSig(orderID, statusCode, grossAmount, serverKey)

	if !VerifyMidtransSignature(orderID, statusCode, grossAmount, serverKey, validSig) {
		t.Fatalf("expected valid Midtrans SHA-512 signature to pass")
	}
	if !VerifyMidtransSignature(orderID, statusCode, grossAmount, serverKey, strings.ToUpper(validSig)) {
		t.Fatalf("expected uppercase hex Midtrans signature to pass")
	}
	if VerifyMidtransSignature(orderID, statusCode, "99999.00", serverKey, validSig) {
		t.Fatalf("tampered gross_amount must fail signature check")
	}
	if VerifyMidtransSignature(orderID, statusCode, grossAmount, "wrong-key", validSig) {
		t.Fatalf("wrong server key must fail signature check")
	}
	if VerifyMidtransSignature(orderID, statusCode, grossAmount, serverKey, "") {
		t.Fatalf("empty signature must fail signature check")
	}
}

func TestVerifyXenditCallbackToken(t *testing.T) {
	if !VerifyXenditCallbackToken("xnd_cb_secret_token_123", "xnd_cb_secret_token_123") {
		t.Fatalf("expected matching Xendit callback token to pass")
	}
	if VerifyXenditCallbackToken("xnd_cb_secret_token_123", "xnd_cb_wrong") {
		t.Fatalf("expected mismatched Xendit callback token to fail")
	}
	if VerifyXenditCallbackToken("", "anything") {
		t.Fatalf("expected empty expected token to fail")
	}
}

func TestSimulatorGatewayCreatesValidCRC16QRIS(t *testing.T) {
	gw := &SimulatorGateway{ProviderName: "MIDTRANS"}
	res, err := gw.CreateQRIS(context.Background(), QRISChargeRequest{
		OrderNumber:   "ORD-20261206-0001-ABCD",
		AmountIDR:     25500,
		ExpiryMinutes: 10,
		MerchantName:  "Kedai Mie Nusantara",
	})
	if err != nil {
		t.Fatalf("SimulatorGateway.CreateQRIS failed: %v", err)
	}
	if len(res.QRISString) < 20 {
		t.Fatalf("unexpected short QRIS string: %q", res.QRISString)
	}
	prefix := res.QRISString[:len(res.QRISString)-4]
	gotCRC := res.QRISString[len(res.QRISString)-4:]
	wantCRC := crc16CCITT(prefix)
	if gotCRC != wantCRC {
		t.Fatalf("invalid CRC16 checksum: got %s, want %s", gotCRC, wantCRC)
	}
}

func TestWebhookHandlersRejectMissingAuthBeforeDB(t *testing.T) {
	log := logger.New("test")
	svc := NewService(nil, nil, "test", log)
	h := NewHandler(svc, log)

	r := chi.NewRouter()
	r.Post("/webhooks/midtrans/{outlet_id}", h.MidtransWebhook)
	r.Post("/webhooks/xendit/{outlet_id}", h.XenditWebhook)

	oid := uuid.New().String()

	// Midtrans missing signature_key must return 401 before touching DB.
	req1 := httptest.NewRequest(http.MethodPost, "/webhooks/midtrans/"+oid, strings.NewReader(`{"order_id":"ORD-1","transaction_status":"settlement"}`))
	rec1 := httptest.NewRecorder()
	r.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusUnauthorized {
		t.Fatalf("Midtrans missing signature status = %d, want 401", rec1.Code)
	}

	// Xendit missing x-callback-token must return 401 before touching DB.
	req2 := httptest.NewRequest(http.MethodPost, "/webhooks/xendit/"+oid, strings.NewReader(`{"event":"qr.payment"}`))
	rec2 := httptest.NewRecorder()
	r.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusUnauthorized {
		t.Fatalf("Xendit missing callback token status = %d, want 401", rec2.Code)
	}
}

-- name: CreatePayment :one
INSERT INTO payments (
    outlet_id, order_id, shift_id, method, provider, status, amount_idr,
    cash_received_idr, cash_change_idr, external_reference_id, qris_string, qris_expires_at, manual_ref_number
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
)
RETURNING *;

-- name: ListPaymentsByOrder :many
SELECT * FROM payments
WHERE outlet_id = $1 AND order_id = $2
ORDER BY created_at DESC;

-- name: GetPaymentByExternalRef :one
SELECT * FROM payments
WHERE outlet_id = $1 AND provider = $2 AND external_reference_id = $3
LIMIT 1;

-- name: MarkPaymentPaid :one
UPDATE payments
SET
    status = 'PAID',
    paid_at = COALESCE(paid_at, NOW()),
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND status = 'PENDING'
RETURNING *;

-- name: MarkPendingPaymentsExpiredByOrder :exec
UPDATE payments
SET
    status = 'EXPIRED',
    updated_at = NOW()
WHERE outlet_id = $1 AND order_id = $2 AND status = 'PENDING';

-- name: InsertWebhookEventIdempotent :execrows
INSERT INTO webhook_events (
    outlet_id, provider, external_event_id, signature_verified, payload
) VALUES (
    $1, $2, $3, $4, $5
)
ON CONFLICT (provider, external_event_id) DO NOTHING;

-- name: MarkWebhookEventProcessed :exec
UPDATE webhook_events
SET processed_at = NOW()
WHERE provider = $1 AND external_event_id = $2;

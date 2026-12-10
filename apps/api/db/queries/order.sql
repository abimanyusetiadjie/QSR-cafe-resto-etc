-- name: InsertIdempotencyKeyIfAbsent :execrows
INSERT INTO idempotency_keys (outlet_id, key, request_hash, status, expires_at)
VALUES ($1, $2, $3, 'IN_PROGRESS', $4)
ON CONFLICT (outlet_id, key) DO NOTHING;

-- name: GetIdempotencyKey :one
SELECT * FROM idempotency_keys
WHERE outlet_id = $1 AND key = $2
LIMIT 1;

-- name: CompleteIdempotencyKey :exec
UPDATE idempotency_keys
SET
    status = 'COMPLETED',
    response_status_code = $3,
    response_body = $4
WHERE outlet_id = $1 AND key = $2;

-- name: DeleteIdempotencyKey :exec
DELETE FROM idempotency_keys
WHERE outlet_id = $1 AND key = $2 AND status = 'IN_PROGRESS';

-- name: PurgeExpiredIdempotencyKeys :execrows
DELETE FROM idempotency_keys
WHERE expires_at < NOW();

-- name: NextOutletQueueNumber :one
INSERT INTO outlet_daily_sequences (outlet_id, business_date, last_queue_number)
VALUES ($1, $2, 1)
ON CONFLICT (outlet_id, business_date)
DO UPDATE SET last_queue_number = outlet_daily_sequences.last_queue_number + 1
RETURNING last_queue_number;

-- name: NextOutletEventSequence :one
INSERT INTO outlet_event_sequences (outlet_id, last_sequence_id)
VALUES ($1, 1)
ON CONFLICT (outlet_id)
DO UPDATE SET last_sequence_id = outlet_event_sequences.last_sequence_id + 1
RETURNING last_sequence_id;

-- name: CreateOrder :one
INSERT INTO orders (
    outlet_id, order_number, queue_number, order_channel, billing_mode, status, payment_status,
    table_id, table_session_id, customer_id, shift_id, parent_order_id,
    customer_name, customer_phone, pickup_eta_at,
    subtotal_idr, discount_idr, service_charge_idr, tax_pb1_idr, rounding_idr, grand_total_idr,
    paid_total_idr, offline_client_id, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7,
    $8, $9, $10, $11, $12,
    $13, $14, $15,
    $16, $17, $18, $19, $20, $21,
    $22, $23, $24
)
RETURNING *;

-- name: GetOrderByNumberAndOutlet :one
SELECT * FROM orders
WHERE outlet_id = $1 AND order_number = $2
LIMIT 1;

-- name: GetOrderByIDAndOutlet :one
SELECT * FROM orders
WHERE outlet_id = $1 AND id = $2
LIMIT 1;

-- name: MarkOrderPaid :one
UPDATE orders
SET
    payment_status = 'PAID',
    paid_total_idr = $3,
    status = CASE WHEN status = 'AWAITING_PAYMENT' THEN 'IN_PROGRESS' ELSE status END,
    paid_at = COALESCE(paid_at, NOW()),
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: MarkOrderExpiredIfAwaitingPayment :one
UPDATE orders
SET
    status = 'EXPIRED',
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND status = 'AWAITING_PAYMENT' AND payment_status = 'UNPAID'
RETURNING *;

-- name: CreateOrderItem :one
INSERT INTO order_items (
    outlet_id, order_id, product_id, station_id, vendor_id, batch_no,
    product_name_snapshot, unit_price_idr, modifier_total_idr, quantity, line_total_idr, notes,
    pricing_unit_snapshot, weight_grams, weight_confirmed
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
    COALESCE(NULLIF(sqlc.arg(pricing_unit_snapshot)::text, ''), 'PORTION'),
    sqlc.arg(weight_grams)::int,
    sqlc.arg(weight_confirmed)::boolean
)
RETURNING *;

-- name: ListOrderItemsByOrder :many
SELECT * FROM order_items
WHERE outlet_id = $1 AND order_id = $2
ORDER BY created_at ASC;

-- name: CreateOrderItemModifier :one
INSERT INTO order_item_modifiers (
    outlet_id, order_item_id, modifier_id,
    modifier_group_name_snapshot, modifier_name_snapshot, price_delta_idr
) VALUES (
    $1, $2, $3, $4, $5, $6
)
RETURNING *;

-- name: ListOrderItemModifiersByOrder :many
SELECT oim.*
FROM order_item_modifiers oim
INNER JOIN order_items oi ON oi.id = oim.order_item_id
WHERE oi.outlet_id = $1 AND oi.order_id = $2
ORDER BY oim.id ASC;

-- name: UpdateOrderPromoMetadata :exec
UPDATE orders
SET
    voucher_id = $3,
    voucher_code = $4,
    loyalty_points_redeemed = $5,
    loyalty_discount_idr = $6,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2;

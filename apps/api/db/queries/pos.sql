-- name: ListOpenTableSessionsByOutlet :many
SELECT * FROM table_sessions
WHERE outlet_id = $1 AND status = 'OPEN'
ORDER BY opened_at ASC;

-- name: GetTableSessionByIDAndOutlet :one
SELECT * FROM table_sessions
WHERE outlet_id = $1 AND id = $2
LIMIT 1;

-- name: GetOpenTableSessionByTableID :one
SELECT * FROM table_sessions
WHERE outlet_id = $1 AND table_id = $2 AND status = 'OPEN'
LIMIT 1;

-- name: CreateTableSession :one
INSERT INTO table_sessions (
    outlet_id, table_id, session_token, pin_code, status, guest_count, opened_by_user_id, expires_at
) VALUES (
    $1, $2, $3, $4, 'OPEN', $5, $6, $7
)
RETURNING *;

-- name: MoveTableSession :one
UPDATE table_sessions
SET table_id = $3
WHERE outlet_id = $1 AND id = $2 AND status = 'OPEN'
RETURNING *;

-- name: MarkTableSessionMerged :one
UPDATE table_sessions
SET
    status = 'MERGED',
    merged_into_session_id = $3,
    closed_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND status = 'OPEN'
RETURNING *;

-- name: CloseTableSession :one
UPDATE table_sessions
SET
    status = 'CLOSED',
    closed_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND status = 'OPEN'
RETURNING *;

-- name: UpdateOrdersTableForSession :exec
UPDATE orders
SET table_id = $3, updated_at = NOW()
WHERE outlet_id = $1 AND table_session_id = $2 AND status IN ('OPEN', 'AWAITING_PAYMENT', 'IN_PROGRESS', 'READY');

-- name: MoveOrderToTableSession :exec
UPDATE orders
SET table_session_id = $3, table_id = $4, updated_at = NOW()
WHERE outlet_id = $1 AND id = $2;

-- name: GetOpenOrderByTableSession :one
SELECT * FROM orders
WHERE outlet_id = $1
  AND table_session_id = $2
  AND payment_status <> 'PAID'
  AND status IN ('OPEN', 'IN_PROGRESS', 'READY', 'AWAITING_PAYMENT')
ORDER BY created_at ASC
LIMIT 1;

-- name: ListActivePOSOrdersByOutlet :many
SELECT * FROM orders
WHERE outlet_id = $1
  AND status IN ('OPEN', 'AWAITING_PAYMENT', 'IN_PROGRESS', 'READY')
ORDER BY created_at DESC
LIMIT 100;

-- name: GetOrderByOfflineClientID :one
SELECT * FROM orders
WHERE outlet_id = $1 AND offline_client_id = $2
LIMIT 1;

-- name: GetMaxBatchNoByOrder :one
SELECT COALESCE(MAX(batch_no), 0)::smallint AS max_batch_no
FROM order_items
WHERE outlet_id = $1 AND order_id = $2;

-- name: ReassignOrderItemsToOrder :exec
UPDATE order_items
SET order_id = $3
WHERE outlet_id = $1 AND order_id = $2 AND status = 'ACTIVE';

-- name: MoveSpecificOrderItemsToOrder :execrows
UPDATE order_items
SET order_id = $3
WHERE outlet_id = $1
  AND order_id = $2
  AND id = ANY(sqlc.arg(item_ids)::uuid[])
  AND status = 'ACTIVE';

-- name: UpdateOrderTotals :one
UPDATE orders
SET
    subtotal_idr = $3,
    discount_idr = $4,
    service_charge_idr = $5,
    tax_pb1_idr = $6,
    rounding_idr = $7,
    grand_total_idr = $8,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: RecordOrderPaymentProgress :one
UPDATE orders
SET
    paid_total_idr = $3,
    payment_status = $4,
    status = $5,
    paid_at = CASE WHEN $4 = 'PAID' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: GetOrderItemByIDAndOrder :one
SELECT * FROM order_items
WHERE outlet_id = $1 AND order_id = $2 AND id = $3
LIMIT 1;

-- name: VoidOrderItemByID :one
UPDATE order_items
SET status = 'VOIDED', voided_at = NOW()
WHERE outlet_id = $1 AND order_id = $2 AND id = $3 AND status = 'ACTIVE'
RETURNING *;

-- name: VoidAllActiveOrderItems :many
UPDATE order_items
SET status = 'VOIDED', voided_at = NOW()
WHERE outlet_id = $1 AND order_id = $2 AND status = 'ACTIVE'
RETURNING *;

-- name: CancelOrderByOutlet :one
UPDATE orders
SET status = 'CANCELLED', updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: CreateVoidAudit :one
INSERT INTO void_audits (
    outlet_id, order_id, order_item_id, action_type, amount_idr, reason,
    requested_by_user_id, authorized_by_manager_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8
)
RETURNING *;

-- name: ListVoidAuditsByOutlet :many
SELECT va.*, req.full_name AS requested_by_name, mgr.full_name AS authorized_by_name, o.order_number
FROM void_audits va
INNER JOIN users req ON req.id = va.requested_by_user_id
INNER JOIN users mgr ON mgr.id = va.authorized_by_manager_id
INNER JOIN orders o ON o.id = va.order_id
WHERE va.outlet_id = $1
ORDER BY va.created_at DESC
LIMIT 100;

-- name: ListManagersWithPinByOutlet :many
SELECT * FROM users
WHERE is_active = TRUE
  AND manager_pin_hash IS NOT NULL
  AND role IN ('owner', 'manager')
  AND (outlet_id = $1 OR (role = 'owner' AND tenant_id = (SELECT tenant_id FROM outlets WHERE outlets.id = $1)));

-- name: ListActiveOrdersByTableSession :many
SELECT * FROM orders
WHERE outlet_id = $1
  AND table_session_id = $2
  AND status IN ('OPEN', 'AWAITING_PAYMENT', 'IN_PROGRESS', 'READY')
ORDER BY created_at ASC;

-- name: ListActiveUnpaidOrdersByTableID :many
SELECT * FROM orders
WHERE outlet_id = $1
  AND table_id = $2
  AND billing_mode = 'OPEN_BILL'
  AND payment_status <> 'PAID'
  AND status IN ('OPEN', 'AWAITING_PAYMENT', 'IN_PROGRESS', 'READY')
ORDER BY created_at ASC;

-- name: SetDiningTableCleaningStatus :one
UPDATE dining_tables
SET cleaning_status = $3, updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: CancelTableSession :one
UPDATE table_sessions
SET
    status = 'CANCELLED',
    closed_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND status = 'OPEN'
RETURNING *;

-- name: UpdateTableSessionDeposit :one
UPDATE table_sessions
SET
    down_payment_idr = $3,
    guest_notes = $4
WHERE outlet_id = $1 AND id = $2 AND status = 'OPEN'
RETURNING *;

-- name: IncrementTableSessionDPApplied :one
UPDATE table_sessions
SET dp_applied_idr = dp_applied_idr + sqlc.arg(delta_dp_idr)::bigint
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: IncrementOrderPrebillPrintCount :one
UPDATE orders
SET
    prebill_print_count = prebill_print_count + 1,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING prebill_print_count;

-- name: CreateTableServiceCall :one
INSERT INTO table_service_calls (
    outlet_id, table_id, table_session_id, table_label, call_type, note, status
) VALUES (
    $1, $2, $3, $4, $5, $6, 'OPEN'
)
RETURNING *;

-- name: ListOpenTableServiceCallsByOutlet :many
SELECT * FROM table_service_calls
WHERE outlet_id = $1 AND status = 'OPEN'
ORDER BY created_at ASC
LIMIT 100;

-- name: ResolveTableServiceCall :one
UPDATE table_service_calls
SET
    status = 'RESOLVED',
    resolved_by_user_id = $3,
    resolved_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND status = 'OPEN'
RETURNING *;

-- name: ResolveAllTableServiceCallsByTable :exec
UPDATE table_service_calls
SET
    status = 'RESOLVED',
    resolved_by_user_id = $3,
    resolved_at = NOW()
WHERE outlet_id = $1 AND table_id = $2 AND status = 'OPEN';

-- name: UpdateOrderItemWeight :one
UPDATE order_items
SET
    weight_grams = $4,
    weight_confirmed = TRUE,
    line_total_idr = $5
WHERE outlet_id = $1
  AND order_id = $2
  AND id = $3
  AND status = 'ACTIVE'
  AND pricing_unit_snapshot = 'PER_100G'
RETURNING *;

-- name: MarkOrderItemServed :one
UPDATE order_items
SET
    served_at = CASE WHEN sqlc.arg(is_served)::boolean THEN COALESCE(served_at, NOW()) ELSE NULL END,
    served_by_user_id = CASE WHEN sqlc.arg(is_served)::boolean THEN sqlc.narg(served_by_user_id)::uuid ELSE NULL END
WHERE outlet_id = sqlc.arg(outlet_id)
  AND order_id = sqlc.arg(order_id)
  AND id = sqlc.arg(id)
  AND status = 'ACTIVE'
RETURNING *;

-- name: MarkAllOrderItemsServed :many
UPDATE order_items
SET
    served_at = COALESCE(served_at, NOW()),
    served_by_user_id = COALESCE(served_by_user_id, sqlc.narg(served_by_user_id)::uuid)
WHERE outlet_id = sqlc.arg(outlet_id)
  AND order_id = sqlc.arg(order_id)
  AND status = 'ACTIVE'
  AND served_at IS NULL
RETURNING *;

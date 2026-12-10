-- name: CreateKitchenTicket :one
INSERT INTO kitchen_tickets (
    outlet_id, order_id, station_id, vendor_id, batch_no, queue_number, table_label, status, sequence_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9
)
RETURNING *;

-- name: CreateKitchenTicketItem :exec
INSERT INTO kitchen_ticket_items (outlet_id, kitchen_ticket_id, order_item_id)
VALUES ($1, $2, $3)
ON CONFLICT (kitchen_ticket_id, order_item_id) DO NOTHING;

-- name: GetKitchenTicketByIDAndOutlet :one
SELECT kt.*, ks.name AS station_name, ks.code AS station_code, o.order_number, o.order_channel, o.customer_name
FROM kitchen_tickets kt
INNER JOIN kitchen_stations ks ON ks.id = kt.station_id
INNER JOIN orders o ON o.id = kt.order_id
WHERE kt.outlet_id = $1 AND kt.id = $2
LIMIT 1;

-- name: ListKitchenTicketsByOrder :many
SELECT kt.*, ks.name AS station_name, ks.code AS station_code
FROM kitchen_tickets kt
INNER JOIN kitchen_stations ks ON ks.id = kt.station_id
WHERE kt.outlet_id = $1 AND kt.order_id = $2
ORDER BY kt.queued_at ASC;

-- name: ListActiveKitchenTicketsByOutlet :many
SELECT kt.*, ks.name AS station_name, ks.code AS station_code, o.order_number, o.order_channel, o.customer_name
FROM kitchen_tickets kt
INNER JOIN kitchen_stations ks ON ks.id = kt.station_id
INNER JOIN orders o ON o.id = kt.order_id
WHERE kt.outlet_id = $1
  AND kt.sequence_id > $2
  AND kt.status IN ('QUEUED', 'COOKING', 'READY')
ORDER BY kt.queued_at ASC, kt.sequence_id ASC;

-- name: ListActiveKitchenTicketsByStation :many
SELECT kt.*, ks.name AS station_name, ks.code AS station_code, o.order_number, o.order_channel, o.customer_name
FROM kitchen_tickets kt
INNER JOIN kitchen_stations ks ON ks.id = kt.station_id
INNER JOIN orders o ON o.id = kt.order_id
WHERE kt.outlet_id = $1
  AND kt.station_id = $2
  AND kt.sequence_id > $3
  AND kt.status IN ('QUEUED', 'COOKING', 'READY')
ORDER BY kt.queued_at ASC, kt.sequence_id ASC;

-- name: ListKitchenTicketItemsByTicketIDs :many
SELECT kti.kitchen_ticket_id, oi.id AS order_item_id, oi.product_id, oi.product_name_snapshot,
       oi.quantity, oi.notes, oi.status,
       oi.pricing_unit_snapshot, oi.weight_grams, oi.weight_confirmed, oi.served_at
FROM kitchen_ticket_items kti
INNER JOIN order_items oi ON oi.id = kti.order_item_id
WHERE kti.outlet_id = $1
  AND kti.kitchen_ticket_id = ANY(sqlc.arg(ticket_ids)::uuid[])
ORDER BY oi.created_at ASC;

-- name: ListOrderItemModifiersByItemIDs :many
SELECT *
FROM order_item_modifiers
WHERE outlet_id = $1
  AND order_item_id = ANY(sqlc.arg(order_item_ids)::uuid[])
ORDER BY id ASC;

-- name: UpdateKitchenTicketStatus :one
UPDATE kitchen_tickets
SET
    status = $3,
    sequence_id = $4,
    cooking_started_at = CASE WHEN $3 = 'COOKING' THEN COALESCE(cooking_started_at, NOW()) ELSE cooking_started_at END,
    ready_at = CASE WHEN $3 = 'READY' THEN COALESCE(ready_at, NOW()) ELSE ready_at END,
    served_at = CASE WHEN $3 = 'SERVED' THEN COALESCE(served_at, NOW()) ELSE served_at END,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: UpdateOrderStatusByOutlet :one
UPDATE orders
SET
    status = $3,
    completed_at = CASE WHEN $3 = 'COMPLETED' THEN COALESCE(completed_at, NOW()) ELSE completed_at END,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: ListQueueDisplayOrdersByOutlet :many
SELECT
    o.id AS order_id,
    o.order_number,
    o.queue_number,
    o.order_channel,
    o.customer_name,
    COALESCE(dt.label, '') AS table_label,
    o.status AS order_status,
    BOOL_AND(kt.status = 'READY') AS all_ready,
    BOOL_OR(kt.status IN ('QUEUED', 'COOKING')) AS any_preparing,
    MAX(kt.sequence_id)::bigint AS max_sequence_id,
    MAX(kt.updated_at)::timestamptz AS latest_updated_at
FROM orders o
INNER JOIN kitchen_tickets kt ON kt.order_id = o.id AND kt.outlet_id = o.outlet_id
LEFT JOIN dining_tables dt ON dt.id = o.table_id
WHERE o.outlet_id = $1
  AND kt.status IN ('QUEUED', 'COOKING', 'READY')
GROUP BY o.id, dt.label
ORDER BY latest_updated_at DESC
LIMIT 60;

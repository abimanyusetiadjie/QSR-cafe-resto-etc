-- name: UpsertOutletWahaConfig :one
INSERT INTO outlet_waha_configs (
    outlet_id, is_enabled, api_url, session_name, encrypted_api_key, updated_at
) VALUES (
    $1, $2, $3, $4, $5, NOW()
)
ON CONFLICT (outlet_id)
DO UPDATE SET
    is_enabled = EXCLUDED.is_enabled,
    api_url = EXCLUDED.api_url,
    session_name = EXCLUDED.session_name,
    encrypted_api_key = EXCLUDED.encrypted_api_key,
    updated_at = NOW()
RETURNING *;

-- name: GetOutletWahaConfig :one
SELECT * FROM outlet_waha_configs
WHERE outlet_id = $1
LIMIT 1;

-- name: UpsertCustomerByPhone :one
INSERT INTO customers (tenant_id, outlet_id, phone_e164, name)
VALUES ($1, $2, $3, $4)
ON CONFLICT (tenant_id, phone_e164)
DO UPDATE SET
    name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE customers.name END,
    updated_at = NOW()
RETURNING *;

-- name: GetCustomerByTenantAndPhone :one
SELECT * FROM customers
WHERE tenant_id = $1 AND phone_e164 = $2
LIMIT 1;

-- name: IncrementCustomerPoints :one
UPDATE customers
SET
    points_balance = points_balance + sqlc.arg(delta_points)::bigint,
    updated_at = NOW()
WHERE id = sqlc.arg(customer_id)::uuid
RETURNING *;

-- name: DecrementCustomerPointsAtomic :one
UPDATE customers
SET
    points_balance = points_balance - sqlc.arg(points)::bigint,
    updated_at = NOW()
WHERE id = sqlc.arg(customer_id)::uuid
  AND points_balance >= sqlc.arg(points)::bigint
RETURNING *;

-- name: InsertPointLedger :one
INSERT INTO point_ledgers (outlet_id, customer_id, order_id, delta_points, reason)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: ListPointLedgersByCustomer :many
SELECT * FROM point_ledgers
WHERE outlet_id = $1 AND customer_id = $2
ORDER BY created_at DESC
LIMIT 20;

-- name: IncrementCustomerStamps :one
UPDATE customers
SET
    stamps_count = stamps_count + sqlc.arg(delta_stamps)::integer,
    updated_at = NOW()
WHERE id = sqlc.arg(customer_id)::uuid
RETURNING *;

-- name: ListCustomersByOutlet :many
SELECT * FROM customers
WHERE outlet_id = $1
ORDER BY updated_at DESC
LIMIT 100;

-- name: GetCustomerByIDAndOutlet :one
SELECT * FROM customers
WHERE outlet_id = $1 AND id = $2
LIMIT 1;

-- name: AnonymizeCustomerByOutlet :one
UPDATE customers
SET
    name = 'Pelanggan Teranonimisasi',
    phone_e164 = 'ANON-' || id::text,
    anonymized_at = NOW(),
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: AnonymizeOrderCustomerPII :exec
UPDATE orders
SET
    customer_name = 'Pelanggan Teranonimisasi',
    customer_phone = '',
    updated_at = NOW()
WHERE outlet_id = sqlc.arg(outlet_id)::uuid
  AND (
    customer_id = sqlc.narg(customer_id)::uuid
    OR (sqlc.arg(phone_e164)::text <> '' AND customer_phone = sqlc.arg(phone_e164)::text)
  );

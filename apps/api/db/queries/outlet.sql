-- name: CreateTenant :one
INSERT INTO tenants (name, slug, subscription_plan, subscription_status, max_outlets)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetTenantBySlug :one
SELECT * FROM tenants
WHERE slug = $1
LIMIT 1;

-- name: CreateOutlet :one
INSERT INTO outlets (
    tenant_id, name, slug, timezone, address, phone, brand_primary_hex, logo_url
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8
)
RETURNING *;

-- name: GetOutletByID :one
SELECT * FROM outlets
WHERE id = $1 AND is_active = TRUE
LIMIT 1;

-- name: GetOutletBySlug :one
SELECT * FROM outlets
WHERE slug = $1 AND is_active = TRUE
LIMIT 1;

-- name: UpdateOutletBranding :one
UPDATE outlets
SET
    brand_primary_hex = CASE WHEN sqlc.arg(brand_primary_hex)::text <> '' THEN sqlc.arg(brand_primary_hex)::text ELSE brand_primary_hex END,
    logo_url = sqlc.arg(logo_url)::text,
    updated_at = NOW()
WHERE id = sqlc.arg(outlet_id)::uuid AND is_active = TRUE
RETURNING *;

-- name: UpsertOutletSettings :one
INSERT INTO outlet_settings (outlet_id, config, updated_at)
VALUES ($1, $2, NOW())
ON CONFLICT (outlet_id)
DO UPDATE SET config = EXCLUDED.config, updated_at = NOW()
RETURNING *;

-- name: GetOutletSettings :one
SELECT * FROM outlet_settings
WHERE outlet_id = $1
LIMIT 1;

-- name: UpsertOutletPaymentConfig :one
INSERT INTO outlet_payment_configs (
    outlet_id, provider, is_production, is_active,
    encrypted_server_key, encrypted_client_key, encrypted_webhook_token, qris_acquirer, updated_at
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, NOW()
)
ON CONFLICT (outlet_id, provider)
DO UPDATE SET
    is_production = EXCLUDED.is_production,
    is_active = EXCLUDED.is_active,
    encrypted_server_key = EXCLUDED.encrypted_server_key,
    encrypted_client_key = EXCLUDED.encrypted_client_key,
    encrypted_webhook_token = EXCLUDED.encrypted_webhook_token,
    qris_acquirer = EXCLUDED.qris_acquirer,
    updated_at = NOW()
RETURNING *;

-- name: GetActiveOutletPaymentConfig :one
SELECT * FROM outlet_payment_configs
WHERE outlet_id = $1 AND is_active = TRUE
ORDER BY updated_at DESC
LIMIT 1;

-- name: GetOutletPaymentConfigByProvider :one
SELECT * FROM outlet_payment_configs
WHERE outlet_id = $1 AND provider = $2
LIMIT 1;

-- name: CreateKitchenStation :one
INSERT INTO kitchen_stations (outlet_id, vendor_id, name, code, sort_order)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: ListKitchenStationsByOutlet :many
SELECT * FROM kitchen_stations
WHERE outlet_id = $1 AND is_active = TRUE
ORDER BY sort_order ASC, name ASC;

-- name: CreateDiningTable :one
INSERT INTO dining_tables (outlet_id, code, label, area, capacity, static_qr_token)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: GetDiningTableByStaticToken :one
SELECT * FROM dining_tables
WHERE outlet_id = $1 AND static_qr_token = $2 AND is_active = TRUE
LIMIT 1;

-- name: GetDiningTableByID :one
SELECT * FROM dining_tables
WHERE outlet_id = $1 AND id = $2 AND is_active = TRUE
LIMIT 1;

-- name: ListDiningTablesByOutlet :many
SELECT * FROM dining_tables
WHERE outlet_id = $1 AND is_active = TRUE
ORDER BY area ASC, code ASC;

-- name: GetActiveTableSessionByToken :one
SELECT * FROM table_sessions
WHERE outlet_id = $1 AND session_token = $2 AND status = 'OPEN'
LIMIT 1;

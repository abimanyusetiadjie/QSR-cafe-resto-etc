-- name: CreateFoodcourtVendor :one
INSERT INTO foodcourt_vendors (
    outlet_id, name, slug, commission_bps, bank_account_info, is_active
) VALUES (
    $1, $2, $3, $4, $5, $6
)
RETURNING *;

-- name: ListFoodcourtVendorsByOutlet :many
SELECT * FROM foodcourt_vendors
WHERE outlet_id = $1
ORDER BY name ASC;

-- name: ListActiveFoodcourtVendorsByOutlet :many
SELECT * FROM foodcourt_vendors
WHERE outlet_id = $1 AND is_active = TRUE
ORDER BY name ASC;

-- name: GetFoodcourtVendorByID :one
SELECT * FROM foodcourt_vendors
WHERE outlet_id = $1 AND id = $2
LIMIT 1;

-- name: GetFoodcourtVendorBySlug :one
SELECT * FROM foodcourt_vendors
WHERE outlet_id = $1 AND slug = $2 AND is_active = TRUE
LIMIT 1;

-- name: UpdateFoodcourtVendor :one
UPDATE foodcourt_vendors
SET
    name = $3,
    commission_bps = $4,
    bank_account_info = $5,
    is_active = $6,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: InsertFoodcourtLedger :one
INSERT INTO foodcourt_ledgers (
    outlet_id, vendor_id, order_id, payment_id,
    gross_amount_idr, commission_bps, commission_idr, net_vendor_idr,
    settlement_status
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, 'UNSETTLED'
)
ON CONFLICT (order_id, vendor_id, payment_id) DO NOTHING
RETURNING *;

-- name: ListFoodcourtLedgersByOutlet :many
SELECT
    fl.id,
    fl.outlet_id,
    fl.vendor_id,
    fv.name AS vendor_name,
    fv.slug AS vendor_slug,
    fl.order_id,
    o.order_number,
    fl.payment_id,
    fl.gross_amount_idr,
    fl.commission_bps,
    fl.commission_idr,
    fl.net_vendor_idr,
    fl.settlement_status,
    fl.settled_at,
    fl.created_at
FROM foodcourt_ledgers fl
INNER JOIN foodcourt_vendors fv ON fv.id = fl.vendor_id
INNER JOIN orders o ON o.id = fl.order_id
WHERE fl.outlet_id = sqlc.arg(outlet_id)
  AND (sqlc.narg(vendor_id)::uuid IS NULL OR fl.vendor_id = sqlc.narg(vendor_id)::uuid)
  AND fl.created_at >= sqlc.arg(from_ts)::timestamptz
  AND fl.created_at <= sqlc.arg(to_ts)::timestamptz
ORDER BY fl.created_at DESC
LIMIT 200;

-- name: SummarizeFoodcourtLedgerByVendor :many
SELECT
    fv.id AS vendor_id,
    fv.name AS vendor_name,
    fv.slug AS vendor_slug,
    fv.commission_bps,
    COUNT(fl.id)::bigint AS tx_count,
    COALESCE(SUM(fl.gross_amount_idr), 0)::bigint AS total_gross_idr,
    COALESCE(SUM(fl.commission_idr), 0)::bigint AS total_commission_idr,
    COALESCE(SUM(fl.net_vendor_idr), 0)::bigint AS total_net_vendor_idr,
    COALESCE(SUM(CASE WHEN fl.settlement_status = 'UNSETTLED' THEN fl.net_vendor_idr ELSE 0 END), 0)::bigint AS unsettled_net_idr,
    COALESCE(SUM(CASE WHEN fl.settlement_status = 'SETTLED' THEN fl.net_vendor_idr ELSE 0 END), 0)::bigint AS settled_net_idr
FROM foodcourt_vendors fv
LEFT JOIN foodcourt_ledgers fl
    ON fl.vendor_id = fv.id
   AND fl.outlet_id = fv.outlet_id
   AND fl.created_at >= sqlc.arg(from_ts)::timestamptz
   AND fl.created_at <= sqlc.arg(to_ts)::timestamptz
WHERE fv.outlet_id = sqlc.arg(outlet_id)
  AND (sqlc.narg(vendor_id)::uuid IS NULL OR fv.id = sqlc.narg(vendor_id)::uuid)
GROUP BY fv.id, fv.name, fv.slug, fv.commission_bps
ORDER BY total_gross_idr DESC, fv.name ASC;

-- name: SettleFoodcourtLedgersByVendor :execrows
UPDATE foodcourt_ledgers
SET
    settlement_status = 'SETTLED',
    settled_at = NOW()
WHERE outlet_id = sqlc.arg(outlet_id)
  AND vendor_id = sqlc.arg(vendor_id)
  AND settlement_status = 'UNSETTLED'
  AND (sqlc.narg(ledger_ids)::uuid[] IS NULL OR id = ANY(sqlc.narg(ledger_ids)::uuid[]));

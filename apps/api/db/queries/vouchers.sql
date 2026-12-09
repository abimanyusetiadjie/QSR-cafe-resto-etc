-- name: CreateVoucher :one
INSERT INTO vouchers (
    outlet_id, code, name, discount_type, discount_value,
    max_discount_idr, min_order_idr, usage_limit, starts_at, ends_at, is_active,
    auto_apply, happy_hour_start, happy_hour_end
) VALUES (
    $1, UPPER(TRIM(sqlc.arg(code)::text)), $2, $3, $4,
    $5, $6, $7, $8, $9, $10,
    $11, $12, $13
)
RETURNING *;

-- name: ListVouchersByOutlet :many
SELECT * FROM vouchers
WHERE outlet_id = $1
ORDER BY is_active DESC, auto_apply DESC, created_at DESC;

-- name: ListAutoApplyVouchersByOutlet :many
SELECT * FROM vouchers
WHERE outlet_id = $1
  AND is_active = TRUE
  AND auto_apply = TRUE
  AND (usage_limit = 0 OR used_count < usage_limit)
  AND (starts_at IS NULL OR starts_at <= NOW())
  AND (ends_at IS NULL OR ends_at >= NOW())
ORDER BY created_at DESC;

-- name: GetVoucherByCodeAndOutlet :one
SELECT * FROM vouchers
WHERE outlet_id = $1 AND UPPER(code) = UPPER(TRIM(sqlc.arg(code)::text))
LIMIT 1;

-- name: GetVoucherByIDAndOutlet :one
SELECT * FROM vouchers
WHERE outlet_id = $1 AND id = $2
LIMIT 1;

-- name: UpdateVoucherByOutlet :one
UPDATE vouchers
SET
    name = $3,
    discount_type = $4,
    discount_value = $5,
    max_discount_idr = $6,
    min_order_idr = $7,
    usage_limit = $8,
    starts_at = $9,
    ends_at = $10,
    is_active = $11,
    auto_apply = $12,
    happy_hour_start = $13,
    happy_hour_end = $14,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: DeleteVoucherByOutlet :execrows
DELETE FROM vouchers
WHERE outlet_id = $1 AND id = $2;

-- name: IncrementVoucherUsedAtomic :one
UPDATE vouchers
SET
    used_count = used_count + 1,
    updated_at = NOW()
WHERE outlet_id = $1
  AND id = $2
  AND is_active = TRUE
  AND (usage_limit = 0 OR used_count < usage_limit)
  AND (starts_at IS NULL OR starts_at <= NOW())
  AND (ends_at IS NULL OR ends_at >= NOW())
RETURNING *;

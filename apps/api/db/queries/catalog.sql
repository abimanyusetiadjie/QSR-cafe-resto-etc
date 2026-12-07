-- name: CreateCategory :one
INSERT INTO categories (outlet_id, vendor_id, name, sort_order)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListCategoriesByOutlet :many
SELECT * FROM categories
WHERE outlet_id = $1 AND is_active = TRUE
ORDER BY sort_order ASC, name ASC;

-- name: CreateProduct :one
INSERT INTO products (
    outlet_id, category_id, station_id, vendor_id, sku, name, description,
    image_webp_url, price_idr, track_stock, daily_stock, is_available,
    is_upsell_recommended, sort_order
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
)
RETURNING *;

-- name: GetProductByID :one
SELECT * FROM products
WHERE outlet_id = $1 AND id = $2 AND deleted_at IS NULL
LIMIT 1;

-- name: ListProductsByOutlet :many
SELECT * FROM products
WHERE outlet_id = $1 AND deleted_at IS NULL
ORDER BY sort_order ASC, name ASC;

-- name: GetProductsByIDs :many
SELECT * FROM products
WHERE outlet_id = $1
  AND id = ANY(sqlc.arg(ids)::uuid[])
  AND deleted_at IS NULL;

-- name: UpdateProductAvailabilityAndStock :one
UPDATE products
SET
    track_stock = $3,
    daily_stock = $4,
    is_available = $5,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND deleted_at IS NULL
RETURNING *;

-- name: DecrementProductStockAtomic :one
UPDATE products
SET
    daily_stock = CASE WHEN track_stock THEN daily_stock - sqlc.arg(qty)::int ELSE daily_stock END,
    is_available = CASE
        WHEN track_stock AND (daily_stock - sqlc.arg(qty)::int) = 0 THEN FALSE
        ELSE is_available
    END,
    updated_at = NOW()
WHERE id = sqlc.arg(product_id)
  AND outlet_id = sqlc.arg(outlet_id)
  AND deleted_at IS NULL
  AND is_available = TRUE
  AND (track_stock = FALSE OR daily_stock >= sqlc.arg(qty)::int)
RETURNING id, daily_stock, is_available;

-- name: IncrementProductStockAtomic :one
UPDATE products
SET
    daily_stock = CASE WHEN track_stock THEN daily_stock + sqlc.arg(qty)::int ELSE daily_stock END,
    is_available = CASE
        WHEN track_stock AND (daily_stock + sqlc.arg(qty)::int) > 0 THEN TRUE
        ELSE is_available
    END,
    updated_at = NOW()
WHERE id = sqlc.arg(product_id)
  AND outlet_id = sqlc.arg(outlet_id)
  AND deleted_at IS NULL
RETURNING id, daily_stock, is_available;

-- name: CreateModifierGroup :one
INSERT INTO modifier_groups (
    outlet_id, name, selection_type, min_select, max_select, is_required, sort_order
) VALUES (
    $1, $2, $3, $4, $5, $6, $7
)
RETURNING *;

-- name: ListModifierGroupsByOutlet :many
SELECT * FROM modifier_groups
WHERE outlet_id = $1
ORDER BY sort_order ASC, name ASC;

-- name: CreateModifier :one
INSERT INTO modifiers (
    outlet_id, modifier_group_id, name, price_delta_idr, is_available, sort_order
) VALUES (
    $1, $2, $3, $4, $5, $6
)
RETURNING *;

-- name: ListModifiersByOutlet :many
SELECT * FROM modifiers
WHERE outlet_id = $1
ORDER BY sort_order ASC, name ASC;

-- name: GetModifiersByIDs :many
SELECT m.*, mg.name AS group_name, mg.selection_type, mg.min_select, mg.max_select, mg.is_required
FROM modifiers m
INNER JOIN modifier_groups mg ON mg.id = m.modifier_group_id
WHERE m.outlet_id = $1
  AND m.id = ANY(sqlc.arg(ids)::uuid[])
  AND m.is_available = TRUE;

-- name: AttachModifierGroupToProduct :exec
INSERT INTO product_modifier_groups (product_id, modifier_group_id, sort_order)
VALUES ($1, $2, $3)
ON CONFLICT (product_id, modifier_group_id)
DO UPDATE SET sort_order = EXCLUDED.sort_order;

-- name: ListProductModifierGroupsByOutlet :many
SELECT pmg.product_id, pmg.modifier_group_id, pmg.sort_order
FROM product_modifier_groups pmg
INNER JOIN products p ON p.id = pmg.product_id
WHERE p.outlet_id = $1 AND p.deleted_at IS NULL
ORDER BY pmg.sort_order ASC;

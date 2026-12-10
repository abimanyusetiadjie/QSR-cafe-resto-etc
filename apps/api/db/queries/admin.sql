-- name: ListOutletPaymentConfigsByOutlet :many
SELECT * FROM outlet_payment_configs
WHERE outlet_id = $1
ORDER BY provider ASC;

-- name: UpdateProductDetails :one
UPDATE products
SET
    category_id = $3,
    station_id = $4,
    vendor_id = $5,
    sku = $6,
    name = $7,
    description = $8,
    image_webp_url = CASE WHEN sqlc.arg(image_webp_url)::text <> '' THEN sqlc.arg(image_webp_url)::text ELSE image_webp_url END,
    price_idr = $9,
    cost_idr = $10,
    track_stock = $11,
    daily_stock = $12,
    is_available = $13,
    is_upsell_recommended = $14,
    sort_order = $15,
    pricing_unit = COALESCE(NULLIF(sqlc.arg(pricing_unit)::text, ''), 'PORTION'),
    default_weight_grams = sqlc.arg(default_weight_grams)::int,
    min_weight_grams = sqlc.arg(min_weight_grams)::int,
    weight_step_grams = CASE WHEN sqlc.arg(weight_step_grams)::int > 0 THEN sqlc.arg(weight_step_grams)::int ELSE 100 END,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND deleted_at IS NULL
RETURNING *;

-- name: ListStaffByOutlet :many
SELECT
    id,
    tenant_id,
    outlet_id,
    assigned_station_id,
    vendor_id,
    full_name,
    email,
    role,
    is_active,
    (manager_pin_hash IS NOT NULL AND manager_pin_hash <> '')::boolean AS has_manager_pin,
    created_at,
    updated_at
FROM users
WHERE outlet_id = $1
ORDER BY role ASC, full_name ASC;

-- name: GetStaffByIDAndOutlet :one
SELECT * FROM users
WHERE outlet_id = $1 AND id = $2
LIMIT 1;

-- name: UpdateStaffAccount :one
UPDATE users
SET
    full_name = $3,
    role = $4,
    assigned_station_id = $5,
    vendor_id = $6,
    is_active = $7,
    password_hash = CASE WHEN sqlc.arg(new_password_hash)::text <> '' THEN sqlc.arg(new_password_hash)::text ELSE password_hash END,
    manager_pin_hash = CASE WHEN sqlc.arg(new_manager_pin_hash)::text <> '' THEN sqlc.arg(new_manager_pin_hash)::text ELSE manager_pin_hash END,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING
    id,
    tenant_id,
    outlet_id,
    assigned_station_id,
    vendor_id,
    full_name,
    email,
    role,
    is_active,
    (manager_pin_hash IS NOT NULL AND manager_pin_hash <> '')::boolean AS has_manager_pin,
    created_at,
    updated_at;

-- name: SoftDeleteProduct :execrows
UPDATE products
SET
    deleted_at = NOW(),
    is_available = FALSE,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND deleted_at IS NULL;

-- name: GetSalesOverviewByOutlet :one
SELECT
    COUNT(*)::bigint AS total_orders,
    COUNT(*) FILTER (WHERE payment_status = 'PAID' AND status NOT IN ('CANCELLED', 'EXPIRED'))::bigint AS paid_orders,
    COALESCE(SUM(grand_total_idr) FILTER (WHERE payment_status = 'PAID' AND status NOT IN ('CANCELLED', 'EXPIRED')), 0)::bigint AS gross_sales_idr,
    COALESCE(SUM(subtotal_idr) FILTER (WHERE payment_status = 'PAID' AND status NOT IN ('CANCELLED', 'EXPIRED')), 0)::bigint AS subtotal_sales_idr,
    COALESCE(SUM(discount_idr) FILTER (WHERE payment_status = 'PAID' AND status NOT IN ('CANCELLED', 'EXPIRED')), 0)::bigint AS total_discount_idr,
    COALESCE(SUM(service_charge_idr) FILTER (WHERE payment_status = 'PAID' AND status NOT IN ('CANCELLED', 'EXPIRED')), 0)::bigint AS total_service_charge_idr,
    COALESCE(SUM(tax_pb1_idr) FILTER (WHERE payment_status = 'PAID' AND status NOT IN ('CANCELLED', 'EXPIRED')), 0)::bigint AS total_tax_pb1_idr
FROM orders
WHERE outlet_id = sqlc.arg(outlet_id)
  AND created_at >= sqlc.arg(from_ts)::timestamptz
  AND created_at <= sqlc.arg(to_ts)::timestamptz;

-- name: GetVoidSummaryByOutlet :one
SELECT
    COUNT(*)::bigint AS void_count,
    COALESCE(SUM(amount_idr), 0)::bigint AS void_amount_idr
FROM void_audits
WHERE outlet_id = sqlc.arg(outlet_id)
  AND created_at >= sqlc.arg(from_ts)::timestamptz
  AND created_at <= sqlc.arg(to_ts)::timestamptz;

-- name: ListPaymentMethodBreakdownByOutlet :many
SELECT
    method,
    COUNT(*)::bigint AS tx_count,
    COALESCE(SUM(amount_idr), 0)::bigint AS total_amount_idr
FROM payments
WHERE outlet_id = sqlc.arg(outlet_id)
  AND status = 'PAID'
  AND created_at >= sqlc.arg(from_ts)::timestamptz
  AND created_at <= sqlc.arg(to_ts)::timestamptz
GROUP BY method
ORDER BY total_amount_idr DESC, method ASC;

-- name: ListTopProductsByOutlet :many
SELECT
    oi.product_id,
    oi.product_name_snapshot AS product_name,
    COALESCE(SUM(oi.quantity), 0)::bigint AS total_qty,
    COALESCE(SUM(oi.line_total_idr), 0)::bigint AS total_revenue_idr
FROM order_items oi
INNER JOIN orders o ON o.id = oi.order_id
WHERE oi.outlet_id = sqlc.arg(outlet_id)
  AND oi.status = 'ACTIVE'
  AND o.payment_status = 'PAID'
  AND o.status NOT IN ('CANCELLED', 'EXPIRED')
  AND o.created_at >= sqlc.arg(from_ts)::timestamptz
  AND o.created_at <= sqlc.arg(to_ts)::timestamptz
GROUP BY oi.product_id, oi.product_name_snapshot
ORDER BY total_revenue_idr DESC, total_qty DESC
LIMIT 10;

-- name: ListDailySalesTrendByOutlet :many
SELECT
    TO_CHAR(created_at AT TIME ZONE sqlc.arg(tz)::text, 'YYYY-MM-DD') AS sale_date,
    COUNT(*)::bigint AS order_count,
    COALESCE(SUM(grand_total_idr), 0)::bigint AS gross_sales_idr
FROM orders
WHERE outlet_id = sqlc.arg(outlet_id)
  AND payment_status = 'PAID'
  AND status NOT IN ('CANCELLED', 'EXPIRED')
  AND created_at >= sqlc.arg(from_ts)::timestamptz
  AND created_at <= sqlc.arg(to_ts)::timestamptz
GROUP BY sale_date
ORDER BY sale_date ASC;

-- name: GetCOGSOverviewByOutlet :one
SELECT
    COALESCE(SUM(oi.quantity::bigint * COALESCE(p.cost_idr, 0)), 0)::bigint AS total_cogs_idr
FROM order_items oi
INNER JOIN orders o ON o.id = oi.order_id
INNER JOIN products p ON p.id = oi.product_id
WHERE oi.outlet_id = sqlc.arg(outlet_id)
  AND oi.status = 'ACTIVE'
  AND o.payment_status = 'PAID'
  AND o.status NOT IN ('CANCELLED', 'EXPIRED')
  AND o.created_at >= sqlc.arg(from_ts)::timestamptz
  AND o.created_at <= sqlc.arg(to_ts)::timestamptz;

-- name: ListTenantOutletsSummary :many
SELECT
    o.id,
    o.name,
    o.slug,
    COALESCE(os.config->>'operation_mode', 'QSR_PAY_FIRST')::text AS operation_mode,
    COUNT(ord.id) FILTER (
        WHERE ord.payment_status = 'PAID'
          AND ord.status NOT IN ('CANCELLED', 'EXPIRED')
          AND ord.created_at >= sqlc.arg(from_ts)::timestamptz
          AND ord.created_at <= sqlc.arg(to_ts)::timestamptz
    )::bigint AS paid_orders,
    COALESCE(SUM(ord.grand_total_idr) FILTER (
        WHERE ord.payment_status = 'PAID'
          AND ord.status NOT IN ('CANCELLED', 'EXPIRED')
          AND ord.created_at >= sqlc.arg(from_ts)::timestamptz
          AND ord.created_at <= sqlc.arg(to_ts)::timestamptz
    ), 0)::bigint AS gross_sales_idr
FROM outlets o
LEFT JOIN outlet_settings os ON os.outlet_id = o.id
LEFT JOIN orders ord ON ord.outlet_id = o.id
WHERE o.tenant_id = sqlc.arg(tenant_id)
  AND o.is_active = TRUE
GROUP BY o.id, os.config
ORDER BY o.created_at ASC;

-- name: DeleteDiningTableByOutlet :execrows
UPDATE dining_tables
SET is_active = FALSE, updated_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND is_active = TRUE;

-- name: DeletePrinterByOutlet :execrows
UPDATE printers
SET is_active = FALSE, updated_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND is_active = TRUE;

-- name: ListKDSStationMetricsByOutlet :many
SELECT
    ks.id AS station_id,
    ks.name AS station_name,
    COUNT(kt.id) FILTER (WHERE kt.ready_at IS NOT NULL)::bigint AS completed_tickets,
    COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (kt.ready_at - kt.queued_at))) FILTER (WHERE kt.ready_at IS NOT NULL)), 0)::bigint AS avg_prep_seconds,
    COUNT(kt.id) FILTER (
        WHERE kt.ready_at IS NOT NULL
          AND EXTRACT(EPOCH FROM (kt.ready_at - kt.queued_at)) > sqlc.arg(critical_seconds)::bigint
    )::bigint AS overdue_tickets
FROM kitchen_stations ks
LEFT JOIN kitchen_tickets kt
    ON kt.station_id = ks.id
   AND kt.outlet_id = ks.outlet_id
   AND kt.queued_at >= sqlc.arg(from_ts)::timestamptz
   AND kt.queued_at <= sqlc.arg(to_ts)::timestamptz
WHERE ks.outlet_id = sqlc.arg(outlet_id)
  AND ks.is_active = TRUE
GROUP BY ks.id, ks.name, ks.sort_order
ORDER BY ks.sort_order ASC, ks.name ASC;

-- name: ListDailyTaxSummaryByOutlet :many
SELECT
    TO_CHAR(created_at AT TIME ZONE sqlc.arg(tz)::text, 'YYYY-MM-DD') AS tax_date,
    COUNT(*)::bigint AS paid_orders,
    COALESCE(SUM(subtotal_idr), 0)::bigint AS subtotal_idr,
    COALESCE(SUM(discount_idr), 0)::bigint AS discount_idr,
    COALESCE(SUM(service_charge_idr), 0)::bigint AS service_charge_idr,
    COALESCE(SUM(tax_pb1_idr), 0)::bigint AS tax_pb1_idr,
    COALESCE(SUM(rounding_idr), 0)::bigint AS rounding_idr,
    COALESCE(SUM(grand_total_idr), 0)::bigint AS grand_total_idr
FROM orders
WHERE outlet_id = sqlc.arg(outlet_id)
  AND payment_status = 'PAID'
  AND status NOT IN ('CANCELLED', 'EXPIRED')
  AND created_at >= sqlc.arg(from_ts)::timestamptz
  AND created_at <= sqlc.arg(to_ts)::timestamptz
GROUP BY tax_date
ORDER BY tax_date ASC;

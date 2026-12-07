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
    price_idr = $9,
    track_stock = $10,
    daily_stock = $11,
    is_available = $12,
    is_upsell_recommended = $13,
    sort_order = $14,
    updated_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND deleted_at IS NULL
RETURNING *;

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

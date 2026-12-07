-- name: GetTenantByID :one
SELECT * FROM tenants
WHERE id = $1
LIMIT 1;

-- name: ListAllTenantsWithOutletCount :many
SELECT
    t.id,
    t.name,
    t.slug,
    t.subscription_plan,
    t.subscription_status,
    t.max_outlets,
    t.created_at,
    COUNT(o.id)::bigint AS outlet_count
FROM tenants t
LEFT JOIN outlets o ON o.tenant_id = t.id AND o.is_active = TRUE
GROUP BY t.id
ORDER BY t.created_at DESC;

-- name: ListAllOutletsWithTenant :many
SELECT
    o.id,
    o.tenant_id,
    t.name AS tenant_name,
    t.slug AS tenant_slug,
    o.name,
    o.slug,
    o.address,
    o.phone,
    o.is_active,
    o.created_at,
    COALESCE(os.config->>'operation_mode', 'QSR_PAY_FIRST')::text AS operation_mode,
    COALESCE(os.config->>'billing_mode', 'PAY_FIRST')::text AS billing_mode
FROM outlets o
INNER JOIN tenants t ON t.id = o.tenant_id
LEFT JOIN outlet_settings os ON os.outlet_id = o.id
ORDER BY o.created_at DESC;

-- name: GetSuperadminPlatformStats :one
SELECT
    (SELECT COUNT(*)::bigint FROM tenants) AS total_tenants,
    (SELECT COUNT(*)::bigint FROM outlets WHERE is_active = TRUE) AS active_outlets,
    (SELECT COUNT(*)::bigint FROM users WHERE is_active = TRUE) AS active_users,
    (SELECT COUNT(*)::bigint FROM orders WHERE payment_status = 'PAID' AND status NOT IN ('CANCELLED', 'EXPIRED')) AS paid_orders_total,
    (SELECT COALESCE(SUM(grand_total_idr), 0)::bigint FROM orders WHERE payment_status = 'PAID' AND status NOT IN ('CANCELLED', 'EXPIRED')) AS gross_gmv_idr;

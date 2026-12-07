-- +goose Up
-- +goose StatementBegin
-- 1. Product COGS / HPP (strict integer IDR) for Gross Profit & Margin analytics
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS cost_idr BIGINT NOT NULL DEFAULT 0 CHECK (cost_idr >= 0);

-- 2. Outlet Promo & Voucher Codes
CREATE TABLE IF NOT EXISTS vouchers (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id        UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    code             TEXT NOT NULL,
    name             TEXT NOT NULL,
    discount_type    TEXT NOT NULL CHECK (discount_type IN ('PERCENT', 'FIXED_IDR')),
    discount_value   BIGINT NOT NULL CHECK (discount_value >= 0),
    max_discount_idr BIGINT NOT NULL DEFAULT 0 CHECK (max_discount_idr >= 0),
    min_order_idr    BIGINT NOT NULL DEFAULT 0 CHECK (min_order_idr >= 0),
    usage_limit      INTEGER NOT NULL DEFAULT 0 CHECK (usage_limit >= 0),
    used_count       INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    starts_at        TIMESTAMPTZ,
    ends_at          TIMESTAMPTZ,
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (outlet_id, code)
);
CREATE INDEX IF NOT EXISTS idx_vouchers_outlet_active ON vouchers(outlet_id, is_active);

-- 3. Order Promo & Loyalty Redemption Audit Columns
ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS voucher_id UUID REFERENCES vouchers(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS voucher_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS loyalty_points_redeemed INTEGER NOT NULL DEFAULT 0 CHECK (loyalty_points_redeemed >= 0),
    ADD COLUMN IF NOT EXISTS loyalty_discount_idr BIGINT NOT NULL DEFAULT 0 CHECK (loyalty_discount_idr >= 0);

-- 4. Dedicated Food Court Vendor Role & Vendor Binding on Users
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES foodcourt_vendors(id) ON DELETE SET NULL;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('superadmin', 'owner', 'manager', 'cashier', 'kitchen', 'vendor'));
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('superadmin', 'owner', 'manager', 'cashier', 'kitchen'));
ALTER TABLE users DROP COLUMN IF EXISTS vendor_id;

ALTER TABLE orders
    DROP COLUMN IF EXISTS loyalty_discount_idr,
    DROP COLUMN IF EXISTS loyalty_points_redeemed,
    DROP COLUMN IF EXISTS voucher_code,
    DROP COLUMN IF EXISTS voucher_id;

DROP TABLE IF EXISTS vouchers;

ALTER TABLE products DROP COLUMN IF EXISTS cost_idr;
-- +goose StatementEnd

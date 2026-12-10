-- +goose Up
-- +goose StatementBegin

-- 1. Add dedicated waiter RBAC role for mobile Pramusaji / Runner portal (/waiter)
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('superadmin', 'owner', 'manager', 'cashier', 'kitchen', 'vendor', 'waiter'));

-- 2. Weighted Menu (Menu Timbangan Ikan / Seafood per 100g / Ons) on products
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS pricing_unit TEXT NOT NULL DEFAULT 'PORTION'
        CHECK (pricing_unit IN ('PORTION', 'PER_100G')),
    ADD COLUMN IF NOT EXISTS default_weight_grams INTEGER NOT NULL DEFAULT 0
        CHECK (default_weight_grams >= 0),
    ADD COLUMN IF NOT EXISTS min_weight_grams INTEGER NOT NULL DEFAULT 0
        CHECK (min_weight_grams >= 0),
    ADD COLUMN IF NOT EXISTS weight_step_grams INTEGER NOT NULL DEFAULT 100
        CHECK (weight_step_grams > 0);

-- 3. Order item weighted snapshot, scale confirmation, and per-item Checker/Expediter tracking
ALTER TABLE order_items
    ADD COLUMN IF NOT EXISTS pricing_unit_snapshot TEXT NOT NULL DEFAULT 'PORTION'
        CHECK (pricing_unit_snapshot IN ('PORTION', 'PER_100G')),
    ADD COLUMN IF NOT EXISTS weight_grams INTEGER NOT NULL DEFAULT 0
        CHECK (weight_grams >= 0),
    ADD COLUMN IF NOT EXISTS weight_confirmed BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS served_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_order_items_unserved
    ON order_items(outlet_id, order_id)
    WHERE status = 'ACTIVE' AND served_at IS NULL;

-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin

DROP INDEX IF EXISTS idx_order_items_unserved;

ALTER TABLE order_items
    DROP COLUMN IF EXISTS served_by_user_id,
    DROP COLUMN IF EXISTS weight_confirmed,
    DROP COLUMN IF EXISTS weight_grams,
    DROP COLUMN IF EXISTS pricing_unit_snapshot;

ALTER TABLE products
    DROP COLUMN IF EXISTS weight_step_grams,
    DROP COLUMN IF EXISTS min_weight_grams,
    DROP COLUMN IF EXISTS default_weight_grams,
    DROP COLUMN IF EXISTS pricing_unit;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('superadmin', 'owner', 'manager', 'cashier', 'kitchen', 'vendor'));

-- +goose StatementEnd

-- +goose Up
-- +goose StatementBegin
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- A. Multi-Tenant, Outlet, Settings & Payment/WAHA Configs
-- ============================================================================
CREATE TABLE tenants (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                TEXT NOT NULL,
    slug                TEXT NOT NULL UNIQUE,
    subscription_plan   TEXT NOT NULL DEFAULT 'STARTER'
                        CHECK (subscription_plan IN ('STARTER', 'PRO', 'ENTERPRISE')),
    subscription_status TEXT NOT NULL DEFAULT 'ACTIVE'
                        CHECK (subscription_status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED')),
    max_outlets         INTEGER NOT NULL DEFAULT 1 CHECK (max_outlets > 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE outlets (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    name                TEXT NOT NULL,
    slug                TEXT NOT NULL UNIQUE,
    timezone            TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    address             TEXT NOT NULL DEFAULT '',
    phone               TEXT NOT NULL DEFAULT '',
    brand_primary_hex   TEXT NOT NULL DEFAULT '#18181B',
    logo_url            TEXT NOT NULL DEFAULT '',
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_outlets_tenant_id ON outlets(tenant_id);

CREATE TABLE outlet_settings (
    outlet_id   UUID PRIMARY KEY REFERENCES outlets(id) ON DELETE CASCADE,
    config      JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE outlet_payment_configs (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id               UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    provider                TEXT NOT NULL CHECK (provider IN ('MIDTRANS', 'XENDIT')),
    is_production           BOOLEAN NOT NULL DEFAULT FALSE,
    is_active               BOOLEAN NOT NULL DEFAULT FALSE,
    encrypted_server_key    TEXT NOT NULL,
    encrypted_client_key    TEXT NOT NULL DEFAULT '',
    encrypted_webhook_token TEXT NOT NULL DEFAULT '',
    qris_acquirer           TEXT NOT NULL DEFAULT 'gopay',
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (outlet_id, provider)
);

CREATE TABLE outlet_waha_configs (
    outlet_id               UUID PRIMARY KEY REFERENCES outlets(id) ON DELETE CASCADE,
    is_enabled              BOOLEAN NOT NULL DEFAULT FALSE,
    api_url                 TEXT NOT NULL DEFAULT '',
    session_name            TEXT NOT NULL DEFAULT 'default',
    encrypted_api_key       TEXT NOT NULL DEFAULT '',
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- B. Food Court Vendors, Kitchen Stations, RBAC Users, Printers & Tables
-- ============================================================================
CREATE TABLE foodcourt_vendors (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    name                TEXT NOT NULL,
    slug                TEXT NOT NULL,
    commission_bps      INTEGER NOT NULL DEFAULT 1500 CHECK (commission_bps BETWEEN 0 AND 10000),
    bank_account_info   JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (outlet_id, slug)
);
CREATE INDEX idx_foodcourt_vendors_outlet ON foodcourt_vendors(outlet_id);

CREATE TABLE kitchen_stations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id   UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    vendor_id   UUID REFERENCES foodcourt_vendors(id) ON DELETE SET NULL,
    name        TEXT NOT NULL,
    code        TEXT NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (outlet_id, code)
);
CREATE INDEX idx_kitchen_stations_outlet ON kitchen_stations(outlet_id);

CREATE TABLE users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID REFERENCES tenants(id) ON DELETE RESTRICT,
    outlet_id           UUID REFERENCES outlets(id) ON DELETE RESTRICT,
    assigned_station_id UUID REFERENCES kitchen_stations(id) ON DELETE SET NULL,
    full_name           TEXT NOT NULL,
    email               TEXT NOT NULL UNIQUE,
    password_hash       TEXT NOT NULL,
    role                TEXT NOT NULL
                        CHECK (role IN ('superadmin', 'owner', 'manager', 'cashier', 'kitchen')),
    manager_pin_hash    TEXT,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_users_tenant_outlet ON users(tenant_id, outlet_id);

CREATE TABLE refresh_tokens (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  TEXT NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens(user_id);

CREATE TABLE print_agents (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    name                TEXT NOT NULL,
    agent_key_hash      TEXT NOT NULL UNIQUE,
    status              TEXT NOT NULL DEFAULT 'OFFLINE' CHECK (status IN ('ONLINE', 'OFFLINE')),
    app_version         TEXT NOT NULL DEFAULT '',
    last_heartbeat_at   TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_print_agents_outlet ON print_agents(outlet_id);

CREATE TABLE printers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    print_agent_id      UUID REFERENCES print_agents(id) ON DELETE SET NULL,
    station_id          UUID REFERENCES kitchen_stations(id) ON DELETE SET NULL,
    name                TEXT NOT NULL,
    role                TEXT NOT NULL CHECK (role IN ('CASHIER_RECEIPT', 'KITCHEN_TICKET')),
    connection_type     TEXT NOT NULL CHECK (connection_type IN ('TCP_LAN', 'USB')),
    connection_target   TEXT NOT NULL,
    paper_width_mm      SMALLINT NOT NULL DEFAULT 80 CHECK (paper_width_mm IN (58, 80)),
    copies              SMALLINT NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 5),
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_printers_outlet_station ON printers(outlet_id, station_id);

CREATE TABLE dining_tables (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id       UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    code            TEXT NOT NULL,
    label           TEXT NOT NULL,
    area            TEXT NOT NULL DEFAULT 'MAIN',
    capacity        INTEGER NOT NULL DEFAULT 4 CHECK (capacity > 0),
    static_qr_token TEXT NOT NULL UNIQUE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (outlet_id, code)
);
CREATE INDEX idx_dining_tables_outlet ON dining_tables(outlet_id);

CREATE TABLE table_sessions (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id               UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    table_id                UUID NOT NULL REFERENCES dining_tables(id) ON DELETE RESTRICT,
    session_token           TEXT NOT NULL UNIQUE,
    pin_code                TEXT NOT NULL DEFAULT '',
    status                  TEXT NOT NULL DEFAULT 'OPEN'
                            CHECK (status IN ('OPEN', 'MERGED', 'CLOSED')),
    merged_into_session_id  UUID REFERENCES table_sessions(id) ON DELETE SET NULL,
    guest_count             INTEGER NOT NULL DEFAULT 1 CHECK (guest_count > 0),
    opened_by_user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
    opened_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at               TIMESTAMPTZ,
    expires_at              TIMESTAMPTZ
);
CREATE INDEX idx_table_sessions_outlet_status ON table_sessions(outlet_id, status);
CREATE UNIQUE INDEX idx_table_sessions_one_open_per_table
    ON table_sessions(outlet_id, table_id)
    WHERE status = 'OPEN';

-- ============================================================================
-- C. Catalog, Modifiers & Daily Stock
-- ============================================================================
CREATE TABLE categories (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id   UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    vendor_id   UUID REFERENCES foodcourt_vendors(id) ON DELETE SET NULL,
    name        TEXT NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_categories_outlet_sort ON categories(outlet_id, sort_order);

CREATE TABLE products (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id             UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    category_id           UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    station_id            UUID REFERENCES kitchen_stations(id) ON DELETE SET NULL,
    vendor_id             UUID REFERENCES foodcourt_vendors(id) ON DELETE SET NULL,
    sku                   TEXT NOT NULL DEFAULT '',
    name                  TEXT NOT NULL,
    description           TEXT NOT NULL DEFAULT '',
    image_webp_url        TEXT NOT NULL DEFAULT '',
    price_idr             BIGINT NOT NULL CHECK (price_idr >= 0),
    track_stock           BOOLEAN NOT NULL DEFAULT FALSE,
    daily_stock           INTEGER NOT NULL DEFAULT 0 CHECK (daily_stock >= 0),
    is_available          BOOLEAN NOT NULL DEFAULT TRUE,
    is_upsell_recommended BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order            INTEGER NOT NULL DEFAULT 0,
    deleted_at            TIMESTAMPTZ,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_products_outlet_active ON products(outlet_id, is_available, sort_order)
    WHERE deleted_at IS NULL;

CREATE TABLE modifier_groups (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id       UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    selection_type  TEXT NOT NULL CHECK (selection_type IN ('SINGLE', 'MULTI')),
    min_select      INTEGER NOT NULL DEFAULT 0 CHECK (min_select >= 0),
    max_select      INTEGER NOT NULL DEFAULT 1 CHECK (max_select >= 1),
    is_required     BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (max_select >= min_select)
);
CREATE INDEX idx_modifier_groups_outlet ON modifier_groups(outlet_id);

CREATE TABLE modifiers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    modifier_group_id   UUID NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
    name                TEXT NOT NULL,
    price_delta_idr     BIGINT NOT NULL DEFAULT 0 CHECK (price_delta_idr >= 0),
    is_available        BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order          INTEGER NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_modifiers_group ON modifiers(outlet_id, modifier_group_id, sort_order);

CREATE TABLE product_modifier_groups (
    product_id          UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    modifier_group_id   UUID NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
    sort_order          INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (product_id, modifier_group_id)
);

-- ============================================================================
-- D. Customers, Loyalty & Cashier Shifts
-- ============================================================================
CREATE TABLE customers (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    outlet_id       UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    phone_e164      TEXT NOT NULL,
    name            TEXT NOT NULL DEFAULT '',
    points_balance  BIGINT NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, phone_e164)
);
CREATE INDEX idx_customers_outlet_phone ON customers(outlet_id, phone_e164);

CREATE TABLE shifts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    cashier_user_id     UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    status              TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
    opening_cash_idr    BIGINT NOT NULL DEFAULT 0 CHECK (opening_cash_idr >= 0),
    expected_cash_idr   BIGINT NOT NULL DEFAULT 0,
    actual_cash_idr     BIGINT,
    variance_cash_idr   BIGINT,
    notes               TEXT NOT NULL DEFAULT '',
    opened_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at           TIMESTAMPTZ
);
CREATE INDEX idx_shifts_outlet_opened ON shifts(outlet_id, opened_at DESC);
CREATE UNIQUE INDEX idx_shifts_one_open_per_cashier
    ON shifts(outlet_id, cashier_user_id)
    WHERE status = 'OPEN';

CREATE TABLE shift_cash_movements (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    shift_id            UUID NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    movement_type       TEXT NOT NULL CHECK (movement_type IN ('CASH_IN', 'CASH_OUT')),
    amount_idr          BIGINT NOT NULL CHECK (amount_idr > 0),
    reason              TEXT NOT NULL,
    created_by_user_id  UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_shift_cash_movements_shift ON shift_cash_movements(outlet_id, shift_id);

-- ============================================================================
-- E. Idempotency, Sequences, Orders, Order Items & Audits
-- ============================================================================
CREATE TABLE idempotency_keys (
    outlet_id               UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    key                     TEXT NOT NULL,
    request_hash            TEXT NOT NULL,
    status                  TEXT NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
    response_status_code    INTEGER,
    response_body           JSONB,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at              TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (outlet_id, key)
);
CREATE INDEX idx_idempotency_keys_expires ON idempotency_keys(expires_at);

CREATE TABLE outlet_daily_sequences (
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    business_date       DATE NOT NULL,
    last_queue_number   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (outlet_id, business_date)
);

CREATE TABLE outlet_event_sequences (
    outlet_id           UUID PRIMARY KEY REFERENCES outlets(id) ON DELETE CASCADE,
    last_sequence_id    BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE orders (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    order_number        TEXT NOT NULL UNIQUE,
    queue_number        INTEGER NOT NULL DEFAULT 0,
    order_channel       TEXT NOT NULL
                        CHECK (order_channel IN (
                            'QR_DINE_IN', 'QR_PICKUP',
                            'POS_DINE_IN', 'POS_TAKEAWAY', 'POS_PICKUP'
                        )),
    billing_mode        TEXT NOT NULL CHECK (billing_mode IN ('PAY_FIRST', 'OPEN_BILL')),
    status              TEXT NOT NULL
                        CHECK (status IN (
                            'AWAITING_PAYMENT', 'OPEN', 'IN_PROGRESS',
                            'READY', 'COMPLETED', 'CANCELLED', 'EXPIRED'
                        )),
    payment_status      TEXT NOT NULL DEFAULT 'UNPAID'
                        CHECK (payment_status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'REFUNDED')),
    table_id            UUID REFERENCES dining_tables(id) ON DELETE SET NULL,
    table_session_id    UUID REFERENCES table_sessions(id) ON DELETE SET NULL,
    customer_id         UUID REFERENCES customers(id) ON DELETE SET NULL,
    shift_id            UUID REFERENCES shifts(id) ON DELETE SET NULL,
    parent_order_id     UUID REFERENCES orders(id) ON DELETE SET NULL,
    customer_name       TEXT NOT NULL DEFAULT '',
    customer_phone      TEXT NOT NULL DEFAULT '',
    pickup_eta_at       TIMESTAMPTZ,
    subtotal_idr        BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_idr >= 0),
    discount_idr        BIGINT NOT NULL DEFAULT 0 CHECK (discount_idr >= 0),
    service_charge_idr  BIGINT NOT NULL DEFAULT 0 CHECK (service_charge_idr >= 0),
    tax_pb1_idr         BIGINT NOT NULL DEFAULT 0 CHECK (tax_pb1_idr >= 0),
    rounding_idr        BIGINT NOT NULL DEFAULT 0,
    grand_total_idr     BIGINT NOT NULL DEFAULT 0 CHECK (grand_total_idr >= 0),
    paid_total_idr      BIGINT NOT NULL DEFAULT 0 CHECK (paid_total_idr >= 0),
    offline_client_id   TEXT,
    created_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
    paid_at             TIMESTAMPTZ,
    completed_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_orders_outlet_created ON orders(outlet_id, created_at DESC);
CREATE INDEX idx_orders_outlet_status ON orders(outlet_id, status);
CREATE INDEX idx_orders_table_session ON orders(outlet_id, table_session_id)
    WHERE table_session_id IS NOT NULL;
CREATE UNIQUE INDEX idx_orders_offline_client
    ON orders(outlet_id, offline_client_id)
    WHERE offline_client_id IS NOT NULL;

CREATE TABLE order_items (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id               UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    order_id                UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id              UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    station_id              UUID REFERENCES kitchen_stations(id) ON DELETE SET NULL,
    vendor_id               UUID REFERENCES foodcourt_vendors(id) ON DELETE SET NULL,
    batch_no                SMALLINT NOT NULL DEFAULT 1 CHECK (batch_no > 0),
    product_name_snapshot   TEXT NOT NULL,
    unit_price_idr          BIGINT NOT NULL CHECK (unit_price_idr >= 0),
    modifier_total_idr      BIGINT NOT NULL DEFAULT 0 CHECK (modifier_total_idr >= 0),
    quantity                INTEGER NOT NULL CHECK (quantity > 0),
    line_total_idr          BIGINT NOT NULL CHECK (line_total_idr >= 0),
    notes                   TEXT NOT NULL DEFAULT '',
    status                  TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'VOIDED')),
    voided_at               TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_order_items_order ON order_items(outlet_id, order_id);

CREATE TABLE order_item_modifiers (
    id                              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id                       UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    order_item_id                   UUID NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
    modifier_id                     UUID NOT NULL REFERENCES modifiers(id) ON DELETE RESTRICT,
    modifier_group_name_snapshot    TEXT NOT NULL,
    modifier_name_snapshot          TEXT NOT NULL,
    price_delta_idr                 BIGINT NOT NULL DEFAULT 0 CHECK (price_delta_idr >= 0)
);
CREATE INDEX idx_order_item_modifiers_item ON order_item_modifiers(outlet_id, order_item_id);

CREATE TABLE point_ledgers (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id       UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    customer_id     UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    order_id        UUID REFERENCES orders(id) ON DELETE SET NULL,
    delta_points    BIGINT NOT NULL,
    reason          TEXT NOT NULL CHECK (reason IN ('EARN', 'REDEEM', 'ADJUSTMENT', 'VOID_REVERSAL')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_point_ledgers_customer ON point_ledgers(outlet_id, customer_id, created_at DESC);

CREATE TABLE void_audits (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id                   UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    order_id                    UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    order_item_id               UUID REFERENCES order_items(id) ON DELETE SET NULL,
    action_type                 TEXT NOT NULL
                                CHECK (action_type IN ('VOID_ITEM', 'VOID_ORDER', 'MANUAL_DISCOUNT')),
    amount_idr                  BIGINT NOT NULL CHECK (amount_idr >= 0),
    reason                      TEXT NOT NULL,
    requested_by_user_id        UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    authorized_by_manager_id    UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_void_audits_outlet_created ON void_audits(outlet_id, created_at DESC);

-- ============================================================================
-- F. Payments, Webhook Events & Food Court Revenue Sharing Ledger
-- ============================================================================
CREATE TABLE payments (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id               UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    order_id                UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    shift_id                UUID REFERENCES shifts(id) ON DELETE SET NULL,
    method                  TEXT NOT NULL CHECK (method IN ('QRIS_DYNAMIC', 'CASH', 'EDC', 'TRANSFER')),
    provider                TEXT NOT NULL CHECK (provider IN ('MIDTRANS', 'XENDIT', 'MANUAL')),
    status                  TEXT NOT NULL DEFAULT 'PENDING'
                            CHECK (status IN ('PENDING', 'PAID', 'EXPIRED', 'FAILED', 'REFUNDED')),
    amount_idr              BIGINT NOT NULL CHECK (amount_idr > 0),
    cash_received_idr       BIGINT,
    cash_change_idr         BIGINT,
    external_reference_id   TEXT NOT NULL DEFAULT '',
    qris_string             TEXT NOT NULL DEFAULT '',
    qris_expires_at         TIMESTAMPTZ,
    manual_ref_number       TEXT NOT NULL DEFAULT '',
    paid_at                 TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payments_outlet_order ON payments(outlet_id, order_id);
CREATE INDEX idx_payments_external_ref ON payments(provider, external_reference_id)
    WHERE external_reference_id <> '';

CREATE TABLE webhook_events (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    provider            TEXT NOT NULL CHECK (provider IN ('MIDTRANS', 'XENDIT')),
    external_event_id   TEXT NOT NULL,
    signature_verified  BOOLEAN NOT NULL,
    payload             JSONB NOT NULL,
    processed_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider, external_event_id)
);
CREATE INDEX idx_webhook_events_outlet ON webhook_events(outlet_id, created_at DESC);

CREATE TABLE foodcourt_ledgers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    vendor_id           UUID NOT NULL REFERENCES foodcourt_vendors(id) ON DELETE RESTRICT,
    order_id            UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    payment_id          UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
    gross_amount_idr    BIGINT NOT NULL CHECK (gross_amount_idr >= 0),
    commission_bps      INTEGER NOT NULL CHECK (commission_bps BETWEEN 0 AND 10000),
    commission_idr      BIGINT NOT NULL CHECK (commission_idr >= 0),
    net_vendor_idr      BIGINT NOT NULL CHECK (net_vendor_idr >= 0),
    settlement_status   TEXT NOT NULL DEFAULT 'UNSETTLED'
                        CHECK (settlement_status IN ('UNSETTLED', 'SETTLED')),
    settled_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (order_id, vendor_id, payment_id),
    CHECK (gross_amount_idr = commission_idr + net_vendor_idr)
);
CREATE INDEX idx_foodcourt_ledgers_vendor ON foodcourt_ledgers(outlet_id, vendor_id, settlement_status);

-- ============================================================================
-- G. KDS Kitchen Tickets & Print Jobs
-- ============================================================================
CREATE TABLE kitchen_tickets (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    order_id            UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    station_id          UUID NOT NULL REFERENCES kitchen_stations(id) ON DELETE RESTRICT,
    vendor_id           UUID REFERENCES foodcourt_vendors(id) ON DELETE SET NULL,
    batch_no            SMALLINT NOT NULL DEFAULT 1,
    queue_number        INTEGER NOT NULL,
    table_label         TEXT NOT NULL DEFAULT '',
    status              TEXT NOT NULL DEFAULT 'QUEUED'
                        CHECK (status IN ('QUEUED', 'COOKING', 'READY', 'SERVED', 'CANCELLED')),
    sequence_id         BIGINT NOT NULL,
    queued_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    cooking_started_at  TIMESTAMPTZ,
    ready_at            TIMESTAMPTZ,
    served_at           TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_kitchen_tickets_kds_poll
    ON kitchen_tickets(outlet_id, station_id, status, sequence_id);
CREATE INDEX idx_kitchen_tickets_queue_display
    ON kitchen_tickets(outlet_id, status, updated_at DESC);

CREATE TABLE kitchen_ticket_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    kitchen_ticket_id   UUID NOT NULL REFERENCES kitchen_tickets(id) ON DELETE CASCADE,
    order_item_id       UUID NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
    UNIQUE (kitchen_ticket_id, order_item_id)
);

CREATE TABLE print_jobs (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    printer_id          UUID NOT NULL REFERENCES printers(id) ON DELETE RESTRICT,
    order_id            UUID REFERENCES orders(id) ON DELETE SET NULL,
    kitchen_ticket_id   UUID REFERENCES kitchen_tickets(id) ON DELETE SET NULL,
    job_type            TEXT NOT NULL
                        CHECK (job_type IN (
                            'RECEIPT', 'KITCHEN_TICKET', 'OPEN_BILL_CHECK',
                            'SHIFT_SUMMARY', 'TEST_PRINT'
                        )),
    payload             JSONB NOT NULL,
    status              TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'DISPATCHED', 'PRINTED', 'FAILED')),
    attempt_count       SMALLINT NOT NULL DEFAULT 0,
    last_error          TEXT NOT NULL DEFAULT '',
    dispatched_at       TIMESTAMPTZ,
    printed_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_print_jobs_pending
    ON print_jobs(outlet_id, status, created_at)
    WHERE status IN ('PENDING', 'DISPATCHED');
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TABLE IF EXISTS print_jobs;
DROP TABLE IF EXISTS kitchen_ticket_items;
DROP TABLE IF EXISTS kitchen_tickets;
DROP TABLE IF EXISTS foodcourt_ledgers;
DROP TABLE IF EXISTS webhook_events;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS void_audits;
DROP TABLE IF EXISTS point_ledgers;
DROP TABLE IF EXISTS order_item_modifiers;
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS outlet_event_sequences;
DROP TABLE IF EXISTS outlet_daily_sequences;
DROP TABLE IF EXISTS idempotency_keys;
DROP TABLE IF EXISTS shift_cash_movements;
DROP TABLE IF EXISTS shifts;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS product_modifier_groups;
DROP TABLE IF EXISTS modifiers;
DROP TABLE IF EXISTS modifier_groups;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS categories;
DROP TABLE IF EXISTS table_sessions;
DROP TABLE IF EXISTS dining_tables;
DROP TABLE IF EXISTS printers;
DROP TABLE IF EXISTS print_agents;
DROP TABLE IF EXISTS refresh_tokens;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS kitchen_stations;
DROP TABLE IF EXISTS foodcourt_vendors;
DROP TABLE IF EXISTS outlet_waha_configs;
DROP TABLE IF EXISTS outlet_payment_configs;
DROP TABLE IF EXISTS outlet_settings;
DROP TABLE IF EXISTS outlets;
DROP TABLE IF EXISTS tenants;
-- +goose StatementEnd

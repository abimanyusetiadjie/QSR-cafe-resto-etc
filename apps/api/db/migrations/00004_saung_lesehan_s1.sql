-- +goose Up
-- +goose StatementBegin

-- 1. Dining table housekeeping lifecycle (CLEAN | NEEDS_CLEANING) for Saung/Lesehan turnaround
ALTER TABLE dining_tables
    ADD COLUMN IF NOT EXISTS cleaning_status TEXT NOT NULL DEFAULT 'CLEAN'
    CHECK (cleaning_status IN ('CLEAN', 'NEEDS_CLEANING'));

-- 2. Table sessions: CANCELLED status (empty session mistake), Down Payment (DP) tracking & guest notes
ALTER TABLE table_sessions DROP CONSTRAINT IF EXISTS table_sessions_status_check;
ALTER TABLE table_sessions
    ADD CONSTRAINT table_sessions_status_check
    CHECK (status IN ('OPEN', 'MERGED', 'CLOSED', 'CANCELLED'));

ALTER TABLE table_sessions
    ADD COLUMN IF NOT EXISTS down_payment_idr BIGINT NOT NULL DEFAULT 0 CHECK (down_payment_idr >= 0),
    ADD COLUMN IF NOT EXISTS dp_applied_idr BIGINT NOT NULL DEFAULT 0 CHECK (dp_applied_idr >= 0),
    ADD COLUMN IF NOT EXISTS guest_notes TEXT NOT NULL DEFAULT '';

-- 3. Support DEPOSIT_DP payment method so Reservation DP reduces due balance without distorting PBJT tax
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_method_check;
ALTER TABLE payments
    ADD CONSTRAINT payments_method_check
    CHECK (method IN ('QRIS_DYNAMIC', 'CASH', 'EDC', 'TRANSFER', 'DEPOSIT_DP'));

-- 4. Support PROFORMA_BILL (Nota Sementara) & CHECKER_SLIP (Runner Nampan) print jobs + anti-fraud counter
ALTER TABLE print_jobs DROP CONSTRAINT IF EXISTS print_jobs_job_type_check;
ALTER TABLE print_jobs
    ADD CONSTRAINT print_jobs_job_type_check
    CHECK (job_type IN (
        'RECEIPT', 'KITCHEN_TICKET', 'CUP_STICKER',
        'OPEN_BILL_CHECK', 'PROFORMA_BILL', 'CHECKER_SLIP',
        'SHIFT_SUMMARY', 'TEST_PRINT'
    ));

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS prebill_print_count INTEGER NOT NULL DEFAULT 0 CHECK (prebill_print_count >= 0);

-- 5. Per-item served timestamp groundwork for Saung Checker / Runner verification
ALTER TABLE order_items
    ADD COLUMN IF NOT EXISTS served_at TIMESTAMPTZ;

-- 6. Real-time Table Service Calls (Panggil Pelayan / Minta Bill / Minta Sambal-Alat / Rapikan Meja)
CREATE TABLE IF NOT EXISTS table_service_calls (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outlet_id           UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    table_id            UUID NOT NULL REFERENCES dining_tables(id) ON DELETE CASCADE,
    table_session_id    UUID REFERENCES table_sessions(id) ON DELETE SET NULL,
    table_label         TEXT NOT NULL DEFAULT '',
    call_type           TEXT NOT NULL CHECK (call_type IN ('CALL_WAITER', 'REQUEST_BILL', 'CUTLERY_REFILL', 'CLEAR_TABLE')),
    note                TEXT NOT NULL DEFAULT '',
    status              TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    resolved_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_table_service_calls_outlet_status
    ON table_service_calls(outlet_id, status, created_at DESC);

-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin

DROP TABLE IF EXISTS table_service_calls;

ALTER TABLE order_items
    DROP COLUMN IF EXISTS served_at;

ALTER TABLE orders
    DROP COLUMN IF EXISTS prebill_print_count;

ALTER TABLE print_jobs DROP CONSTRAINT IF EXISTS print_jobs_job_type_check;
ALTER TABLE print_jobs
    ADD CONSTRAINT print_jobs_job_type_check
    CHECK (job_type IN (
        'RECEIPT', 'KITCHEN_TICKET', 'CUP_STICKER',
        'OPEN_BILL_CHECK', 'SHIFT_SUMMARY', 'TEST_PRINT'
    ));

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_method_check;
ALTER TABLE payments
    ADD CONSTRAINT payments_method_check
    CHECK (method IN ('QRIS_DYNAMIC', 'CASH', 'EDC', 'TRANSFER'));

ALTER TABLE table_sessions
    DROP COLUMN IF EXISTS guest_notes,
    DROP COLUMN IF EXISTS dp_applied_idr,
    DROP COLUMN IF EXISTS down_payment_idr;

ALTER TABLE table_sessions DROP CONSTRAINT IF EXISTS table_sessions_status_check;
ALTER TABLE table_sessions
    ADD CONSTRAINT table_sessions_status_check
    CHECK (status IN ('OPEN', 'MERGED', 'CLOSED'));

ALTER TABLE dining_tables
    DROP COLUMN IF EXISTS cleaning_status;

-- +goose StatementEnd

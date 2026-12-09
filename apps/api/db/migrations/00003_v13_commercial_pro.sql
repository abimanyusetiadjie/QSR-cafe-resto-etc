-- +goose Up
-- +goose StatementBegin

-- 1. Support TSPL Cup Sticker thermal label printers (40x30mm, 50x30mm) alongside 58mm/80mm ESC/POS
ALTER TABLE printers DROP CONSTRAINT IF EXISTS printers_role_check;
ALTER TABLE printers
    ADD CONSTRAINT printers_role_check
    CHECK (role IN ('CASHIER_RECEIPT', 'KITCHEN_TICKET', 'CUP_STICKER'));

ALTER TABLE printers DROP CONSTRAINT IF EXISTS printers_paper_width_mm_check;
ALTER TABLE printers
    ADD CONSTRAINT printers_paper_width_mm_check
    CHECK (paper_width_mm IN (40, 50, 58, 80));

ALTER TABLE print_jobs DROP CONSTRAINT IF EXISTS print_jobs_job_type_check;
ALTER TABLE print_jobs
    ADD CONSTRAINT print_jobs_job_type_check
    CHECK (job_type IN (
        'RECEIPT', 'KITCHEN_TICKET', 'CUP_STICKER',
        'OPEN_BILL_CHECK', 'SHIFT_SUMMARY', 'TEST_PRINT'
    ));

-- 2. UU PDP No. 27/2022 Anonymization & Cafe Stamp Card progress on customers
ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS stamps_count INTEGER NOT NULL DEFAULT 0 CHECK (stamps_count >= 0),
    ADD COLUMN IF NOT EXISTS anonymized_at TIMESTAMPTZ;

-- 3. Auto-Promo Happy Hour support on vouchers
ALTER TABLE vouchers
    ADD COLUMN IF NOT EXISTS auto_apply BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS happy_hour_start TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS happy_hour_end TEXT NOT NULL DEFAULT '';

-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE vouchers
    DROP COLUMN IF EXISTS happy_hour_end,
    DROP COLUMN IF EXISTS happy_hour_start,
    DROP COLUMN IF EXISTS auto_apply;

ALTER TABLE customers
    DROP COLUMN IF EXISTS anonymized_at,
    DROP COLUMN IF EXISTS stamps_count;

ALTER TABLE print_jobs DROP CONSTRAINT IF EXISTS print_jobs_job_type_check;
ALTER TABLE print_jobs
    ADD CONSTRAINT print_jobs_job_type_check
    CHECK (job_type IN ('RECEIPT', 'KITCHEN_TICKET', 'OPEN_BILL_CHECK', 'SHIFT_SUMMARY', 'TEST_PRINT'));

ALTER TABLE printers DROP CONSTRAINT IF EXISTS printers_paper_width_mm_check;
ALTER TABLE printers
    ADD CONSTRAINT printers_paper_width_mm_check
    CHECK (paper_width_mm IN (58, 80));

ALTER TABLE printers DROP CONSTRAINT IF EXISTS printers_role_check;
ALTER TABLE printers
    ADD CONSTRAINT printers_role_check
    CHECK (role IN ('CASHIER_RECEIPT', 'KITCHEN_TICKET'));
-- +goose StatementEnd

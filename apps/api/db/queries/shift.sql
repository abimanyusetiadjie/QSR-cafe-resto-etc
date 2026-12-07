-- name: GetActiveShiftByCashierAndOutlet :one
SELECT * FROM shifts
WHERE outlet_id = $1 AND cashier_user_id = $2 AND status = 'OPEN'
LIMIT 1;

-- name: GetShiftByIDAndOutlet :one
SELECT * FROM shifts
WHERE outlet_id = $1 AND id = $2
LIMIT 1;

-- name: CreateShift :one
INSERT INTO shifts (
    outlet_id, cashier_user_id, status, opening_cash_idr, expected_cash_idr, notes
) VALUES (
    $1, $2, 'OPEN', $3, $3, $4
)
RETURNING *;

-- name: CreateShiftCashMovement :one
INSERT INTO shift_cash_movements (
    outlet_id, shift_id, movement_type, amount_idr, reason, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6
)
RETURNING *;

-- name: ListShiftCashMovements :many
SELECT * FROM shift_cash_movements
WHERE outlet_id = $1 AND shift_id = $2
ORDER BY created_at ASC;

-- name: SumPaidCashPaymentsByShift :one
SELECT COALESCE(SUM(amount_idr), 0)::bigint AS total_cash_idr
FROM payments
WHERE outlet_id = $1
  AND shift_id = $2
  AND method = 'CASH'
  AND status = 'PAID';

-- name: SumShiftCashMovementsByType :one
SELECT
    COALESCE(SUM(CASE WHEN movement_type = 'CASH_IN' THEN amount_idr ELSE 0 END), 0)::bigint AS total_cash_in_idr,
    COALESCE(SUM(CASE WHEN movement_type = 'CASH_OUT' THEN amount_idr ELSE 0 END), 0)::bigint AS total_cash_out_idr
FROM shift_cash_movements
WHERE outlet_id = $1 AND shift_id = $2;

-- name: CloseShift :one
UPDATE shifts
SET
    status = 'CLOSED',
    expected_cash_idr = $3,
    actual_cash_idr = $4,
    variance_cash_idr = $5,
    notes = $6,
    closed_at = NOW()
WHERE outlet_id = $1 AND id = $2 AND status = 'OPEN'
RETURNING *;

-- name: ListShiftsByOutlet :many
SELECT s.*, u.full_name AS cashier_name, u.email AS cashier_email
FROM shifts s
INNER JOIN users u ON u.id = s.cashier_user_id
WHERE s.outlet_id = $1
ORDER BY s.opened_at DESC
LIMIT 50;

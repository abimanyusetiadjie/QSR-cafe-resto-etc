-- name: CreatePrintAgent :one
INSERT INTO print_agents (outlet_id, name, agent_key_hash, status, app_version)
VALUES ($1, $2, $3, 'OFFLINE', '')
RETURNING *;

-- name: GetPrintAgentByKeyHash :one
SELECT * FROM print_agents
WHERE agent_key_hash = $1
LIMIT 1;

-- name: ListPrintAgentsByOutlet :many
SELECT * FROM print_agents
WHERE outlet_id = $1
ORDER BY created_at ASC;

-- name: UpdatePrintAgentStatus :one
UPDATE print_agents
SET
    status = sqlc.arg(status)::text,
    app_version = CASE WHEN sqlc.arg(app_version)::text <> '' THEN sqlc.arg(app_version)::text ELSE app_version END,
    last_heartbeat_at = NOW(),
    updated_at = NOW()
WHERE id = sqlc.arg(id)::uuid
RETURNING *;

-- name: TouchPrintAgentHeartbeat :exec
UPDATE print_agents
SET
    status = 'ONLINE',
    app_version = CASE WHEN sqlc.arg(app_version)::text <> '' THEN sqlc.arg(app_version)::text ELSE app_version END,
    last_heartbeat_at = NOW(),
    updated_at = NOW()
WHERE id = sqlc.arg(id)::uuid;

-- name: CreatePrinter :one
INSERT INTO printers (
    outlet_id, print_agent_id, station_id, name, role,
    connection_type, connection_target, paper_width_mm, copies, is_active
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
)
RETURNING *;

-- name: GetPrinterByID :one
SELECT * FROM printers
WHERE outlet_id = $1 AND id = $2
LIMIT 1;

-- name: ListPrintersByOutlet :many
SELECT * FROM printers
WHERE outlet_id = $1
ORDER BY role ASC, name ASC;

-- name: ListActivePrintersByOutletAndRole :many
SELECT * FROM printers
WHERE outlet_id = $1 AND role = $2 AND is_active = TRUE
ORDER BY name ASC;

-- name: ListActivePrintersByStation :many
SELECT * FROM printers
WHERE outlet_id = $1 AND station_id = $2 AND role IN ('KITCHEN_TICKET', 'CUP_STICKER') AND is_active = TRUE
ORDER BY name ASC;

-- name: CreatePrintJob :one
INSERT INTO print_jobs (
    outlet_id, printer_id, order_id, kitchen_ticket_id, job_type, payload, status
) VALUES (
    $1, $2, $3, $4, $5, $6, 'PENDING'
)
RETURNING *;

-- name: ListPendingPrintJobsByOutlet :many
SELECT pj.*, p.name AS printer_name, p.connection_type, p.connection_target, p.paper_width_mm, p.copies
FROM print_jobs pj
INNER JOIN printers p ON p.id = pj.printer_id
WHERE pj.outlet_id = $1
  AND pj.status IN ('PENDING', 'DISPATCHED')
  AND pj.attempt_count < 5
ORDER BY pj.created_at ASC
LIMIT 50;

-- name: MarkPrintJobDispatched :one
UPDATE print_jobs
SET
    status = 'DISPATCHED',
    attempt_count = attempt_count + 1,
    dispatched_at = NOW()
WHERE outlet_id = $1 AND id = $2
RETURNING *;

-- name: UpdatePrintJobAck :one
UPDATE print_jobs
SET
    status = $3,
    last_error = $4,
    printed_at = CASE WHEN $3 = 'PRINTED' THEN NOW() ELSE printed_at END
WHERE outlet_id = $1 AND id = $2
RETURNING *;

package ws

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
)

// Standard real-time event types defined in docs/api-contract.md.
const (
	EventKDSTicketCreated  = "KDS_TICKET_CREATED"
	EventKDSTicketUpdated  = "KDS_TICKET_UPDATED"
	EventOrderPaymentPaid  = "ORDER_PAYMENT_PAID"
	EventOrderExpired      = "ORDER_EXPIRED"
	EventPrintAgentStatus  = "PRINT_AGENT_STATUS"
	EventPrintJobDispatch  = "PRINT_JOB_DISPATCH"
	EventAgentHeartbeat    = "AGENT_HEARTBEAT"
	EventPrintJobAck       = "PRINT_JOB_ACK"
	EventTableCallCreated        = "TABLE_CALL_CREATED"
	EventTableCallResolved       = "TABLE_CALL_RESOLVED"
	EventMenuAvailabilityUpdated = "MENU_AVAILABILITY_UPDATED"
	EventOrderItemServed         = "ORDER_ITEM_SERVED"
	EventOrderItemWeightUpdated  = "ORDER_ITEM_WEIGHT_UPDATED"
)

// Event is the canonical JSON frame sent over all WebSocket rooms.
type Event struct {
	Type       string    `json:"type"`
	OutletID   uuid.UUID `json:"outlet_id"`
	SequenceID int64     `json:"sequence_id,omitempty"`
	Timestamp  time.Time `json:"timestamp"`
	Payload    any       `json:"payload"`
}

type client struct {
	id        uuid.UUID
	outletID  uuid.UUID
	stationID *uuid.UUID
	orderKey  string
	isAgent   bool
	sendCh    chan []byte
	conn      *websocket.Conn
}

// Hub manages WebSocket rooms per outlet/station, order tracker, and print agent.
type Hub struct {
	mu            sync.RWMutex
	outletClients map[uuid.UUID]map[uuid.UUID]*client
	orderClients  map[string]map[uuid.UUID]*client
	agentClients  map[uuid.UUID]map[uuid.UUID]*client
	log           *slog.Logger
}

// NewHub constructs a ready-to-use WebSocket Hub.
func NewHub(log *slog.Logger) *Hub {
	return &Hub{
		outletClients: make(map[uuid.UUID]map[uuid.UUID]*client),
		orderClients:  make(map[string]map[uuid.UUID]*client),
		agentClients:  make(map[uuid.UUID]map[uuid.UUID]*client),
		log:           log,
	}
}

func orderRoomKey(outletSlug, orderNumber string) string {
	return outletSlug + ":" + orderNumber
}

func (h *Hub) registerOutletClient(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.outletClients[c.outletID] == nil {
		h.outletClients[c.outletID] = make(map[uuid.UUID]*client)
	}
	h.outletClients[c.outletID][c.id] = c
}

func (h *Hub) unregisterOutletClient(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if group, ok := h.outletClients[c.outletID]; ok {
		if _, exists := group[c.id]; exists {
			delete(group, c.id)
			close(c.sendCh)
		}
		if len(group) == 0 {
			delete(h.outletClients, c.outletID)
		}
	}
}

func (h *Hub) registerOrderClient(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.orderClients[c.orderKey] == nil {
		h.orderClients[c.orderKey] = make(map[uuid.UUID]*client)
	}
	h.orderClients[c.orderKey][c.id] = c
}

func (h *Hub) unregisterOrderClient(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if group, ok := h.orderClients[c.orderKey]; ok {
		if _, exists := group[c.id]; exists {
			delete(group, c.id)
			close(c.sendCh)
		}
		if len(group) == 0 {
			delete(h.orderClients, c.orderKey)
		}
	}
}

func (h *Hub) registerAgentClient(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.agentClients[c.outletID] == nil {
		h.agentClients[c.outletID] = make(map[uuid.UUID]*client)
	}
	h.agentClients[c.outletID][c.id] = c
}

func (h *Hub) unregisterAgentClient(c *client) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	remaining := 0
	if group, ok := h.agentClients[c.outletID]; ok {
		if _, exists := group[c.id]; exists {
			delete(group, c.id)
			close(c.sendCh)
		}
		remaining = len(group)
		if remaining == 0 {
			delete(h.agentClients, c.outletID)
		}
	}
	return remaining > 0
}

// IsPrintAgentOnline reports whether at least one Print Agent is currently connected for outletID.
func (h *Hub) IsPrintAgentOnline(outletID uuid.UUID) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.agentClients[outletID]) > 0
}

// BroadcastOutlet sends an event to all KDS/Queue clients subscribed to outletID.
// Non-blocking channel sends occur under RLock to eliminate send-on-closed-channel races.
func (h *Hub) BroadcastOutlet(outletID uuid.UUID, stationID *uuid.UUID, evt Event) {
	if evt.Timestamp.IsZero() {
		evt.Timestamp = time.Now().UTC()
	}
	evt.OutletID = outletID

	raw, err := json.Marshal(evt)
	if err != nil {
		if h.log != nil {
			h.log.Error("ws.BroadcastOutlet: marshal failed", "err", err)
		}
		return
	}

	h.mu.RLock()
	defer h.mu.RUnlock()

	for _, c := range h.outletClients[outletID] {
		if stationID != nil && c.stationID != nil && *c.stationID != *stationID {
			continue
		}
		select {
		case c.sendCh <- raw:
		default:
			if h.log != nil {
				h.log.Warn("ws.BroadcastOutlet: slow client buffer full, dropping frame", "client_id", c.id)
			}
		}
	}
}

// BroadcastOrder sends a real-time event to customer devices tracking a specific order number.
func (h *Hub) BroadcastOrder(outletSlug, orderNumber string, evt Event) {
	if evt.Timestamp.IsZero() {
		evt.Timestamp = time.Now().UTC()
	}
	raw, err := json.Marshal(evt)
	if err != nil {
		if h.log != nil {
			h.log.Error("ws.BroadcastOrder: marshal failed", "err", err)
		}
		return
	}

	key := orderRoomKey(outletSlug, orderNumber)
	h.mu.RLock()
	defer h.mu.RUnlock()

	for _, c := range h.orderClients[key] {
		select {
		case c.sendCh <- raw:
		default:
			if h.log != nil {
				h.log.Warn("ws.BroadcastOrder: slow customer client dropped frame", "order", orderNumber)
			}
		}
	}
}

// SendToPrintAgent dispatches a PRINT_JOB_DISPATCH event to active print agents of outletID.
// Returns true if dispatched to at least one connected agent.
func (h *Hub) SendToPrintAgent(outletID uuid.UUID, evt Event) bool {
	if evt.Timestamp.IsZero() {
		evt.Timestamp = time.Now().UTC()
	}
	evt.OutletID = outletID

	raw, err := json.Marshal(evt)
	if err != nil {
		if h.log != nil {
			h.log.Error("ws.SendToPrintAgent: marshal failed", "err", err)
		}
		return false
	}

	h.mu.RLock()
	defer h.mu.RUnlock()

	sent := false
	for _, c := range h.agentClients[outletID] {
		select {
		case c.sendCh <- raw:
			sent = true
		default:
			if h.log != nil {
				h.log.Warn("ws.SendToPrintAgent: agent buffer full", "outlet_id", outletID, "client_id", c.id)
			}
		}
	}
	return sent
}

func writePump(ctx context.Context, cancel context.CancelFunc, c *client, log *slog.Logger) {
	defer cancel()

	pingTicker := time.NewTicker(15 * time.Second)
	defer pingTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case msg, ok := <-c.sendCh:
			if !ok {
				return
			}
			writeCtx, wCancel := context.WithTimeout(ctx, 10*time.Second)
			err := c.conn.Write(writeCtx, websocket.MessageText, msg)
			wCancel()
			if err != nil {
				if log != nil {
					log.Debug("ws.writePump: write closed", "client_id", c.id, "err", err)
				}
				return
			}
		case <-pingTicker.C:
			pingCtx, pCancel := context.WithTimeout(ctx, 5*time.Second)
			err := c.conn.Ping(pingCtx)
			pCancel()
			if err != nil {
				if log != nil {
					log.Debug("ws.writePump: ping failed", "client_id", c.id, "err", err)
				}
				return
			}
		}
	}
}

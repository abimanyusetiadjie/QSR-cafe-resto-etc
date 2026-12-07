package ws

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
)

// PrintAgentCallbacks connects the WebSocket handler with print job orchestration without import cycles.
type PrintAgentCallbacks interface {
	DispatchPendingForOutlet(ctx context.Context, outletID uuid.UUID)
	HandleAgentAck(ctx context.Context, outletID, printJobID uuid.UUID, status, lastError string) error
}

// Handler upgrades HTTP connections into authenticated or scoped WebSocket rooms.
type Handler struct {
	hub             *Hub
	queries         db.Querier
	jwtAccessSecret string
	originPatterns  []string
	allowDevOrigins bool
	agentCallbacks  PrintAgentCallbacks
	log             *slog.Logger
}

// NewHandler creates a WebSocket HTTP handler.
func NewHandler(
	hub *Hub,
	queries db.Querier,
	jwtAccessSecret string,
	corsOrigins []string,
	appEnv string,
	agentCallbacks PrintAgentCallbacks,
	log *slog.Logger,
) *Handler {
	patterns := make([]string, 0, len(corsOrigins)+4)
	for _, o := range corsOrigins {
		trimmed := strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(o), "https://"), "http://")
		if trimmed != "" {
			patterns = append(patterns, trimmed)
		}
	}
	allowDev := appEnv != "production"
	if allowDev || len(patterns) == 0 {
		patterns = append(patterns, "localhost:*", "127.0.0.1:*", "[::1]:*")
	}
	return &Handler{
		hub:             hub,
		queries:         queries,
		jwtAccessSecret: jwtAccessSecret,
		originPatterns:  patterns,
		allowDevOrigins: allowDev,
		agentCallbacks:  agentCallbacks,
		log:             log,
	}
}

func (h *Handler) acceptOptions() *websocket.AcceptOptions {
	return &websocket.AcceptOptions{
		OriginPatterns: h.originPatterns,
	}
}

// ServeKDS handles GET /ws/kds?outlet_id=<uuid>&station_id=<optional>&token=<jwt>.
func (h *Handler) ServeKDS(w http.ResponseWriter, r *http.Request) {
	rawToken := strings.TrimSpace(r.URL.Query().Get("token"))
	if rawToken == "" {
		authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
		rawToken = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
	}
	if rawToken == "" {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Token WebSocket KDS diperlukan.", nil, nil))
		return
	}

	claims := &middleware.Claims{}
	tok, err := jwt.ParseWithClaims(rawToken, claims, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("ws.ServeKDS: unexpected signing method %v", t.Header["alg"])
		}
		return []byte(h.jwtAccessSecret), nil
	})
	if err != nil || !tok.Valid {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Token WebSocket tidak valid.", nil, err))
		return
	}

	outletID, err := uuid.Parse(r.URL.Query().Get("outlet_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Query outlet_id tidak valid.", nil, err))
		return
	}

	switch claims.Role {
	case "superadmin":
		// Superadmin may observe any active outlet.
	case "owner":
		if claims.TenantID == nil {
			response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Akun owner tidak terikat tenant.", nil, nil))
			return
		}
		outletRow, err := h.queries.GetOutletByID(r.Context(), outletID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				response.Error(w, r, h.log, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err))
				return
			}
			response.Error(w, r, h.log, fmt.Errorf("ws.ServeKDS: lookup outlet: %w", err))
			return
		}
		if outletRow.TenantID != *claims.TenantID {
			response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet WebSocket bukan milik tenant Anda.", nil, nil))
			return
		}
	default:
		if claims.OutletID == nil || *claims.OutletID != outletID {
			response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet WebSocket tidak diizinkan.", nil, nil))
			return
		}
	}

	var stationID *uuid.UUID
	if stRaw := strings.TrimSpace(r.URL.Query().Get("station_id")); stRaw != "" {
		parsed, parseErr := uuid.Parse(stRaw)
		if parseErr != nil {
			response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Query station_id tidak valid.", nil, parseErr))
			return
		}
		stationID = &parsed
	}

	conn, err := websocket.Accept(w, r, h.acceptOptions())
	if err != nil {
		h.log.Warn("ws.ServeKDS: accept failed", "origin", r.Header.Get("Origin"), "err", err)
		return
	}
	defer func() {
		if closeErr := conn.CloseNow(); closeErr != nil {
			h.log.Debug("ws.ServeKDS: close conn", "err", closeErr)
		}
	}()

	c := &client{
		id:        uuid.New(),
		outletID:  outletID,
		stationID: stationID,
		sendCh:    make(chan []byte, 64),
		conn:      conn,
	}
	h.hub.registerOutletClient(c)
	defer h.hub.unregisterOutletClient(c)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	go writePump(ctx, cancel, c, h.log)

	// Send immediate print agent online/offline status snapshot only to this newly connected client.
	statusStr := "OFFLINE"
	if h.hub.IsPrintAgentOnline(outletID) {
		statusStr = "ONLINE"
	}
	if initialRaw, mErr := json.Marshal(Event{
		Type:      EventPrintAgentStatus,
		OutletID:  outletID,
		Timestamp: time.Now().UTC(),
		Payload:   map[string]string{"status": statusStr},
	}); mErr == nil {
		select {
		case c.sendCh <- initialRaw:
		default:
		}
	}

	for {
		if _, _, readErr := conn.Read(ctx); readErr != nil {
			return
		}
	}
}

// ServePublicQueue handles GET /ws/queue?outlet_slug=<slug> for public TV Queue Displays.
func (h *Handler) ServePublicQueue(w http.ResponseWriter, r *http.Request) {
	slug := strings.TrimSpace(r.URL.Query().Get("outlet_slug"))
	if slug == "" {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Query outlet_slug wajib diisi.", nil, nil))
		return
	}
	o, err := h.queries.GetOutletBySlug(r.Context(), slug)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			response.Error(w, r, h.log, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err))
			return
		}
		response.Error(w, r, h.log, fmt.Errorf("ws.ServePublicQueue: lookup outlet: %w", err))
		return
	}

	conn, err := websocket.Accept(w, r, h.acceptOptions())
	if err != nil {
		h.log.Warn("ws.ServePublicQueue: accept failed", "origin", r.Header.Get("Origin"), "err", err)
		return
	}
	defer func() {
		if closeErr := conn.CloseNow(); closeErr != nil {
			h.log.Debug("ws.ServePublicQueue: close conn", "err", closeErr)
		}
	}()

	c := &client{
		id:       uuid.New(),
		outletID: o.ID,
		sendCh:   make(chan []byte, 64),
		conn:     conn,
	}
	h.hub.registerOutletClient(c)
	defer h.hub.unregisterOutletClient(c)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go writePump(ctx, cancel, c, h.log)

	for {
		if _, _, readErr := conn.Read(ctx); readErr != nil {
			return
		}
	}
}

// ServeOrderTracker handles GET /ws/orders/{order_number}?outlet_slug=<slug>.
func (h *Handler) ServeOrderTracker(w http.ResponseWriter, r *http.Request) {
	orderNumber := strings.TrimSpace(chi.URLParam(r, "order_number"))
	slug := strings.TrimSpace(r.URL.Query().Get("outlet_slug"))
	if orderNumber == "" || slug == "" {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "order_number dan outlet_slug wajib diisi.", nil, nil))
		return
	}

	conn, err := websocket.Accept(w, r, h.acceptOptions())
	if err != nil {
		h.log.Warn("ws.ServeOrderTracker: accept failed", "origin", r.Header.Get("Origin"), "err", err)
		return
	}
	defer func() {
		if closeErr := conn.CloseNow(); closeErr != nil {
			h.log.Debug("ws.ServeOrderTracker: close conn", "err", closeErr)
		}
	}()

	c := &client{
		id:       uuid.New(),
		orderKey: orderRoomKey(slug, orderNumber),
		sendCh:   make(chan []byte, 32),
		conn:     conn,
	}
	h.hub.registerOrderClient(c)
	defer h.hub.unregisterOrderClient(c)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go writePump(ctx, cancel, c, h.log)

	for {
		if _, _, readErr := conn.Read(ctx); readErr != nil {
			return
		}
	}
}

// ServePrintAgent handles outbound WSS connections from local outlet Print Agents.
// Authenticates via X-Agent-Key header verified against print_agents.agent_key_hash.
func (h *Handler) ServePrintAgent(w http.ResponseWriter, r *http.Request) {
	agentKey := strings.TrimSpace(r.Header.Get("X-Agent-Key"))
	if agentKey == "" {
		response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Header X-Agent-Key wajib diisi.", nil, nil))
		return
	}

	keySum := sha256.Sum256([]byte(agentKey))
	keyHash := hex.EncodeToString(keySum[:])

	agentRow, err := h.queries.GetPrintAgentByKeyHash(r.Context(), keyHash)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			response.Error(w, r, h.log, response.NewAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Kunci Print Agent tidak valid.", nil, err))
			return
		}
		response.Error(w, r, h.log, fmt.Errorf("ws.ServePrintAgent: lookup agent: %w", err))
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true, // Non-browser CLI daemon has no browser Origin header.
	})
	if err != nil {
		h.log.Warn("ws.ServePrintAgent: accept failed", "err", err)
		return
	}
	defer func() {
		if closeErr := conn.CloseNow(); closeErr != nil {
			h.log.Debug("ws.ServePrintAgent: close conn", "err", closeErr)
		}
	}()

	c := &client{
		id:       uuid.New(),
		outletID: agentRow.OutletID,
		isAgent:  true,
		sendCh:   make(chan []byte, 64),
		conn:     conn,
	}
	h.hub.registerAgentClient(c)

	if _, updErr := h.queries.UpdatePrintAgentStatus(r.Context(), db.UpdatePrintAgentStatusParams{
		ID:         agentRow.ID,
		Status:     "ONLINE",
		AppVersion: r.Header.Get("X-Agent-Version"),
	}); updErr != nil {
		h.log.Warn("ws.ServePrintAgent: mark ONLINE failed", "agent_id", agentRow.ID, "err", updErr)
	}

	h.hub.BroadcastOutlet(agentRow.OutletID, nil, Event{
		Type:     EventPrintAgentStatus,
		OutletID: agentRow.OutletID,
		Payload: map[string]any{
			"agent_id": agentRow.ID,
			"name":     agentRow.Name,
			"status":   "ONLINE",
		},
	})
	h.log.Info("print_agent_connected", "agent_id", agentRow.ID, "outlet_id", agentRow.OutletID, "name", agentRow.Name)

	defer func() {
		stillOnline := h.hub.unregisterAgentClient(c)
		if !stillOnline {
			bgCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if _, updErr := h.queries.UpdatePrintAgentStatus(bgCtx, db.UpdatePrintAgentStatusParams{
				ID:     agentRow.ID,
				Status: "OFFLINE",
			}); updErr != nil {
				h.log.Warn("ws.ServePrintAgent: mark OFFLINE failed", "agent_id", agentRow.ID, "err", updErr)
			}
			h.hub.BroadcastOutlet(agentRow.OutletID, nil, Event{
				Type:     EventPrintAgentStatus,
				OutletID: agentRow.OutletID,
				Payload: map[string]any{
					"agent_id": agentRow.ID,
					"name":     agentRow.Name,
					"status":   "OFFLINE",
				},
			})
		}
		h.log.Info("print_agent_disconnected", "agent_id", agentRow.ID, "outlet_id", agentRow.OutletID)
	}()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go writePump(ctx, cancel, c, h.log)

	// Flush any pending print jobs queued while agent was offline.
	if h.agentCallbacks != nil {
		go h.agentCallbacks.DispatchPendingForOutlet(ctx, agentRow.OutletID)
	}

	for {
		_, data, readErr := conn.Read(ctx)
		if readErr != nil {
			return
		}
		var incoming struct {
			Type       string `json:"type"`
			AppVersion string `json:"app_version"`
			PrintJobID string `json:"print_job_id"`
			Status     string `json:"status"`
			Error      string `json:"error"`
		}
		if unmarshalErr := json.Unmarshal(data, &incoming); unmarshalErr != nil {
			h.log.Warn("ws.ServePrintAgent: invalid message from agent", "agent_id", agentRow.ID, "err", unmarshalErr)
			continue
		}

		switch incoming.Type {
		case EventAgentHeartbeat:
			if hbErr := h.queries.TouchPrintAgentHeartbeat(ctx, db.TouchPrintAgentHeartbeatParams{
				ID:         agentRow.ID,
				AppVersion: incoming.AppVersion,
			}); hbErr != nil {
				h.log.Warn("ws.ServePrintAgent: heartbeat update failed", "agent_id", agentRow.ID, "err", hbErr)
			}
		case EventPrintJobAck:
			if h.agentCallbacks != nil {
				jobID, parseErr := uuid.Parse(incoming.PrintJobID)
				if parseErr != nil {
					h.log.Warn("ws.ServePrintAgent: invalid print_job_id in ACK", "raw", incoming.PrintJobID)
					continue
				}
				if ackErr := h.agentCallbacks.HandleAgentAck(ctx, agentRow.OutletID, jobID, incoming.Status, incoming.Error); ackErr != nil {
					h.log.Warn("ws.ServePrintAgent: handle ACK failed", "job_id", jobID, "err", ackErr)
				}
			}
		}
	}
}

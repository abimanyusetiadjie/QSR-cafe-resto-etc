export type WSConnectionState = "connecting" | "connected" | "reconnecting" | "closed";

export interface WSEventFrame {
  type: string;
  outlet_id?: string;
  sequence_id?: number;
  timestamp?: string;
  payload?: unknown;
}

export interface ResilientWSOptions {
  url: string;
  initialSequenceId?: number;
  onEvent: (event: WSEventFrame) => void;
  onConnected?: (isReconnect: boolean) => void;
  onSequenceGap?: (expectedMin: number, received: number) => void;
  onStateChange?: (state: WSConnectionState) => void;
}

function getWSBaseUrl(): string {
  const configured =
    import.meta.env.VITE_WS_BASE_URL ||
    import.meta.env.NEXT_PUBLIC_WS_BASE_URL;
  if (configured && configured.trim().length > 0) {
    const cleaned = configured.trim().replace(/\/+$/, "");
    if (cleaned.startsWith("/") && typeof window !== "undefined") {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${window.location.host}${cleaned}`;
    }
    return cleaned;
  }
  return "ws://localhost:8080/ws";
}

export function buildWSUrl(pathWithQuery: string): string {
  const normalized = pathWithQuery.startsWith("/") ? pathWithQuery : `/${pathWithQuery}`;
  return `${getWSBaseUrl()}${normalized}`;
}

/**
 * WebSocket client with exponential backoff reconnect (1s -> 30s + jitter),
 * reconnect resync callback, and monotonic sequence_id gap detection (docs/Rules.md).
 */
export function createResilientWebSocket(options: ResilientWSOptions): {
  close: () => void;
  updateLastSequence: (seq: number) => void;
} {
  let socket: WebSocket | null = null;
  let closedManually = false;
  let hasConnectedOnce = false;
  let retryAttempt = 0;
  let reconnectTimer: number | null = null;
  let lastSeq = options.initialSequenceId ?? 0;

  function emitState(state: WSConnectionState) {
    options.onStateChange?.(state);
  }

  function scheduleReconnect() {
    if (closedManually) return;
    emitState("reconnecting");
    const baseDelay = Math.min(30000, 1000 * Math.pow(2, retryAttempt));
    const jitter = Math.floor(Math.random() * 400);
    retryAttempt = Math.min(retryAttempt + 1, 5);

    reconnectTimer = window.setTimeout(() => {
      connect();
    }, baseDelay + jitter);
  }

  function connect() {
    if (closedManually || typeof window === "undefined") return;
    emitState(retryAttempt === 0 && !hasConnectedOnce ? "connecting" : "reconnecting");

    try {
      socket = new WebSocket(options.url);
    } catch {
      scheduleReconnect();
      return;
    }

    socket.onopen = () => {
      const isReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      retryAttempt = 0;
      emitState("connected");
      options.onConnected?.(isReconnect);
    };

    socket.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as WSEventFrame;
        if (typeof parsed.sequence_id === "number" && parsed.sequence_id > 0) {
          if (lastSeq > 0 && parsed.sequence_id > lastSeq + 1) {
            options.onSequenceGap?.(lastSeq + 1, parsed.sequence_id);
          }
          if (parsed.sequence_id > lastSeq) {
            lastSeq = parsed.sequence_id;
          }
        }
        options.onEvent(parsed);
      } catch {
        // Ignore malformed non-JSON frames.
      }
    };

    socket.onerror = () => {
      socket?.close();
    };

    socket.onclose = () => {
      socket = null;
      if (!closedManually) {
        scheduleReconnect();
      } else {
        emitState("closed");
      }
    };
  }

  connect();

  return {
    close: () => {
      closedManually = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      socket?.close();
      socket = null;
      emitState("closed");
    },
    updateLastSequence: (seq: number) => {
      if (seq > lastSeq) {
        lastSeq = seq;
      }
    },
  };
}

import type { ClientWsMessage, DaemonConnectionInfo, ServerWsEvent } from '@izzy/shared';

const WS_CLOSE_DEVICE_REVOKED = 4001;
const RESUME_PING_TIMEOUT_MS = 2_500;
const HEARTBEAT_INTERVAL_MS = 25_000;

export class DaemonWsClient {
  private ws: WebSocket | null = null;
  private connection: DaemonConnectionInfo = { baseUrl: '', token: '' };
  private lastEventSeq = 0;
  private hasConnectedOnce = false;
  private subscribedSessions = new Set<string>();
  private lastPresence: { visible: boolean; focusedSessionId: string | null } | null = null;
  private pendingSessionReads = new Map<string, number>();
  private pendingButlerReadSeq: number | null = null;
  private lastSentSessionReadSeq = new Map<string, number>();
  private lastSentButlerReadSeq = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private pingTimeoutTimer: number | null = null;
  private stopped = true;

  constructor(
    private readonly onEvent: (event: ServerWsEvent) => void,
    private readonly onUnauthorized?: () => void,
  ) {}

  connect(connection: DaemonConnectionInfo): void {
    const sameConnection =
      this.connection.baseUrl === connection.baseUrl && this.connection.token === connection.token;
    if (
      sameConnection &&
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      this.stopped = false;
      return;
    }
    const hasPreviousConnection = this.connection.baseUrl !== '' || this.connection.token !== '';
    if (!sameConnection) {
      this.lastEventSeq = 0;
      this.hasConnectedOnce = false;
      if (hasPreviousConnection) {
        this.pendingSessionReads.clear();
        this.pendingButlerReadSeq = null;
        this.lastSentSessionReadSeq.clear();
        this.lastSentButlerReadSeq = 0;
      }
    }
    this.connection = connection;
    this.stopped = false;
    this.openSocket();
  }

  disconnect(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  sendPresence(visible: boolean, focusedSessionId: string | null): void {
    this.lastPresence = { visible, focusedSessionId };
    this.send({ type: 'client_presence', visible, focusedSessionId });
  }

  sendMarkSessionRead(sessionId: string, upToTurnSeq: number): void {
    if (!sessionId || !Number.isInteger(upToTurnSeq) || upToTurnSeq <= 0) return;
    const lastSent = this.lastSentSessionReadSeq.get(sessionId) ?? 0;
    if (upToTurnSeq <= lastSent) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.lastSentSessionReadSeq.set(sessionId, upToTurnSeq);
      this.pendingSessionReads.delete(sessionId);
      this.send({ type: 'mark_session_read', sessionId, upToTurnSeq });
      return;
    }
    const prevPending = this.pendingSessionReads.get(sessionId) ?? 0;
    if (upToTurnSeq > prevPending) {
      this.pendingSessionReads.set(sessionId, upToTurnSeq);
    }
  }

  sendMarkButlerRead(upToEntrySeq: number): void {
    if (!Number.isInteger(upToEntrySeq) || upToEntrySeq <= 0) return;
    if (upToEntrySeq <= this.lastSentButlerReadSeq) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.lastSentButlerReadSeq = upToEntrySeq;
      this.pendingButlerReadSeq = null;
      this.send({ type: 'mark_butler_read', upToEntrySeq });
      return;
    }
    if (this.pendingButlerReadSeq === null || upToEntrySeq > this.pendingButlerReadSeq) {
      this.pendingButlerReadSeq = upToEntrySeq;
    }
  }

  syncServerSessionReadSeq(sessionId: string, lastReadTurnSeq: number): void {
    const pending = this.pendingSessionReads.get(sessionId) ?? 0;
    if (pending <= lastReadTurnSeq) {
      this.pendingSessionReads.delete(sessionId);
      this.lastSentSessionReadSeq.set(sessionId, lastReadTurnSeq);
    }
  }

  syncServerButlerReadSeq(lastReadEntrySeq: number): void {
    if (this.pendingButlerReadSeq === null || this.pendingButlerReadSeq <= lastReadEntrySeq) {
      this.pendingButlerReadSeq = null;
      this.lastSentButlerReadSeq = lastReadEntrySeq;
    }
  }

  handleResumeCheck(): void {
    if (this.stopped) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.reconnectAttempt = 0;
      if (this.reconnectTimer !== null) {
        window.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.openSocket();
      return;
    }
    this.clearPingTimeout();
    this.send({ type: 'ping', ts: Date.now() });
    this.pingTimeoutTimer = window.setTimeout(() => {
      this.pingTimeoutTimer = null;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.close();
      }
    }, RESUME_PING_TIMEOUT_MS);
  }

  syncSubscribedSessions(sessionIds: readonly string[]): void {
    const next = new Set(sessionIds.filter(Boolean));
    for (const prevId of this.subscribedSessions) {
      if (!next.has(prevId)) {
        this.send({ type: 'unsubscribe_session', sessionId: prevId });
      }
    }
    for (const nextId of next) {
      if (!this.subscribedSessions.has(nextId)) {
        this.send({ type: 'subscribe_session', sessionId: nextId });
      }
    }
    this.subscribedSessions = next;
  }

  private buildWsUrl(): string {
    const base = this.connection.baseUrl.trim();
    const httpOrigin = base
      ? base.replace(/\/+$/, '')
      : typeof window !== 'undefined'
        ? window.location.origin
        : 'http://127.0.0.1:41931';
    const wsOrigin = httpOrigin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    const tokenQuery = this.connection.token
      ? `?token=${encodeURIComponent(this.connection.token)}`
      : '';
    return `${wsOrigin}/api/ws${tokenQuery}`;
  }

  private openSocket(): void {
    if (this.stopped) return;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    const socket = new WebSocket(this.buildWsUrl());
    this.ws = socket;

    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.startHeartbeat();
      for (const sessionId of this.subscribedSessions) {
        this.send({ type: 'subscribe_session', sessionId });
      }
      if (this.lastPresence) {
        this.send({
          type: 'client_presence',
          visible: this.lastPresence.visible,
          focusedSessionId: this.lastPresence.focusedSessionId,
        });
      }
      if (this.pendingSessionReads.size > 0) {
        for (const [sessionId, upToTurnSeq] of this.pendingSessionReads.entries()) {
          this.lastSentSessionReadSeq.set(sessionId, upToTurnSeq);
          this.send({ type: 'mark_session_read', sessionId, upToTurnSeq });
        }
        this.pendingSessionReads.clear();
      }
      if (this.pendingButlerReadSeq !== null) {
        const upToEntrySeq = this.pendingButlerReadSeq;
        this.pendingButlerReadSeq = null;
        this.lastSentButlerReadSeq = upToEntrySeq;
        this.send({ type: 'mark_butler_read', upToEntrySeq });
      }
      if (this.hasConnectedOnce) {
        this.send({ type: 'resume', lastEventSeq: this.lastEventSeq });
      }
      this.hasConnectedOnce = true;
    };

    socket.onmessage = (evt) => {
      if (typeof evt.data !== 'string') return;
      try {
        const parsed = JSON.parse(evt.data) as ServerWsEvent;
        if (parsed.type === 'pong') {
          this.clearPingTimeout();
          if (typeof parsed.eventSeq === 'number' && parsed.eventSeq !== this.lastEventSeq) {
            this.send({ type: 'resume', lastEventSeq: this.lastEventSeq });
          }
          return;
        }
        if (parsed.type === 'resync_required') {
          this.lastEventSeq = typeof parsed.eventSeq === 'number' ? parsed.eventSeq : 0;
          this.onEvent(parsed);
          return;
        }
        if (typeof parsed.eventSeq === 'number' && parsed.eventSeq > this.lastEventSeq) {
          this.lastEventSeq = parsed.eventSeq;
        }
        if (parsed.type === 'session_read_updated') {
          this.syncServerSessionReadSeq(parsed.sessionId, parsed.lastReadTurnSeq);
        } else if (parsed.type === 'butler_read_updated') {
          this.syncServerButlerReadSeq(parsed.lastReadEntrySeq);
        }
        this.onEvent(parsed);
      } catch {
        // Ignore malformed WS frames
      }
    };

    socket.onclose = (evt) => {
      this.clearHeartbeat();
      this.clearPingTimeout();
      if (this.ws === socket) {
        this.ws = null;
      }
      if (evt.code === WS_CLOSE_DEVICE_REVOKED) {
        this.stopped = true;
        this.onUnauthorized?.();
        return;
      }
      if (!this.stopped) {
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || this.stopped) return;
    const delayMs = Math.min(8000, 300 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt++;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (
        this.stopped ||
        !this.ws ||
        this.ws.readyState !== WebSocket.OPEN ||
        (typeof document !== 'undefined' && document.visibilityState !== 'visible')
      ) {
        return;
      }
      this.clearPingTimeout();
      this.send({ type: 'ping', ts: Date.now() });
      this.pingTimeoutTimer = window.setTimeout(() => {
        this.pingTimeoutTimer = null;
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.close();
        }
      }, RESUME_PING_TIMEOUT_MS);
    }, HEARTBEAT_INTERVAL_MS);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearPingTimeout(): void {
    if (this.pingTimeoutTimer !== null) {
      window.clearTimeout(this.pingTimeoutTimer);
      this.pingTimeoutTimer = null;
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearHeartbeat();
    this.clearPingTimeout();
  }

  private send(msg: ClientWsMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }
}

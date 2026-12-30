import type { IncomingMessage } from 'node:http';
import type { Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { ClientWsMessageSchema, type ServerWsEvent } from '@izzy/shared';
import { WebSocket, WebSocketServer } from 'ws';
import type { AuthContext, AuthVerifier } from '../mobile/authTypes';
import { constantTimeTokenEqual } from './authMiddleware';
import { isAllowedSameOriginRequest } from './originGuard';

export type ServerWsEventPayload =
  | Omit<Extract<ServerWsEvent, { type: 'pong' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'resync_required' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'workspace_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'directory_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'directory_deleted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'session_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'sessions_batch_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'turn_started' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'turn_item_delta' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'turn_item_upsert' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'turn_finished' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'artifact_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'artifact_turn_bound' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'artifacts_layout_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'toast' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'queue_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'annotation_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'annotations_batch_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'annotations_deleted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'user_input_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'workspace_setup_progress' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'workspace_deleted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'task_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'tasks_batch_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'task_deleted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'browser_ensure_mounted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'browser_activity_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'workflow_template_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'workflow_template_deleted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'workflow_run_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'workflow_runs_batch_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'workflow_run_deleted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'mobile_devices_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'butler_config_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'butler_entry_created' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'butler_bubble_delta' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'butler_entry_patched' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'butler_confirmation_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'butler_memory_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'butler_memory_deleted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'session_read_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'butler_read_updated' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'share_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'share_deleted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'share_comment_upserted' }>, 'eventSeq'>
  | Omit<Extract<ServerWsEvent, { type: 'share_comments_deleted' }>, 'eventSeq'>;

export interface ReadSyncHandlers {
  readonly onMarkSessionRead: (sessionId: string, upToTurnSeq: number) => void;
  readonly onMarkButlerRead: (upToEntrySeq: number) => void;
}

export const WS_CLOSE_DEVICE_REVOKED = 4001;

interface ClientMeta {
  readonly ws: WebSocket;
  readonly authKind: AuthContext['kind'];
  readonly deviceId: string | null;
  readonly subscribedSessions: Set<string>;
  readonly missedItemFromSeq: Map<string, number>;
  subscriptionFilteringActive: boolean;
  lastDeliveredSeq: number;
  visible: boolean;
  focusedSessionId: string | null;
}

const DEFAULT_AUTH_CONTEXT: AuthContext = { kind: 'daemon_bearer', deviceId: null };

export class EventBus {
  private seq = 0;
  private readonly buffer: ServerWsEvent[] = [];
  private readonly clients = new Set<ClientMeta>();
  private readonly listeners = new Set<(event: ServerWsEvent) => void>();
  private readSyncHandlers: ReadSyncHandlers | null = null;

  constructor(private readonly ringCapacity = 2000) {}

  setReadSyncHandlers(handlers: ReadSyncHandlers | null): void {
    this.readSyncHandlers = handlers;
  }

  get currentSeq(): number {
    return this.seq;
  }

  subscribe(listener: (event: ServerWsEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(payload: ServerWsEventPayload): ServerWsEvent {
    const event = { ...payload, eventSeq: ++this.seq } as ServerWsEvent;
    this.buffer.push(event);
    if (this.buffer.length > this.ringCapacity) {
      this.buffer.shift();
    }

    const encoded = JSON.stringify(event);
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (!this.shouldDeliverToClient(client, event)) {
        if (
          (event.type === 'turn_item_delta' || event.type === 'turn_item_upsert') &&
          !client.missedItemFromSeq.has(event.sessionId)
        ) {
          client.missedItemFromSeq.set(event.sessionId, event.eventSeq);
        }
        continue;
      }
      client.lastDeliveredSeq = event.eventSeq;
      client.ws.send(encoded);
    }
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors from event delivery
      }
    }
    return event;
  }

  attachClient(ws: WebSocket, authCtx: AuthContext = DEFAULT_AUTH_CONTEXT): void {
    const meta: ClientMeta = {
      ws,
      authKind: authCtx.kind,
      deviceId: authCtx.deviceId,
      subscribedSessions: new Set(),
      missedItemFromSeq: new Map(),
      subscriptionFilteringActive: false,
      lastDeliveredSeq: 0,
      visible: false,
      focusedSessionId: null,
    };
    this.clients.add(meta);

    ws.on('message', (raw) => {
      let json: unknown;
      try {
        json = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      const parsed = ClientWsMessageSchema.safeParse(json);
      if (!parsed.success) return;

      const msg = parsed.data;
      if (msg.type === 'ping') {
        ws.send(
          JSON.stringify({
            eventSeq: meta.lastDeliveredSeq,
            type: 'pong',
            ts: msg.ts,
          } satisfies ServerWsEvent),
        );
        return;
      }
      if (msg.type === 'subscribe_session') {
        meta.subscriptionFilteringActive = true;
        meta.subscribedSessions.add(msg.sessionId);
        this.replayMissedUpserts(meta, msg.sessionId);
        return;
      }
      if (msg.type === 'unsubscribe_session') {
        meta.subscriptionFilteringActive = true;
        meta.subscribedSessions.delete(msg.sessionId);
        return;
      }
      if (msg.type === 'client_presence') {
        meta.subscriptionFilteringActive = true;
        meta.visible = msg.visible;
        meta.focusedSessionId = msg.focusedSessionId;
        return;
      }
      if (msg.type === 'mark_session_read') {
        try {
          this.readSyncHandlers?.onMarkSessionRead(msg.sessionId, msg.upToTurnSeq);
        } catch {
          // Isolate read-sync handler errors from WS loop
        }
        return;
      }
      if (msg.type === 'mark_butler_read') {
        try {
          this.readSyncHandlers?.onMarkButlerRead(msg.upToEntrySeq);
        } catch {
          // Isolate read-sync handler errors from WS loop
        }
        return;
      }
      if (msg.type === 'resume') {
        this.handleResume(meta, msg.lastEventSeq);
      }
    });

    ws.on('close', () => {
      this.clients.delete(meta);
    });
  }

  disconnectDevice(deviceId: string): number {
    let closed = 0;
    for (const client of Array.from(this.clients)) {
      if (client.deviceId === deviceId) {
        closed += 1;
        this.clients.delete(client);
        client.ws.close(WS_CLOSE_DEVICE_REVOKED, 'Device revoked');
      }
    }
    return closed;
  }

  hasActiveFocusedDevice(sessionId: string): boolean {
    for (const client of this.clients) {
      if (
        client.ws.readyState === WebSocket.OPEN &&
        client.authKind === 'paired_device' &&
        client.visible &&
        client.focusedSessionId === sessionId
      ) {
        return true;
      }
    }
    return false;
  }

  hasActiveVisibleClient(opts?: { readonly includeDaemonBearer?: boolean }): boolean {
    const includeDaemonBearer = opts?.includeDaemonBearer === true;
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN || !client.visible) continue;
      if (
        client.authKind === 'paired_device' ||
        (includeDaemonBearer && client.authKind === 'daemon_bearer')
      ) {
        return true;
      }
    }
    return false;
  }

  closeAll(): void {
    for (const client of this.clients) {
      client.ws.close(1001, 'Daemon shutting down');
    }
    this.clients.clear();
  }

  private shouldDeliverToClient(client: ClientMeta, event: ServerWsEvent): boolean {
    if (event.type === 'turn_item_delta' || event.type === 'turn_item_upsert') {
      if (client.subscriptionFilteringActive && !client.subscribedSessions.has(event.sessionId)) {
        return false;
      }
    }
    return true;
  }

  private replayMissedUpserts(client: ClientMeta, sessionId: string): void {
    const missedFrom = client.missedItemFromSeq.get(sessionId);
    if (missedFrom === undefined) return;
    client.missedItemFromSeq.delete(sessionId);
    if (client.ws.readyState !== WebSocket.OPEN) return;

    const latestByItemKey = new Map<string, Extract<ServerWsEvent, { type: 'turn_item_upsert' }>>();
    for (const evt of this.buffer) {
      if (
        evt.type === 'turn_item_upsert' &&
        evt.sessionId === sessionId &&
        evt.eventSeq >= missedFrom
      ) {
        latestByItemKey.set(`${evt.turnId}:${evt.item.id}`, evt);
      }
    }
    const replayEvents = [...latestByItemKey.values()].sort((a, b) => a.eventSeq - b.eventSeq);
    for (const evt of replayEvents) {
      if (client.ws.readyState !== WebSocket.OPEN) break;
      client.lastDeliveredSeq = Math.max(client.lastDeliveredSeq, evt.eventSeq);
      client.ws.send(JSON.stringify(evt));
    }
  }

  private handleResume(client: ClientMeta, lastEventSeq: number): void {
    if (lastEventSeq === this.seq) {
      client.lastDeliveredSeq = Math.max(client.lastDeliveredSeq, lastEventSeq);
      return;
    }
    const oldestAvailable = this.buffer[0]?.eventSeq ?? this.seq + 1;
    if (lastEventSeq > this.seq || lastEventSeq + 1 < oldestAvailable) {
      client.lastDeliveredSeq = this.seq;
      client.ws.send(
        JSON.stringify({ eventSeq: this.seq, type: 'resync_required' } satisfies ServerWsEvent),
      );
      return;
    }

    client.lastDeliveredSeq = Math.max(client.lastDeliveredSeq, lastEventSeq);
    for (const evt of this.buffer) {
      if (evt.eventSeq > lastEventSeq && this.shouldDeliverToClient(client, evt)) {
        client.lastDeliveredSeq = evt.eventSeq;
        client.ws.send(JSON.stringify(evt));
      }
    }
  }
}

export function isAllowedWsOrigin(req: IncomingMessage): boolean {
  const forwardedHost = req.headers['x-forwarded-host'];
  const rawForwarded = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  const secFetchSite = req.headers['sec-fetch-site'];
  return isAllowedSameOriginRequest(
    {
      origin: req.headers.origin,
      host: req.headers.host,
      forwardedHost: rawForwarded,
      secFetchSite: Array.isArray(secFetchSite) ? secFetchSite[0] : secFetchSite,
    },
    {
      allowMissingOrigin: true,
      allowFileOrigin: true,
      allowNullOrigin: true,
      enforceSecFetchSite: true,
    },
  );
}

export type WsUpgradeRouteHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

export function attachWsUpgrade(
  server: HttpServer,
  eventBus: EventBus,
  verifierOrToken: AuthVerifier | string,
  extraHandlers?: ReadonlyMap<string, WsUpgradeRouteHandler>,
  preUpgradeGuard?: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean,
): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: { threshold: 1024 },
  });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    if (preUpgradeGuard?.(req, socket, head)) {
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const isMainWs = url.pathname === '/api/ws';
    const extraHandler = !isMainWs ? extraHandlers?.get(url.pathname) : undefined;
    if (!isMainWs && !extraHandler) {
      socket.destroy();
      return;
    }

    if (!isAllowedWsOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const authHeader = req.headers.authorization ?? '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const queryToken = url.searchParams.get('token')?.trim() ?? '';
    let authCtx: AuthContext | null = null;

    if (typeof verifierOrToken === 'string') {
      const presented = bearer || queryToken;
      if (presented && constantTimeTokenEqual(verifierOrToken, presented)) {
        authCtx = DEFAULT_AUTH_CONTEXT;
      }
    } else {
      authCtx = verifierOrToken.verifyHttpRequest({
        authorization: authHeader,
        queryToken,
        cookie: req.headers.cookie,
      });
    }

    if (!authCtx) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    if (extraHandler) {
      extraHandler(req, socket, head);
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      eventBus.attachClient(ws, authCtx);
    });
  });

  return wss;
}

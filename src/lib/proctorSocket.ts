import { resolveBearerToken } from './apiClient';
import type { Submission } from '../types/schema';

export type ProctorConnectionMode = 'ws' | 'polling' | 'disconnected';

export type ProctorRealtimeEvent =
  | { type: 'ws:connected'; userId: string; role: string; serverTime: number }
  | {
      type: 'proctor:submission_update';
      eventKind: string;
      submission: Submission;
      serverTime: number;
    }
  | {
      type: 'student:proctor_command';
      command: 'warn' | 'extend' | 'pause' | 'resume' | 'force_submit' | 'reopen';
      submission: Submission;
      serverTime: number;
      extraMinutes?: number;
      warningMessage?: string;
    };

const MAX_CONSECUTIVE_WS_FAILURES = 3;
const FAST_RETRY_MS = 4_000;
const POLLING_RETRY_WS_MS = 45_000;

/**
 * Connects to the proctoring WebSocket when supported by the host.
 * After consecutive upgrade failures (e.g., on serverless hosts like Vercel),
 * transitions cleanly into 'polling' mode and throttles background WS probes
 * instead of hammering failed upgrades every few seconds.
 */
export function connectProctorWebSocket(
  onEvent: (event: ProctorRealtimeEvent) => void,
  onStatusChange?: (connected: boolean) => void,
  onModeChange?: (mode: ProctorConnectionMode) => void
): () => void {
  let disposed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let consecutiveFailures = 0;

  const emitStatus = (mode: ProctorConnectionMode) => {
    onStatusChange?.(mode === 'ws');
    onModeChange?.(mode);
  };

  const scheduleReconnect = () => {
    if (disposed) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const usePollingFallback = consecutiveFailures >= MAX_CONSECUTIVE_WS_FAILURES;
    emitStatus(usePollingFallback ? 'polling' : 'disconnected');
    const delay = usePollingFallback ? POLLING_RETRY_WS_MS : FAST_RETRY_MS;
    reconnectTimer = setTimeout(connect, delay);
  };

  const connect = async () => {
    if (disposed) return;
    try {
      const token = await resolveBearerToken();
      if (!token || disposed) {
        emitStatus('disconnected');
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws/proctoring?token=${encodeURIComponent(token)}`;
      socket = new WebSocket(url);

      socket.onopen = () => {
        if (disposed) {
          socket?.close();
          return;
        }
        consecutiveFailures = 0;
        emitStatus('ws');
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      socket.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as ProctorRealtimeEvent;
          if (parsed && parsed.type) {
            onEvent(parsed);
          }
        } catch {
          // ignore malformed messages
        }
      };

      socket.onclose = () => {
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!disposed) {
          consecutiveFailures += 1;
          scheduleReconnect();
        }
      };

      socket.onerror = () => {
        // onclose will handle counting failures and scheduling reconnect/polling fallback
      };
    } catch {
      consecutiveFailures += 1;
      scheduleReconnect();
    }
  };

  connect();

  return () => {
    disposed = true;
    emitStatus('disconnected');
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (pingTimer) clearInterval(pingTimer);
    try {
      socket?.close();
    } catch {
      // ignore close errors
    }
  };
}

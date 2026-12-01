/**
 * Immediate feedback-status invalidation over an authenticated WebSocket.
 *
 * Browser WebSockets cannot attach x-app-key. The passphrase therefore rides
 * in a base64url-encoded Sec-WebSocket-Protocol token, which keeps it out of
 * URLs, browser history, and ordinary request logs. The Worker authenticates
 * the protocol before forwarding the upgrade to the per-app Durable Object.
 */

export type StatusEvent = {
  type: "feedback_changed" | "ready";
  at: number;
};

export function appKeyProtocol(appKey: string): string {
  const bytes = new TextEncoder().encode(appKey);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `app-key.${btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
}

export function statusEventsUrl(locationLike: Pick<Location, "protocol" | "host"> = window.location): string {
  const protocol = locationLike.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${locationLike.host}/events`;
}

type SubscribeOptions = {
  WebSocketImpl?: typeof WebSocket;
  url?: string;
  onConnected?: () => void;
};

/**
 * Subscribe until the returned cleanup function is called. Disconnects use a
 * capped exponential retry. Every successful (re)connect asks the caller to
 * refresh once, closing the tiny gap between disconnect and reconnection.
 */
export function subscribeToFeedbackStatus(
  appKey: string,
  onChange: (event: StatusEvent) => void,
  options: SubscribeOptions = {},
): () => void {
  const WebSocketImpl = options.WebSocketImpl ?? WebSocket;
  const url = options.url ?? statusEventsUrl();
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;
  let stopped = false;
  let failures = 0;

  const scheduleReconnect = () => {
    if (stopped || retryTimer != null) return;
    const delay = Math.min(30_000, 1_000 * (2 ** Math.min(failures, 5)));
    failures += 1;
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      connect();
    }, delay);
  };

  const connect = () => {
    if (stopped) return;
    try {
      socket = new WebSocketImpl(url, appKeyProtocol(appKey));
    } catch {
      scheduleReconnect();
      return;
    }
    socket.addEventListener("open", () => {
      failures = 0;
      options.onConnected?.();
    });
    socket.addEventListener("message", event => {
      try {
        const parsed = JSON.parse(String(event.data)) as StatusEvent;
        if (parsed?.type === "feedback_changed") onChange(parsed);
      } catch {
        // Unknown messages are forward-compatible and intentionally ignored.
      }
    });
    socket.addEventListener("close", scheduleReconnect);
    socket.addEventListener("error", () => socket?.close());
  };

  connect();
  return () => {
    stopped = true;
    if (retryTimer != null) window.clearTimeout(retryTimer);
    retryTimer = null;
    socket?.close(1000, "page closed");
    socket = null;
  };
}

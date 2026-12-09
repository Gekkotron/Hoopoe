import type { Notification } from '../../../../shared/api-contracts.js';

// Ids remembered for replay dedupe. The server only replays the last 60s of
// unread rows, so a few hundred ids is far more than one window can hold.
const SEEN_CAP = 500;

export function startNotificationsStream(onEvent: (n: Notification) => void): () => void {
  // jsdom (frontend unit tests) has no EventSource global — fail closed
  // instead of throwing out of the mount effect.
  if (typeof EventSource === 'undefined') return () => {};
  // Browser-only demo has no backend; opening the SSE would fail the
  // "no /api/* leaks" e2e assertion. Skip cleanly.
  if (import.meta.env.VITE_DEMO) return () => {};
  const es = new EventSource('/api/notifications/stream', { withCredentials: true });
  // On every (re)connect the backend replays the last 60s of unread rows so
  // a reconnect gap loses nothing. EventSource reconnects on its own, so the
  // same row can arrive twice: drop ids this stream already delivered, or
  // the toast and OS notification fire again.
  const seen = new Set<number>();
  es.onmessage = (ev) => {
    let n: Notification;
    try { n = JSON.parse(ev.data); } catch { return; /* ignore malformed frame */ }
    if (typeof n.id === 'number') {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      if (seen.size > SEEN_CAP) seen.delete(seen.values().next().value as number);
    }
    onEvent(n);
  };
  return () => es.close();
}

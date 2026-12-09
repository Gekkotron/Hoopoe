import { describe, it, expect, vi } from 'vitest';
import { startNotificationsStream } from '../stream.js';

class FakeES {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  close = vi.fn();
  constructor(public url: string) { (FakeES.instance = this); }
  static instance: FakeES | null = null;
}

describe('stream', () => {
  it('parses events and calls onEvent', () => {
    (globalThis as unknown as { EventSource: unknown }).EventSource = FakeES;
    const cb = vi.fn();
    const stop = startNotificationsStream(cb);
    FakeES.instance!.onmessage!({ data: JSON.stringify({ id: 1, kind: 'test', title: 'T', body: 'B', payload: { kind: 'test' }, readAt: null, createdAt: '2026-09-01T00:00:00Z' }) } as MessageEvent);
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ id: 1, kind: 'test' }));
    stop();
    expect(FakeES.instance!.close).toHaveBeenCalled();
  });

  // The backend replays the last 60s of unread rows on every (re)connect so a
  // reconnect gap loses nothing — the client must not toast those twice.
  it('drops a replayed event whose id was already delivered', () => {
    (globalThis as unknown as { EventSource: unknown }).EventSource = FakeES;
    const cb = vi.fn();
    const stop = startNotificationsStream(cb);
    const frame = (id: number) => ({ data: JSON.stringify({ id, kind: 'test', title: 'T', body: 'B', payload: { kind: 'test' }, readAt: null, createdAt: '2026-09-01T00:00:00Z' }) } as MessageEvent);
    FakeES.instance!.onmessage!(frame(1));
    FakeES.instance!.onmessage!(frame(2));
    // EventSource auto-reconnect: the server replays 1 and 2, then sends 3.
    FakeES.instance!.onmessage!(frame(1));
    FakeES.instance!.onmessage!(frame(2));
    FakeES.instance!.onmessage!(frame(3));
    expect(cb.mock.calls.map((c) => c[0].id)).toEqual([1, 2, 3]);
    stop();
  });
});

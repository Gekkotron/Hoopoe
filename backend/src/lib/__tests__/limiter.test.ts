import { describe, it, expect } from 'vitest';
import { createLimiter } from '../limiter.js';

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setImmediate(r));

describe('createLimiter', () => {
  it('runs at most `max` tasks at once and starts queued ones in order', async () => {
    const limit = createLimiter(2);
    const gates = [deferred(), deferred(), deferred(), deferred()];
    const started: number[] = [];
    const runs = gates.map((g, i) => limit(async () => { started.push(i); await g.promise; return i; }));

    await tick();
    expect(started).toEqual([0, 1]);
    expect(limit.active).toBe(2);
    expect(limit.pending).toBe(2);

    gates[1]!.resolve();
    await tick();
    expect(started).toEqual([0, 1, 2]);

    gates[0]!.resolve();
    gates[2]!.resolve();
    gates[3]!.resolve();
    await expect(Promise.all(runs)).resolves.toEqual([0, 1, 2, 3]);
    expect(limit.active).toBe(0);
    expect(limit.pending).toBe(0);
  });

  it('frees the slot when a task rejects and propagates the rejection', async () => {
    const limit = createLimiter(1);
    const failing = limit(async () => { throw new Error('boom'); });
    const next = limit(async () => 'ok');
    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
    expect(limit.active).toBe(0);
  });

  it('frees the slot when a task throws synchronously', async () => {
    const limit = createLimiter(1);
    const failing = limit(() => { throw new Error('sync'); });
    await expect(failing).rejects.toThrow('sync');
    await expect(limit(async () => 1)).resolves.toBe(1);
  });

  it('rejects a non-positive or non-integer limit', () => {
    expect(() => createLimiter(0)).toThrow();
    expect(() => createLimiter(1.5)).toThrow();
  });
});

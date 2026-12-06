// Minimal FIFO concurrency limiter: at most `max` tasks run at once, the
// rest wait in arrival order. A task's result (or rejection) is passed
// through unchanged; either way its slot is released for the next one.
export interface Limiter {
  <T>(task: () => T | Promise<T>): Promise<T>;
  readonly active: number;
  readonly pending: number;
}

export function createLimiter(max: number): Limiter {
  if (!Number.isInteger(max) || max < 1) {
    throw new Error(`limiter max must be a positive integer (got ${max})`);
  }
  let active = 0;
  const queue: Array<() => void> = [];

  const release = () => {
    active -= 1;
    const next = queue.shift();
    if (next) next();
  };

  const limit = <T>(task: () => T | Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const run = () => {
        active += 1;
        // Promise.resolve().then() turns a synchronous throw into a rejection.
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(release);
      };
      if (active < max) run();
      else queue.push(run);
    });

  Object.defineProperties(limit, {
    active: { get: () => active },
    pending: { get: () => queue.length },
  });
  return limit as Limiter;
}

import { afterAll, beforeAll } from 'vitest';

// Run the enclosing file/describe in a fixed IANA timezone. Node re-reads
// process.env.TZ on assignment, so this works mid-process. CI runners sit
// in UTC, where a UTC "today" and the local one never differ; pinning a
// zone ahead of UTC is what lets a just-after-local-midnight test catch a
// regression on every machine.
export function useTimezone(tz: string): void {
  let prev: string | undefined;
  beforeAll(() => {
    prev = process.env.TZ;
    process.env.TZ = tz;
  });
  afterAll(() => {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  });
}

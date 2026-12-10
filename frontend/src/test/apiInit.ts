import type { api } from '../api/client';

// Second argument handed to the mocked `api()` client in page tests (fetch
// options plus the `json` body shorthand), typed from the real client.
export type ApiInit = NonNullable<Parameters<typeof api>[1]>;

// The `json` body of a request, as a plain object for spreading/inspection.
export function jsonBody(init?: ApiInit): Record<string, unknown> {
  return (init?.json ?? {}) as Record<string, unknown>;
}

import { request, type FullConfig } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

// The desktop sidecar answers 403 to any request without the per-launch
// cookie (backend/src/http/launchToken.ts). The Tauri shell gets it by
// opening /__launch?token=<token> in the WebView; this global setup does the
// same handshake once and saves the cookie as the suite's storageState, so
// every page (and page.request) carries it.
//
// Only runs when HOOPOE_LAUNCH_TOKEN is set: the sidecar-bundle job in ci.yml
// boots the sidecar itself and knows the token.
export const LAUNCH_STATE = path.join('test-results', 'installed-launch-state.json');

export default async function launchSetup(config: FullConfig): Promise<void> {
  const token = process.env.HOOPOE_LAUNCH_TOKEN;
  if (!token) return;
  const baseURL = config.projects[0]?.use.baseURL;
  const ctx = await request.newContext({ baseURL });
  try {
    const denied = await ctx.get('/health');
    if (denied.status() !== 403) {
      throw new Error(`expected 403 without the launch cookie, got ${denied.status()}`);
    }
    const res = await ctx.get(`/__launch?token=${encodeURIComponent(token)}`, { maxRedirects: 0 });
    if (res.status() !== 302) {
      throw new Error(`/__launch answered ${res.status()}, expected a 302 that sets the cookie`);
    }
    await mkdir(path.dirname(LAUNCH_STATE), { recursive: true });
    await ctx.storageState({ path: LAUNCH_STATE });
  } finally {
    await ctx.dispose();
  }
}

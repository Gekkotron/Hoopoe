import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { userSettings } from '../../db/schema.js';
import { mergeSettings } from './schema.js';

// Shared accessor for the single settings field report routes need:
// the manual-FX display currency. `null` means per-currency mode (no
// conversion) — see domain/settings/defaults.ts.
export async function loadUserDisplayCurrency(uid: number): Promise<string | null> {
  const [row] = await db
    .select({ settings: userSettings.settings })
    .from(userSettings)
    .where(eq(userSettings.userId, uid));
  const merged = mergeSettings(row?.settings ?? {});
  return merged.displayCurrency;
}

// UI language the user last synced, for server-rendered notification text.
// null (never synced) renders in English.
export async function loadUserLanguage(uid: number): Promise<'en' | 'fr' | null> {
  const [row] = await db
    .select({ settings: userSettings.settings })
    .from(userSettings)
    .where(eq(userSettings.userId, uid));
  return mergeSettings(row?.settings ?? {}).language;
}

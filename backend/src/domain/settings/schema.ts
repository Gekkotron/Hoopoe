import { z } from 'zod';
import { DEFAULTS, DASHBOARD_SECTION_IDS } from './defaults.js';
import type {
  DashboardRange,
  DashboardChartScope,
  DashboardSectionId,
  TransactionsDefaultAccount,
} from './defaults.js';

export const BANK_SYNC_MAX_HOURS = 4;

const AccountIdKeyed = z.record(z.string().regex(/^\d+$/), z.number().nonnegative());

// CallMeBot WhatsApp relay: user activates it by messaging the bot once from
// their phone, pastes the returned apikey here, and every notification is
// forwarded as a WhatsApp text. The apikey is a bearer token for *this user's*
// line only. It is write-only: PATCH accepts it in plaintext (omit = keep,
// '' = clear), it is stored AES-256-GCM-encrypted (`apiKeyEnc`, see
// domain/notifications/secrets.ts) and GET /api/settings never returns it,
// only `hasApiKey`.
const CallMeBotSchema = z
  .object({
    enabled: z.boolean().optional(),
    phone: z.string().max(32).optional(),
    apiKey: z.string().max(128).optional(),
    // Max CallMeBot sends per rolling 1-minute window; 0 = no limit.
    // 1000/min cap keeps obviously-bogus values from blowing up the
    // timestamp buffer without rejecting the whole patch.
    maxPerMinute: z.number().int().min(0).max(1000).optional(),
  })
  .strict()
  .optional();

// Discord channel webhook: the URL is a bearer secret for one channel. The
// server POSTs to whatever URL is stored, so restrict it to Discord's own
// webhook endpoints (SSRF guard: no LAN hosts, no arbitrary https targets).
// Write-only like the CallMeBot key: stored encrypted (`webhookUrlEnc`),
// GET returns `hasWebhookUrl` instead of the URL.
const DiscordSchema = z
  .object({
    enabled: z.boolean().optional(),
    webhookUrl: z
      .string()
      .max(512)
      .refine(
        (v) => v === '' || /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+\/?$/.test(v),
        { message: 'Invalid Discord webhook URL' },
      )
      .optional(),
    // Max Discord sends per rolling 1-minute window; 0 = no limit.
    maxPerMinute: z.number().int().min(0).max(1000).optional(),
  })
  .strict()
  .optional();

const NotificationsSchema = z
  .object({
    enabled: z.boolean().optional(),
    channels: z
      .object({
        toast: z.boolean().optional(),
        osNative: z.boolean().optional(),
        webPush: z.boolean().optional(),
        callmebot: CallMeBotSchema,
        discord: DiscordSchema,
      })
      .partial()
      .optional(),
    privacy: z
      .object({
        hideAmount: z.boolean().optional(),
        hideMerchant: z.boolean().optional(),
      })
      .partial()
      .optional(),
    triggers: z
      .object({
        bigTransaction: z
          .object({ enabled: z.boolean().optional(), thresholds: AccountIdKeyed.optional() })
          .optional(),
        accountLow: z
          .object({ enabled: z.boolean().optional(), floors: AccountIdKeyed.optional() })
          .optional(),
        envelopeExceeded: z.object({ enabled: z.boolean().optional() }).optional(),
        bankSyncFailed: z.object({ enabled: z.boolean().optional() }).optional(),
      })
      .partial()
      .optional(),
  })
  .strict();

type NotificationsPatch = z.infer<typeof NotificationsSchema>;

export const SettingsSchema = z
  .object({
    // `'30d'` is a legacy value from when the shortest range was a rolling
    // 30-day window. It is now the previous complete calendar month; the
    // transform normalizes any stored `'30d'` to `'1m'` so a settings GET
    // never returns the removed literal (which would trip the frontend
    // union type).
    dashboardRange: z
      .enum(['1m', '3m', '6m', '12m', 'all', '30d'])
      .transform((v) => (v === '30d' ? ('1m' as const) : v))
      .optional(),
    dashboardChartScope: z
      .union([z.literal('all'), z.literal('available'), z.number().int().positive()])
      .optional(),
    chartGapThresholdDays: z.number().int().min(1).max(60).optional(),
    duplicateSimilarityThreshold: z.number().int().min(0).max(100).optional(),
    showForecast: z.boolean().optional(),
    transactionsDefaultAccount: z
      .union([
        z.literal('all'),
        z.literal('first-checking'),
        z.number().int().positive(),
      ])
      .optional(),
    // Legacy single sync hour (before several hours a day). Still accepted
    // so a stored blob or a cached old client keeps working: it reads as
    // `bankSyncHours: [n]` (see normalizeBankSyncPatch). Never returned.
    bankSyncHour: z.number().int().min(0).max(23).optional(),
    // 1 to 4 local hours a day — PSD2 lets an aggregator read an account
    // without the user present at most 4 times in 24 h. Deduplicated and
    // sorted so the stored list and the UI chips have one canonical order.
    bankSyncHours: z
      .array(z.number().int().min(0).max(23))
      .min(1)
      .max(BANK_SYNC_MAX_HOURS)
      .transform((hs) => [...new Set(hs)].sort((a, b) => a - b))
      .optional(),
    backupHour: z.number().int().min(0).max(23).optional(),
    displayCurrency: z
      .union([z.string().regex(/^[A-Z]{3}$/), z.null()])
      .optional(),
    language: z.union([z.enum(['en', 'fr']), z.null()]).optional(),
    // Dedup via the transform so a stored blob with repeats (never written
    // by the UI, but cheap defense) can't produce an off-by-one checkbox
    // state. Max cap matches the fixed enum length.
    // Unknown ids (a section removed in a later release) are dropped before
    // validation, so one stale id can't fail the parse and reset every
    // setting.
    dashboardHiddenSections: z
      .preprocess(
        (v) =>
          Array.isArray(v)
            ? v.filter((x) => (DASHBOARD_SECTION_IDS as readonly unknown[]).includes(x))
            : v,
        z
          .array(z.enum(DASHBOARD_SECTION_IDS as unknown as [DashboardSectionId, ...DashboardSectionId[]]))
          .max(DASHBOARD_SECTION_IDS.length)
          .transform((v) => Array.from(new Set(v))),
      )
      .optional(),
    notifications: NotificationsSchema.optional(),
  })
  .strict();

export type Settings = z.infer<typeof SettingsSchema>;

// What GET /api/settings returns: the merged settings with the two channel
// secrets removed and replaced by presence flags.
export type PublicSettings = Omit<FullSettings, 'notifications'> & {
  notifications: Omit<FullSettings['notifications'], 'channels'> & {
    channels: Omit<FullSettings['notifications']['channels'], 'callmebot' | 'discord'> & {
      callmebot: { enabled: boolean; phone: string; maxPerMinute: number; hasApiKey: boolean };
      discord: { enabled: boolean; maxPerMinute: number; hasWebhookUrl: boolean };
    };
  };
};

export function toPublicSettings(
  full: FullSettings,
  flags: { hasWebhookUrl: boolean; hasApiKey: boolean },
): PublicSettings {
  const { callmebot, discord, ...otherChannels } = full.notifications.channels;
  return {
    ...full,
    notifications: {
      ...full.notifications,
      channels: {
        ...otherChannels,
        callmebot: {
          enabled: callmebot.enabled,
          phone: callmebot.phone,
          maxPerMinute: callmebot.maxPerMinute,
          hasApiKey: flags.hasApiKey,
        },
        discord: {
          enabled: discord.enabled,
          maxPerMinute: discord.maxPerMinute,
          hasWebhookUrl: flags.hasWebhookUrl,
        },
      },
    },
  };
}

// The stored blob carries `webhookUrlEnc` / `apiKeyEnc`, which the strict
// input schema rejects; drop them before parsing so they can't reset every
// setting. (Their values are read separately by notifications/secrets.ts.)
function withoutEncryptedSecrets(src: Record<string, unknown>): Record<string, unknown> {
  const n = src.notifications as { channels?: Record<string, unknown> } | undefined;
  if (!n || typeof n !== 'object' || !n.channels || typeof n.channels !== 'object') return src;
  const strip = (v: unknown, k: string): unknown => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    const { [k]: _omit, ...rest } = v as Record<string, unknown>;
    void _omit;
    return rest;
  };
  return {
    ...src,
    notifications: {
      ...n,
      channels: {
        ...n.channels,
        discord: strip(n.channels.discord, 'webhookUrlEnc'),
        callmebot: strip(n.channels.callmebot, 'apiKeyEnc'),
      },
    },
  };
}

export type FullSettings = {
  dashboardRange: DashboardRange;
  dashboardChartScope: DashboardChartScope;
  chartGapThresholdDays: number;
  duplicateSimilarityThreshold: number;
  showForecast: boolean;
  transactionsDefaultAccount: TransactionsDefaultAccount;
  bankSyncHours: number[];
  backupHour: number;
  displayCurrency: string | null;
  language: 'en' | 'fr' | null;
  dashboardHiddenSections: DashboardSectionId[];
  notifications: {
    enabled: boolean;
    channels: {
      toast: boolean;
      osNative: boolean;
      webPush: boolean;
      callmebot: { enabled: boolean; phone: string; apiKey: string; maxPerMinute: number };
      discord: { enabled: boolean; webhookUrl: string; maxPerMinute: number };
    };
    privacy: { hideAmount: boolean; hideMerchant: boolean };
    triggers: {
      bigTransaction: { enabled: boolean; thresholds: Record<string, number> };
      accountLow: { enabled: boolean; floors: Record<string, number> };
      envelopeExceeded: { enabled: boolean };
      bankSyncFailed: { enabled: boolean };
    };
  };
};

// Deep-merges a partial `notifications` patch onto a complete base, field by
// field at every level. `Object.assign` can't be used for this key: it would
// replace the whole sub-object with whatever partial shape was stored,
// wiping sibling fields (e.g. storing only `channels.webPush` would erase
// `enabled`, `privacy`, and `triggers`). `thresholds`/`floors` are
// account-id-keyed maps — when present in the patch they are used as-is
// (the base default is always `{}`, so this is still a merge onto it).
// Every container in the returned value is freshly constructed (never
// `base` or one of its nested objects/maps returned by reference) so a
// caller mutating the result can never reach back into `DEFAULTS`.
export function mergeNotifications(
  base: FullSettings['notifications'],
  patch: NotificationsPatch | undefined,
): FullSettings['notifications'] {
  // `channels.callmebot` and `channels.discord` are the only nested objects inside `channels`; the
  // other channels (`toast`, `osNative`, `webPush`) are booleans and merge
  // field-wise via the spread. For callmebot, do a per-field merge so a patch
  // that only toggles `enabled` doesn't wipe `phone`/`apiKey` (and vice versa).
  const basePatchChannels = { ...base.channels, ...patch?.channels };
  const patchedCallmebot = {
    enabled: patch?.channels?.callmebot?.enabled ?? base.channels.callmebot.enabled,
    phone: patch?.channels?.callmebot?.phone ?? base.channels.callmebot.phone,
    apiKey: patch?.channels?.callmebot?.apiKey ?? base.channels.callmebot.apiKey,
    maxPerMinute:
      patch?.channels?.callmebot?.maxPerMinute ?? base.channels.callmebot.maxPerMinute,
  };
  const patchedDiscord = {
    enabled: patch?.channels?.discord?.enabled ?? base.channels.discord.enabled,
    webhookUrl: patch?.channels?.discord?.webhookUrl ?? base.channels.discord.webhookUrl,
    maxPerMinute: patch?.channels?.discord?.maxPerMinute ?? base.channels.discord.maxPerMinute,
  };
  return {
    enabled: patch?.enabled ?? base.enabled,
    channels: { ...basePatchChannels, callmebot: patchedCallmebot, discord: patchedDiscord },
    privacy: { ...base.privacy, ...patch?.privacy },
    triggers: {
      bigTransaction: {
        enabled: patch?.triggers?.bigTransaction?.enabled ?? base.triggers.bigTransaction.enabled,
        thresholds: { ...(patch?.triggers?.bigTransaction?.thresholds ?? base.triggers.bigTransaction.thresholds) },
      },
      accountLow: {
        enabled: patch?.triggers?.accountLow?.enabled ?? base.triggers.accountLow.enabled,
        floors: { ...(patch?.triggers?.accountLow?.floors ?? base.triggers.accountLow.floors) },
      },
      envelopeExceeded: {
        enabled: patch?.triggers?.envelopeExceeded?.enabled ?? base.triggers.envelopeExceeded.enabled,
      },
      bankSyncFailed: {
        enabled: patch?.triggers?.bankSyncFailed?.enabled ?? base.triggers.bankSyncFailed.enabled,
      },
    },
  };
}

// Merges DEFAULTS <- stored (unvalidated JSONB) <- patch. `stored` is
// treated as untrusted input — unknown keys are dropped, invalid values
// fall back to their default. This is the last line of defense: even if
// something outside PATCH wrote garbage into the JSONB, GET returns a
// clean, complete shape.
// A legacy `bankSyncHour: n` (stored blob or old client's patch) becomes
// `bankSyncHours: [n]` unless the same object already carries the list.
// Used on the PATCH path so what lands in the JSONB is the list form.
export function normalizeBankSyncPatch<T extends Partial<Settings>>(
  patch: T,
): Omit<T, 'bankSyncHour'> {
  const { bankSyncHour, ...rest } = patch;
  if (bankSyncHour === undefined || rest.bankSyncHours !== undefined) return rest;
  return { ...rest, bankSyncHours: [bankSyncHour] };
}

export function mergeSettings(stored: unknown, patch: Partial<Settings> = {}): FullSettings {
  const safe: FullSettings = {
    ...DEFAULTS,
    bankSyncHours: [...DEFAULTS.bankSyncHours],
    dashboardHiddenSections: [...DEFAULTS.dashboardHiddenSections],
  };
  const src = withoutEncryptedSecrets(
    (stored && typeof stored === 'object') ? (stored as Record<string, unknown>) : {},
  );
  // Stored blobs are parsed non-strict: a key from a removed setting (e.g.
  // the reverted showUnrealizedGains) is dropped instead of failing the
  // whole parse and resetting every setting. PATCH stays strict.
  const parsed = SettingsSchema.strip().safeParse(src);
  if (parsed.success) {
    const { notifications: storedNotifications, ...rest } = normalizeBankSyncPatch(parsed.data);
    Object.assign(safe, rest);
    safe.notifications = mergeNotifications(safe.notifications, storedNotifications);
  }
  // patch has already been validated by the caller.
  const { notifications: patchNotifications, ...restPatch } = normalizeBankSyncPatch(patch);
  Object.assign(safe, restPatch);
  safe.notifications = mergeNotifications(safe.notifications, patchNotifications);
  return safe;
}

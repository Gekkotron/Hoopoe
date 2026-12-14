// Canonical default values for user_settings. Backend is the source of
// truth for defaults; the frontend duplicates these under
// frontend/src/lib/settings.ts as a paint-safe fallback (see the design
// doc for why cross-side drift is self-healing).

export const DEFAULTS = {
  dashboardRange: '3m',
  dashboardChartScope: 'all',
  chartGapThresholdDays: 6,
  duplicateSimilarityThreshold: 0,
  // Récurrent → Dashboard Trend chart projection overlay. Off by default
  // so existing users see the same chart until they opt in.
  showForecast: false,
  // Transactions page pre-selects this account on load. 'first-checking'
  // means: auto-pick the earliest `type: 'checking'` account. Users can
  // pin a specific id or 'all' via Settings.
  transactionsDefaultAccount: 'first-checking',
  // Local hours (0-23, server clock) of the unattended bank sync, 1 to 4 a
  // day (PSD2 caps unattended account access at 4 per 24 h). 02:00 by
  // default — banks have usually booked the previous day by then.
  bankSyncHours: [2] as readonly number[],
  // Local hour (0-23, server clock) of the unattended remote backup.
  // 03:00 by default — after the 02:00 bank sync so the backup catches it.
  backupHour: 3,
  // Single currency all Dashboard/report totals convert to via the manual
  // fx_rates table. null = per-currency mode (no conversion, current
  // behavior).
  displayCurrency: null,
  // UI language the frontend last ran in ('en' | 'fr'), synced from the
  // language switcher so server-rendered notification text (inbox API,
  // Discord, WhatsApp) matches it. null = never synced → English.
  language: null as 'en' | 'fr' | null,
  // IDs of Dashboard sections the user has hidden from the page. Empty =
  // every section visible (new sections auto-appear on upgrade).
  dashboardHiddenSections: [] as readonly DashboardSectionId[],
  // Notification prefs: enabled by default with privacy-safe display
  // (amount/merchant hidden) and only the in-app toast channel on. OS
  // native and web push are opt-in since they require extra permissions.
  notifications: {
    enabled: true,
    channels: {
      toast: true,
      osNative: false,
      webPush: false,
      callmebot: { enabled: false, phone: '', apiKey: '', maxPerMinute: 0 },
      discord: { enabled: false, webhookUrl: '', maxPerMinute: 0 },
    },
    privacy: { hideAmount: true, hideMerchant: true },
    triggers: {
      bigTransaction: { enabled: true, thresholds: {} as Record<string, number> },
      accountLow: { enabled: true, floors: {} as Record<string, number> },
      envelopeExceeded: { enabled: true },
      bankSyncFailed: { enabled: true },
    },
  },
} as const;

export type DashboardRange = '1m' | '3m' | '6m' | '12m' | 'all';
// 'available' aggregates only accounts whose lock has elapsed (see
// isAccountAvailable on the frontend); the account list is computed client-
// side from Account.lockYears + openingDate, so the backend just stores the
// literal.
export type DashboardChartScope = 'all' | 'available' | number;
export type TransactionsDefaultAccount = 'all' | 'first-checking' | number;
export type DisplayCurrency = string | null;

// Toggleable Dashboard sections. The hero stays always visible on purpose
// (it's the page's identity card). Order below matches the on-page layout
// top-to-bottom — the Settings UI reuses it to list the checkboxes.
export const DASHBOARD_SECTION_IDS = [
  'balance',
  'averages',
  'insights',
  'budget',
  'savings',
  'placements',
  'evolution',
  'categories',
  'sankey',
] as const;
export type DashboardSectionId = (typeof DASHBOARD_SECTION_IDS)[number];

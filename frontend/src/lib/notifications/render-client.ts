// Client-side mirror of backend/src/domain/notifications/render.ts — keep in
// sync by hand when either side changes. Renders in the active UI language
// unless one is passed, so toasts, OS/web-push popups and the inbox follow
// the language switcher. Strings live in code rather than a lazy-loaded
// i18n namespace because channels fire outside React, possibly before any
// screen has loaded the `notifications` bundle.
import type { NotificationPayload } from '../../../../shared/api-contracts.js';
import i18n from '../../i18n';

const DEFAULT_LANG = (): string | undefined => i18n.language;

type Privacy = { hideAmount: boolean; hideMerchant: boolean };

// Notification language. Anything that isn't French renders in English,
// matching the frontend's fallback language.
export type NotificationLang = 'en' | 'fr';

const toLang = (lang: string | null | undefined): NotificationLang =>
  lang?.startsWith('fr') ? 'fr' : 'en';

const amount = (n: number, lang: NotificationLang) =>
  n.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US', { style: 'currency', currency: 'EUR' });

// Explicit +/− so a credit never reads like a spend; U+2212 for the minus.
const signed = (n: number, dir: Direction, lang: NotificationLang) =>
  `${dir === 'credit' ? '+' : '−'}${amount(Math.abs(n), lang)}`;

type Direction = 'debit' | 'credit';
type BigTx = Extract<NotificationPayload, { kind: 'big_transaction' }>;
// `single.amount` is signed; `summary.direction` is absent on legacy rows.
const directionOf = (p: BigTx): Direction | undefined =>
  'single' in p ? (p.single.amount < 0 ? 'debit' : 'credit') : p.summary.direction;

// Every user-facing word lives here, one entry per language, so the two
// languages can't drift in shape. French nouns agree in gender and number
// ("gros débits", "grosses transactions"), hence the per-count helper.
const STRINGS = {
  en: {
    bigTitle: { debit: 'Big debit', credit: 'Big credit', none: 'Big transaction' },
    accountLowTitle: 'Account balance low',
    envelopeTitle: 'Budget exceeded',
    bankSyncTitle: 'Bank sync failed',
    testTitle: 'Test notification',
    account: (id: number) => `account #${id}`,
    category: (id: number) => `category #${id}`,
    bigNoun: (dir: Direction | undefined, count: number) =>
      `big ${dir ?? 'transaction'}${count === 1 ? '' : 's'}`,
    on: 'on',
    at: (merchant: string) => ` at ${merchant}`,
    bigFallback: 'A big transaction was recorded',
    accountLow: (acct: string, balance: string) => `${acct} dipped below its floor${balance}`,
    envelopeMoney: (spent: string, envelope: string) => ` — ${spent} of ${envelope}`,
    envelope: (cat: string, month: string, money: string) => `${cat} over budget for ${month}${money}`,
    bankSync: (acct: string, reason: string) => `Sync failed for ${acct}: ${reason}`,
    testBody: 'This is a test — if you see it, the pipeline works.',
  },
  fr: {
    bigTitle: { debit: 'Gros débit', credit: 'Gros crédit', none: 'Grosse transaction' },
    accountLowTitle: 'Solde du compte bas',
    envelopeTitle: 'Budget dépassé',
    bankSyncTitle: 'Échec de la synchronisation bancaire',
    testTitle: 'Notification de test',
    account: (id: number) => `compte n°${id}`,
    category: (id: number) => `catégorie n°${id}`,
    bigNoun: (dir: Direction | undefined, count: number) => {
      const many = count !== 1;
      if (dir === 'debit') return many ? 'gros débits' : 'gros débit';
      if (dir === 'credit') return many ? 'gros crédits' : 'gros crédit';
      return many ? 'grosses transactions' : 'grosse transaction';
    },
    on: 'sur',
    at: (merchant: string) => ` chez ${merchant}`,
    bigFallback: 'Une grosse transaction a été enregistrée',
    accountLow: (acct: string, balance: string) => `${acct} est passé sous son seuil${balance}`,
    envelopeMoney: (spent: string, envelope: string) => ` — ${spent} sur ${envelope}`,
    envelope: (cat: string, month: string, money: string) => `${cat} : budget dépassé pour ${month}${money}`,
    bankSync: (acct: string, reason: string) => `Échec de la synchronisation pour ${acct} : ${reason}`,
    testBody: 'Ceci est un test — si vous le voyez, la chaîne fonctionne.',
  },
} as const;

export function renderTitle(p: NotificationPayload, _priv: Privacy, lang: string | null | undefined = DEFAULT_LANG()): string {
  const s = STRINGS[toLang(lang)];
  switch (p.kind) {
    case 'big_transaction':      return s.bigTitle[directionOf(p) ?? 'none'];
    case 'account_low':          return s.accountLowTitle;
    case 'envelope_exceeded':    return s.envelopeTitle;
    case 'bank_sync_failed':     return s.bankSyncTitle;
    case 'test':                 return s.testTitle;
  }
}

export function renderBody(p: NotificationPayload, priv: Privacy, lang: string | null | undefined = DEFAULT_LANG()): string {
  const l = toLang(lang);
  const s = STRINGS[l];
  const accountLabel = (id: number, name?: string) => name ?? s.account(id);
  switch (p.kind) {
    case 'big_transaction': {
      if ('summary' in p) {
        const dir   = p.summary.direction;
        const total = priv.hideAmount ? '' : ` (${dir ? signed(p.summary.total, dir, l) : amount(p.summary.total, l)})`;
        const acct  = accountLabel(p.summary.accountId, p.summary.accountName);
        return `${p.summary.count} ${s.bigNoun(dir, p.summary.count)} ${s.on} ${acct}${total}`;
      }
      const merchant = !priv.hideMerchant && p.single.merchant ? s.at(p.single.merchant) : '';
      const money    = priv.hideAmount ? '' : `${signed(p.single.amount, directionOf(p)!, l)} `;
      const acct     = accountLabel(p.single.accountId, p.single.accountName);
      return `${money}${s.on} ${acct}${merchant}`.trim() || s.bigFallback;
    }
    case 'account_low': {
      const balance = priv.hideAmount ? '' : ` (${amount(p.balance, l)})`;
      return s.accountLow(accountLabel(p.accountId, p.accountName), balance);
    }
    case 'envelope_exceeded': {
      const money = priv.hideAmount ? '' : s.envelopeMoney(amount(p.spent, l), amount(p.envelope, l));
      return s.envelope(p.categoryName ?? s.category(p.categoryId), p.month, money);
    }
    case 'bank_sync_failed':
      return s.bankSync(accountLabel(p.accountId, p.accountName), p.reason);
    case 'test':
      return s.testBody;
  }
}

export function renderFullDetail(p: NotificationPayload, lang: string | null | undefined = DEFAULT_LANG()): { title: string; body: string } {
  return {
    title: renderTitle(p, { hideAmount: false, hideMerchant: false }, lang),
    body:  renderBody (p, { hideAmount: false, hideMerchant: false }, lang),
  };
}

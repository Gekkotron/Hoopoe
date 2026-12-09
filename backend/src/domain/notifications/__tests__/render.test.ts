import { describe, it, expect } from 'vitest';
import { renderTitle, renderBody, renderFullDetail } from '../render.js';

const privacyOn  = { hideAmount: true,  hideMerchant: true };
const privacyOff = { hideAmount: false, hideMerchant: false };

describe('render', () => {
  it('big_transaction summary hides amount', () => {
    const p = { kind: 'big_transaction' as const, summary: { accountId: 1, count: 4, total: 1200 } };
    expect(renderBody(p, privacyOn)).not.toMatch(/1[\s,]200|1200/);
    expect(renderBody(p, privacyOff)).toMatch(/1[\s,]200|1200/);
  });

  it('big_transaction single hides merchant', () => {
    const p = { kind: 'big_transaction' as const, single: { txId: 2, accountId: 1, amount: 842.3, merchant: 'Carrefour' } };
    expect(renderBody(p, privacyOn)).not.toContain('Carrefour');
    expect(renderBody(p, privacyOff)).toContain('Carrefour');
  });

  it('inbox rendering always shows full detail', () => {
    const p = { kind: 'big_transaction' as const, single: { txId: 2, accountId: 1, amount: 842.3, merchant: 'Carrefour' } };
    const { body } = renderFullDetail(p);
    expect(body).toContain('Carrefour');
    expect(body).toMatch(/842/);
  });

  it('prefers accountName over the id fallback', () => {
    const single = { kind: 'big_transaction' as const, single: { txId: 2, accountId: 42, accountName: 'Compte Courant', amount: 100, merchant: null } };
    expect(renderBody(single, privacyOff)).toContain('on Compte Courant');
    expect(renderBody(single, privacyOff)).not.toContain('#42');

    const low = { kind: 'account_low' as const, accountId: 7, accountName: 'Épargne', balance: 12, floor: 100 };
    expect(renderBody(low, privacyOff)).toContain('Épargne dipped');
    expect(renderBody(low, privacyOff)).not.toContain('#7');

    const bank = { kind: 'bank_sync_failed' as const, accountId: 9, accountName: 'BoursoBank', reason: 'timeout' };
    expect(renderBody(bank, privacyOff)).toContain('Sync failed for BoursoBank');
    expect(renderBody(bank, privacyOff)).not.toContain('#9');
  });

  it('prefers categoryName over the id fallback', () => {
    const env = {
      kind: 'envelope_exceeded' as const,
      categoryId: 5,
      categoryName: 'Alimentation',
      envelope: 200,
      spent: 250,
      month: '2026-09',
    };
    expect(renderBody(env, privacyOff)).toContain('Alimentation over budget');
    expect(renderBody(env, privacyOff)).not.toContain('#5');
  });

  it('falls back to `#id` on legacy payloads that lack a name', () => {
    // Rows persisted before payload enrichment existed should still render.
    const p = { kind: 'account_low' as const, accountId: 3, balance: 10, floor: 100 };
    expect(renderBody(p, privacyOff)).toContain('account #3 dipped');
  });

  it('big_transaction carries the debit/credit direction', () => {
    const credit = { kind: 'big_transaction' as const, single: { txId: 1, accountId: 1, accountName: 'Compte', amount: 200, merchant: null } };
    const debit  = { kind: 'big_transaction' as const, single: { txId: 2, accountId: 1, accountName: 'Compte', amount: -200, merchant: null } };
    expect(renderTitle(credit, privacyOff)).toBe('Big credit');
    expect(renderTitle(debit, privacyOff)).toBe('Big debit');
    expect(renderBody(credit, privacyOff)).toMatch(/^\+€?200/);
    expect(renderBody(debit, privacyOff)).toMatch(/^−€?200/);

    const sumCredit = { kind: 'big_transaction' as const, summary: { accountId: 1, accountName: 'Compte', count: 1, total: 200, direction: 'credit' as const } };
    const sumDebit  = { kind: 'big_transaction' as const, summary: { accountId: 1, accountName: 'Compte', count: 2, total: 500, direction: 'debit' as const } };
    expect(renderTitle(sumCredit, privacyOff)).toBe('Big credit');
    expect(renderBody(sumCredit, privacyOff)).toMatch(/^1 big credit on Compte \(\+€?200/);
    expect(renderTitle(sumDebit, privacyOff)).toBe('Big debit');
    expect(renderBody(sumDebit, privacyOff)).toMatch(/^2 big debits on Compte \(−€?500/);
    // Privacy hides the amount, not the direction.
    expect(renderBody(sumCredit, privacyOn)).toBe('1 big credit on Compte');
  });

  it('big_transaction summary without a direction (legacy row) keeps the neutral wording', () => {
    const p = { kind: 'big_transaction' as const, summary: { accountId: 1, accountName: 'Compte', count: 3, total: 900 } };
    expect(renderTitle(p, privacyOff)).toBe('Big transaction');
    expect(renderBody(p, privacyOff)).toMatch(/^3 big transactions on Compte/);
  });
});

describe('render — language', () => {
  const single = { kind: 'big_transaction' as const, single: { txId: 1, accountId: 4, accountName: 'Compte', amount: -1234.5, merchant: 'Fnac' } };

  it('defaults to English with en-US amounts', () => {
    expect(renderTitle(single, privacyOff)).toBe('Big debit');
    expect(renderBody(single, privacyOff)).toBe('−€1,234.50 on Compte at Fnac');
  });

  it('renders French titles, bodies and fr-FR amounts', () => {
    expect(renderTitle(single, privacyOff, 'fr')).toBe('Gros débit');
    const body = renderBody(single, privacyOff, 'fr');
    expect(body).toMatch(/^−1\s234,50\s€ sur Compte chez Fnac$/);
  });

  it('pluralises French summaries and keeps privacy', () => {
    const sum = { kind: 'big_transaction' as const, summary: { accountId: 1, accountName: 'Compte', count: 2, total: 500, direction: 'debit' as const } };
    expect(renderBody(sum, privacyOn, 'fr')).toBe('2 gros débits sur Compte');
    const legacy = { kind: 'big_transaction' as const, summary: { accountId: 1, accountName: 'Compte', count: 3, total: 900 } };
    expect(renderTitle(legacy, privacyOff, 'fr')).toBe('Grosse transaction');
    expect(renderBody(legacy, privacyOn, 'fr')).toBe('3 grosses transactions sur Compte');
  });

  it('translates every kind to French', () => {
    expect(renderTitle({ kind: 'account_low', accountId: 7, balance: 5, floor: 100 }, privacyOff, 'fr')).toBe('Solde du compte bas');
    expect(renderBody({ kind: 'account_low', accountId: 7, balance: 5, floor: 100 }, privacyOn, 'fr')).toBe('compte n°7 est passé sous son seuil');
    const env = { kind: 'envelope_exceeded' as const, categoryId: 5, categoryName: 'Courses', envelope: 200, spent: 250, month: '2026-09' };
    expect(renderTitle(env, privacyOff, 'fr')).toBe('Budget dépassé');
    expect(renderBody(env, privacyOn, 'fr')).toBe('Courses : budget dépassé pour 2026-09');
    expect(renderBody(env, privacyOff, 'fr')).toMatch(/250,00\s€ sur 200,00\s€$/);
    const bank = { kind: 'bank_sync_failed' as const, accountId: 9, accountName: 'BoursoBank', reason: 'auth' };
    expect(renderTitle(bank, privacyOff, 'fr')).toBe('Échec de la synchronisation bancaire');
    expect(renderBody(bank, privacyOff, 'fr')).toBe('Échec de la synchronisation pour BoursoBank : auth');
    expect(renderTitle({ kind: 'test' }, privacyOff, 'fr')).toBe('Notification de test');
    expect(renderFullDetail({ kind: 'test' }, 'fr').body).toMatch(/^Ceci est un test/);
  });
});

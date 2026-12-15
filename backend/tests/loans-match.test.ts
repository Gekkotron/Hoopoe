import { describe, it, expect } from 'vitest';
import {
  daysBetween,
  foldLabel,
  matchInstalments,
  rankCandidates,
  type MatchInstalment,
  type MatchTransaction,
} from '../src/domain/loans/engine/match.js';

const inst = (date: string, payment = '1000.00', insurance = '50.00'): MatchInstalment => ({ date, payment, insurance });
const tx = (id: number, date: string, amount: string, label = 'ECHEANCE PRET IMMO', accountId = 1): MatchTransaction => ({
  id, date, amount, label, accountId,
});

describe('foldLabel', () => {
  it('lowercases, strips accents and collapses spaces', () => {
    expect(foldLabel('  Échéance   PRÊT ')).toBe('echeance pret');
  });
});

describe('daysBetween', () => {
  it('counts calendar days across months', () => {
    expect(daysBetween('2026-01-28', '2026-02-03')).toBe(6);
    expect(daysBetween('2026-02-03', '2026-01-28')).toBe(-6);
  });
});

describe('matchInstalments', () => {
  const rule = { accountId: 1, keyword: 'pret immo' };

  it('links one debit per instalment, with insurance included', () => {
    const res = matchInstalments(
      [inst('2026-01-05'), inst('2026-02-05')],
      [tx(1, '2026-01-06', '-1050.00'), tx(2, '2026-02-04', '-1050.00')],
      rule,
    );
    expect(res).toEqual([
      { instalmentDate: '2026-01-05', transactionId: 1 },
      { instalmentDate: '2026-02-05', transactionId: 2 },
    ]);
  });

  it('accepts a debit without the insurance (outside insurer)', () => {
    expect(matchInstalments([inst('2026-01-05')], [tx(1, '2026-01-05', '-1000.00')], rule)).toHaveLength(1);
  });

  it('accepts an amount within 5 % and refuses one beyond', () => {
    expect(matchInstalments([inst('2026-01-05')], [tx(1, '2026-01-05', '-1100.00')], rule)).toHaveLength(1);
    expect(matchInstalments([inst('2026-01-05')], [tx(1, '2026-01-05', '-1110.00')], rule)).toHaveLength(0);
  });

  it('keeps a 1 € floor on the tolerance for tiny instalments', () => {
    expect(matchInstalments([inst('2026-01-05', '10.00', '0')], [tx(1, '2026-01-05', '-10.90')], rule)).toHaveLength(1);
  });

  it('ignores credits, other accounts, other labels and dates beyond ±10 days', () => {
    const res = matchInstalments(
      [inst('2026-01-15')],
      [
        tx(1, '2026-01-15', '1050.00'),
        tx(2, '2026-01-15', '-1050.00', 'ECHEANCE PRET IMMO', 2),
        tx(3, '2026-01-15', '-1050.00', 'LOYER'),
        tx(4, '2026-01-04', '-1050.00'),
        tx(5, '2026-01-26', '-1050.00'),
      ],
      rule,
    );
    expect(res).toEqual([]);
  });

  it('matches the keyword with case and accents ignored', () => {
    const res = matchInstalments([inst('2026-01-05')], [tx(1, '2026-01-05', '-1050.00', 'Prêt Immo n°42')], rule);
    expect(res).toHaveLength(1);
  });

  it('never matches with a blank keyword', () => {
    expect(matchInstalments([inst('2026-01-05')], [tx(1, '2026-01-05', '-1050.00')], { accountId: 1, keyword: '  ' })).toEqual([]);
  });

  it('picks the closest date, then the closest amount, then the lowest id', () => {
    const res = matchInstalments(
      [inst('2026-01-10')],
      [tx(7, '2026-01-14', '-1050.00'), tx(8, '2026-01-12', '-1040.00'), tx(6, '2026-01-08', '-1050.00'), tx(5, '2026-01-08', '-1050.00')],
      rule,
    );
    expect(res).toEqual([{ instalmentDate: '2026-01-10', transactionId: 5 }]);
  });

  it('uses each transaction once', () => {
    const res = matchInstalments([inst('2026-01-05'), inst('2026-01-12')], [tx(1, '2026-01-08', '-1050.00')], rule);
    expect(res).toEqual([{ instalmentDate: '2026-01-05', transactionId: 1 }]);
  });

  it('skips instalments with nothing to pay', () => {
    expect(matchInstalments([inst('2026-01-05', '0.00', '0.00')], [tx(1, '2026-01-05', '-0.50')], rule)).toEqual([]);
  });
});

describe('rankCandidates', () => {
  it('keeps unlinked debits within ±15 days, closest amount first, capped', () => {
    const res = rankCandidates(
      inst('2026-01-15'),
      [
        tx(1, '2026-01-15', '-200.00', 'X', 2),
        tx(2, '2026-01-20', '-1049.00', 'Y', 3),
        tx(3, '2026-01-31', '-1050.00'),
        tx(4, '2026-01-15', '1050.00'),
        tx(5, '2026-01-01', '-1050.00'),
      ],
      2,
    );
    expect(res.map((t) => t.id)).toEqual([5, 2]);
  });
});

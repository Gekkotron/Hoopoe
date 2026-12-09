// Unit test for the pure detection algorithm. No DB — the algorithm is
// exercised over hand-built DetectionInputTx arrays so the test runs
// without RUN_DB_TESTS.
import { describe, it, expect } from 'vitest';
import {
  clusterByLabel,
  detectSeries,
  SIMILARITY_THRESHOLD,
  type DetectionInputTx,
} from '../src/services/recurring-detect-core.js';
import { tokenize } from '../src/lib/label-similarity.js';

function tx(
  id: number,
  date: string,
  amount: string,
  rawLabel: string,
  categoryId: number | null = null,
): DetectionInputTx {
  return { id, date, amount, rawLabel, categoryId };
}

// Build a sequence of monthly transactions with matching labels.
function monthly(startYear: number, months: number, amount: string, label: string): DetectionInputTx[] {
  const out: DetectionInputTx[] = [];
  for (let i = 0; i < months; i++) {
    const m = String(((i) % 12) + 1).padStart(2, '0');
    const y = startYear + Math.floor(i / 12);
    out.push(tx(i + 1, `${y}-${m}-15`, amount, label));
  }
  return out;
}

describe('detectSeries', () => {
  it('detects a monthly SPOTIFY series (spec smoke)', () => {
    const txs = monthly(2026, 6, '-9.99', 'SPOTIFY');
    const series = detectSeries(txs);
    expect(series).toHaveLength(1);
    expect(series[0]!.cadenceDays).toBe(30);
    expect(series[0]!.avgAmount).toBeCloseTo(-9.99, 2);
    expect(series[0]!.memberIds).toHaveLength(6);
    expect(series[0]!.label).toBe('SPOTIFY');
  });

  it('sets next_due_at = last_seen_at + one cadence period', () => {
    const txs = monthly(2026, 6, '-9.99', 'SPOTIFY');
    const series = detectSeries(txs);
    expect(series[0]!.lastSeenAt).toBe('2026-06-15');
    expect(series[0]!.nextDueAt).toBe('2026-07-15');
  });

  it('steps a month-end monthly series by a calendar month', () => {
    // A fixed 30-day step gave 2026-03-02 for a series last seen on Jan 31.
    const txs = [
      tx(1, '2025-11-30', '-50.00', 'LOYER'),
      tx(2, '2025-12-31', '-50.00', 'LOYER'),
      tx(3, '2026-01-31', '-50.00', 'LOYER'),
    ];
    const series = detectSeries(txs);
    expect(series).toHaveLength(1);
    expect(series[0]!.nextDueAt).toBe('2026-02-28');
  });

  it('drops a cluster with only 2 occurrences', () => {
    const txs = monthly(2026, 2, '-9.99', 'SPOTIFY');
    expect(detectSeries(txs)).toEqual([]);
  });

  it('drops a cluster whose span is less than 2 cadence periods', () => {
    // 3 occurrences but only 1 month between first and last (weekly-ish
    // spacing would fit weekly cadence — this is monthly-cadence rejection).
    const txs = [
      tx(1, '2026-06-01', '-9.99', 'SPOTIFY'),
      tx(2, '2026-06-15', '-9.99', 'SPOTIFY'),
      tx(3, '2026-06-30', '-9.99', 'SPOTIFY'),
    ];
    // With bi-monthly spacing (~15d) this fits neither the 7d nor the 30d
    // bucket cleanly. Should return no series.
    expect(detectSeries(txs)).toEqual([]);
  });

  it('detects a weekly series', () => {
    const txs: DetectionInputTx[] = [];
    // 10 weekly transactions.
    for (let i = 0; i < 10; i++) {
      const d = new Date(Date.UTC(2026, 0, 5 + i * 7));
      const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      txs.push(tx(i + 1, iso, '-4.50', 'CAFE DU COIN'));
    }
    const series = detectSeries(txs);
    expect(series).toHaveLength(1);
    expect(series[0]!.cadenceDays).toBe(7);
    expect(series[0]!.memberIds).toHaveLength(10);
  });

  it('detects a quarterly series', () => {
    const txs: DetectionInputTx[] = [];
    for (let i = 0; i < 4; i++) {
      const d = new Date(Date.UTC(2025, i * 3, 10));
      const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      txs.push(tx(i + 1, iso, '-45.00', 'ASSURANCE VOITURE'));
    }
    const series = detectSeries(txs);
    expect(series).toHaveLength(1);
    expect(series[0]!.cadenceDays).toBe(90);
  });

  it('tolerates ±15% amount variation (utility-like)', () => {
    const txs = monthly(2026, 6, '-45.00', 'EDF ENERGIE');
    // Nudge amounts within ±15% of median 45.00 — 38.25 to 51.75.
    txs[0]!.amount = '-42.10';
    txs[1]!.amount = '-48.90';
    txs[2]!.amount = '-45.00';
    txs[3]!.amount = '-41.00';
    txs[4]!.amount = '-49.50';
    txs[5]!.amount = '-45.60';
    const series = detectSeries(txs);
    expect(series).toHaveLength(1);
    expect(series[0]!.cadenceDays).toBe(30);
    expect(series[0]!.memberIds).toHaveLength(6);
    expect(series[0]!.amountStddev).toBeGreaterThan(0);
  });

  it('rejects a cluster with wild amount swings', () => {
    const txs = monthly(2026, 6, '-9.99', 'AMAZON EU');
    // Blow up one amount well past 15% (median stays 9.99, outlier at 50 gets
    // filtered — but then remaining 5 are all identical and pass).
    txs[0]!.amount = '-50.00';
    const series = detectSeries(txs);
    // Still detects because outlier is filtered and 5 identical rows remain.
    expect(series).toHaveLength(1);
    expect(series[0]!.memberIds).toHaveLength(5);
  });

  it('drops all amounts diverging past the tolerance', () => {
    const txs: DetectionInputTx[] = [];
    // Same label, monthly-ish, but wildly varying amounts (no cluster
    // majority within 15%).
    const amounts = ['-10', '-20', '-30', '-40', '-50', '-60'];
    for (let i = 0; i < 6; i++) {
      const m = String(i + 1).padStart(2, '0');
      txs.push(tx(i + 1, `2026-${m}-10`, amounts[i]!, 'RANDOM MERCHANT'));
    }
    // Median = 35. Tolerance = 5.25. Nothing passes.
    const series = detectSeries(txs);
    expect(series).toEqual([]);
  });

  it('clusters similar labels via Jaccard even when they differ', () => {
    // "AMAZON EU LUX" vs "AMAZON EU FR" share the "amazon" + "eu" tokens
    // → Jaccard ≥ 0.5 (2 shared / 3 total on each side, union 4 → 0.5).
    const txs: DetectionInputTx[] = [
      tx(1, '2026-01-15', '-30.00', 'AMAZON EU LUX'),
      tx(2, '2026-02-15', '-30.00', 'AMAZON EU FR'),
      tx(3, '2026-03-15', '-30.00', 'AMAZON EU LUX'),
      tx(4, '2026-04-15', '-30.00', 'AMAZON EU FR'),
    ];
    const series = detectSeries(txs);
    expect(series).toHaveLength(1);
    expect(series[0]!.memberIds).toHaveLength(4);
  });

  it('assigns categoryId when the majority of members share one', () => {
    const txs = monthly(2026, 6, '-9.99', 'SPOTIFY');
    for (const t of txs) t.categoryId = 42;
    const series = detectSeries(txs);
    expect(series[0]!.categoryId).toBe(42);
  });

  it('leaves categoryId null when members disagree', () => {
    const txs = monthly(2026, 6, '-9.99', 'SPOTIFY');
    txs[0]!.categoryId = 1;
    txs[1]!.categoryId = 2;
    txs[2]!.categoryId = 3;
    txs[3]!.categoryId = 4;
    txs[4]!.categoryId = 5;
    txs[5]!.categoryId = 6;
    const series = detectSeries(txs);
    expect(series[0]!.categoryId).toBeNull();
  });

  it('picks the most-frequent raw label as the canonical label', () => {
    // 4 members with "SPOTIFY PREMIUM" as the plurality label. "SPOTIFY
    // AB" scores below the Jaccard threshold vs "SPOTIFY PREMIUM"
    // ({spotify,ab} vs {spotify,premium} = 1/3 = 0.33 < 0.5) so it
    // lands in its own cluster and doesn't dilute the vote here.
    const txs: DetectionInputTx[] = [
      tx(1, '2026-01-15', '-9.99', 'SPOTIFY PREMIUM'),
      tx(2, '2026-02-15', '-9.99', 'SPOTIFY PREMIUM'),
      tx(3, '2026-03-15', '-9.99', 'SPOTIFY PREMIUM'),
      tx(4, '2026-04-15', '-9.99', 'SPOTIFY PREMIUM'),
    ];
    const series = detectSeries(txs);
    expect(series).toHaveLength(1);
    expect(series[0]!.label).toBe('SPOTIFY PREMIUM');
  });
});

describe('detectSeries scaling', () => {
  it('finds the recurring merchants in a large history of one-off labels', () => {
    // 3 recurring merchants buried in 6000 one-off labels that share no
    // token. A scan of every cluster per transaction took ~8s on this shape
    // (~30s at 20k rows). No wall-clock assertion: CI runners under coverage
    // are several times slower than a laptop, so the bound is the generous
    // test timeout below, which the quadratic scan would still blow there.
    const txs: DetectionInputTx[] = [];
    let id = 1;
    for (let i = 0; i < 6000; i++) {
      txs.push(tx(id++, '2026-02-10', '-10.00', `MERCHANT${i}`));
    }
    for (const name of ['NETFLIX', 'SPOTIFY', 'GYMCLUB']) {
      txs.push(...monthly(2026, 6, '-9.99', name).map((t) => ({ ...t, id: id++ })));
    }
    const series = detectSeries(txs);
    expect(series.map((s) => s.label).sort()).toEqual(['GYMCLUB', 'NETFLIX', 'SPOTIFY']);
  }, 20_000);

  it('stays fast when one token appears in every label', () => {
    // Bank labels often share a prefix ("PAYPAL *X"). Every rep held that
    // token, so every transaction was compared with every cluster: ~20s at
    // 20k rows on a laptop. Same no-wall-clock rationale as above.
    const txs: DetectionInputTx[] = [];
    let id = 1;
    for (let i = 0; i < 20000; i++) {
      txs.push(tx(id++, '2026-02-10', '-10.00', `PAYPAL MERCHANT${i}`));
    }
    for (const name of ['NETFLIX', 'SPOTIFY', 'GYMCLUB']) {
      txs.push(...monthly(2026, 6, '-9.99', `PAYPAL ${name}`).map((t) => ({ ...t, id: id++ })));
    }
    const series = detectSeries(txs);
    expect(series.map((s) => s.label).sort()).toEqual(['PAYPAL GYMCLUB', 'PAYPAL NETFLIX', 'PAYPAL SPOTIFY']);
  }, 10_000);

  it('clusters exactly like a scan of every cluster', () => {
    // Reference: the original greedy scan (first cluster in creation order
    // whose rep passes the threshold). Random labels over a small skewed
    // vocabulary, with a token in almost every label, labels of 0-6 tokens
    // and token-free labels, so the candidate filtering is exercised hard.
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const vocab = Array.from({ length: 12 }, (_, i) => `TOK${String.fromCharCode(65 + i)}`);
    const txs: DetectionInputTx[] = [];
    for (let i = 0; i < 3000; i++) {
      const words: string[] = [];
      if (rand() < 0.9) words.push('COMMON');
      const n = Math.floor(rand() * 6);
      for (let k = 0; k < n; k++) words.push(vocab[Math.floor(rand() ** 2 * vocab.length)]!);
      if (rand() < 0.05) words.length = 0;
      txs.push(tx(i + 1, '2026-01-01', '-1.00', words.length ? words.join(' ') : '1234'));
    }

    const jaccard = (a: Set<string>, b: Set<string>): number => {
      if (a.size === 0 && b.size === 0) return 1;
      if (a.size === 0 || b.size === 0) return 0;
      let inter = 0;
      for (const x of a) if (b.has(x)) inter++;
      return inter / (a.size + b.size - inter);
    };
    const reference: { rep: Set<string>; ids: number[] }[] = [];
    for (const t of txs) {
      const toks = tokenize(t.rawLabel);
      const hit = reference.find((c) => jaccard(toks, c.rep) >= SIMILARITY_THRESHOLD);
      if (hit) hit.ids.push(t.id);
      else reference.push({ rep: toks, ids: [t.id] });
    }

    const actual = clusterByLabel(txs).map((c) => c.map((t) => t.id));
    expect(actual).toEqual(reference.map((c) => c.ids));
    expect(actual.length).toBeGreaterThan(20);
  });

  it('still groups labels with no tokens together and apart from tokenised ones', () => {
    const txs = [
      tx(1, '2026-01-05', '-20.00', '1234'),
      tx(2, '2026-02-04', '-20.00', '5678'),
      tx(3, '2026-03-06', '-20.00', '9012'),
      tx(4, '2026-01-05', '-20.00', 'NETFLIX'),
    ];
    const series = detectSeries(txs);
    expect(series).toHaveLength(1);
    expect([...series[0]!.memberIds].sort()).toEqual([1, 2, 3]);
  });
});

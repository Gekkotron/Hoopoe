// A series' identity is (label, cadence), and its label is the most frequent
// raw label among its members. When the bank changes how it spells a merchant,
// that label flips and the detector used to insert a fresh 'detected' row,
// resurfacing a series the user had dismissed. A detected series without an
// exact match now inherits the label of the confirmed / dismissed series of
// the same cadence it shares member transactions with.
// Uses a hand-rolled tx double so it runs without a database.
import { describe, it, expect } from 'vitest';
import { recurringSeries, recurringSeriesTransactions, transactions } from '../src/db/schema.js';
import { runRecurringDetection } from '../src/services/recurring-detect.js';

type Row = Record<string, unknown>;

function fakeTx(txRows: Row[], existingSeries: Row[], members: Row[]) {
  const inserted: Row[][] = [];
  const tx = {
    select: () => ({
      from: (table: unknown) => ({
        where: async () => {
          if (table === transactions) return txRows;
          if (table === recurringSeriesTransactions) return members;
          return existingSeries;
        },
      }),
    }),
    delete: () => ({ where: async () => undefined }),
    insert: (table: unknown) => ({
      values: (v: Row[]) => {
        if (table === recurringSeries) {
          inserted.push(v);
          return {
            onConflictDoUpdate: () => ({
              returning: async () => v.map((r, i) => ({ id: 100 + i, label: r.label, cadenceDays: r.cadenceDays })),
            }),
          };
        }
        return Promise.resolve();
      },
    }),
  };
  return { tx, inserted };
}

function t(id: number, date: string, rawLabel: string): Row {
  return { id, date, amount: '-9.99', rawLabel, categoryId: null, transferGroupId: null };
}

// Three months as "SPOTIFY", then four as "SPOTIFY AB": one cluster whose
// most frequent raw label is now "SPOTIFY AB".
const relabelled = [
  t(1, '2026-01-15', 'SPOTIFY'),
  t(2, '2026-02-15', 'SPOTIFY'),
  t(3, '2026-03-15', 'SPOTIFY'),
  t(4, '2026-04-15', 'SPOTIFY AB'),
  t(5, '2026-05-15', 'SPOTIFY AB'),
  t(6, '2026-06-15', 'SPOTIFY AB'),
  t(7, '2026-07-15', 'SPOTIFY AB'),
];
const now = new Date('2026-07-20T00:00:00Z');
const oldMembers = [1, 2, 3].map((id) => ({ seriesId: 7, transactionId: id }));

describe('runRecurringDetection series identity across a label change', () => {
  it('keeps a dismissed series under its old label instead of inserting a new one', async () => {
    const { tx, inserted } = fakeTx(
      relabelled,
      [{ id: 7, label: 'SPOTIFY', cadenceDays: 30, status: 'dismissed', essentialness: null }],
      oldMembers,
    );
    const res = await runRecurringDetection(tx as never, 1, now);
    expect(inserted[0]).toHaveLength(1);
    expect(inserted[0]![0]).toMatchObject({ label: 'SPOTIFY', cadenceDays: 30 });
    expect(res).toEqual({ detected: 0, refreshed: 1 });
  });

  it('does not adopt a preserved series of another cadence', async () => {
    const { tx, inserted } = fakeTx(
      relabelled,
      [{ id: 7, label: 'SPOTIFY', cadenceDays: 90, status: 'dismissed', essentialness: null }],
      oldMembers.map((m) => ({ ...m })),
    );
    await runRecurringDetection(tx as never, 1, now);
    expect(inserted[0]![0]).toMatchObject({ label: 'SPOTIFY AB', cadenceDays: 30 });
  });

  it('does not adopt a preserved series it shares no transactions with', async () => {
    const { tx, inserted } = fakeTx(
      relabelled,
      [{ id: 7, label: 'SPOTIFY', cadenceDays: 30, status: 'confirmed', essentialness: null }],
      [{ seriesId: 7, transactionId: 999 }],
    );
    await runRecurringDetection(tx as never, 1, now);
    expect(inserted[0]![0]).toMatchObject({ label: 'SPOTIFY AB' });
  });

  it('lets only one detected series take over a given preserved series', async () => {
    // Two unrelated detected series both overlapping series 7: only the one
    // with the larger overlap inherits its label, or the ON CONFLICT upsert
    // would touch the same row twice.
    const other = [
      t(11, '2026-04-10', 'NETFLIX'),
      t(12, '2026-05-10', 'NETFLIX'),
      t(13, '2026-06-10', 'NETFLIX'),
    ];
    const { tx, inserted } = fakeTx(
      [...relabelled, ...other],
      [{ id: 7, label: 'SPOTIFY', cadenceDays: 30, status: 'dismissed', essentialness: null }],
      [...oldMembers, { seriesId: 7, transactionId: 11 }],
    );
    await runRecurringDetection(tx as never, 1, now);
    const labels = inserted[0]!.map((r) => r.label).sort();
    expect(labels).toEqual(['NETFLIX', 'SPOTIFY']);
  });
});

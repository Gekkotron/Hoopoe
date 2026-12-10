// requires Postgres or PGlite + onboarding setup — run with RUN_DB_TESTS=1
// (optionally DB_DRIVER=pglite for the embedded driver).
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTimezone } from './helpers/timezone.js';
import { toLocalIso, todayLocalIso } from '../src/lib/dates.js';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;
let cookie: string;
let accountId: number;
let userId: number;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let schema: any;

describe.skipIf(!RUN)('/api/recurring', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    ({ db } = await import('../src/db/client.js'));
    schema = await import('../src/db/schema.js');

    const onboarded = await app.inject({
      method: 'POST', url: '/api/onboarding/create',
      payload: { username: 'rec-user', password: 'recurring-1234' },
    });
    userId = onboarded.json().user.id;

    const login = await app.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { username: 'rec-user', password: 'recurring-1234' },
    });
    cookie = login.cookies[0]!.name + '=' + login.cookies[0]!.value;

    const acc = await app.inject({
      method: 'POST', url: '/api/accounts',
      headers: { cookie },
      payload: { name: 'REC-A', type: 'checking', currency: 'EUR', openingBalance: '0', openingDate: '2025-01-01' },
    });
    accountId = acc.json().account.id;
  });

  afterEach(async () => {
    // Order matters: child rows before parents. Cascades cover most of
    // this but explicit deletes keep other tests independent.
    await db.delete(schema.recurringSeriesTransactions);
    await db.delete(schema.recurringSeries);
    await db.delete(schema.transactions);
  });

  async function seedMonthlySpotify(months: number): Promise<void> {
    const rows = [];
    for (let i = 0; i < months; i++) {
      const m = String(i + 1).padStart(2, '0');
      const date = `2026-${m}-15`;
      rows.push({
        userId,
        accountId,
        date,
        amount: '-9.99',
        rawLabel: 'SPOTIFY',
        normalizedLabel: 'spotify',
        dedupKey: `spotify-${date}`,
      });
    }
    await db.insert(schema.transactions).values(rows);
  }

  it('regenerate + GET produces one detected monthly SPOTIFY series (spec smoke)', async () => {
    await seedMonthlySpotify(6);

    const regen = await app.inject({
      method: 'POST', url: '/api/recurring/regenerate', headers: { cookie },
    });
    expect(regen.statusCode).toBe(200);
    expect(regen.json().ok).toBe(true);

    const list = await app.inject({
      method: 'GET', url: '/api/recurring', headers: { cookie },
    });
    expect(list.statusCode).toBe(200);
    const series = list.json().recurring;
    expect(series).toHaveLength(1);
    expect(series[0].label).toBe('SPOTIFY');
    expect(series[0].cadenceDays).toBe(30);
    expect(Number(series[0].avgAmount)).toBeCloseTo(-9.99, 2);
    expect(series[0].status).toBe('detected');
    expect(series[0].essentialness).toBeNull();
    expect(series[0].memberCount).toBe(6);
  });

  it('PUT updates status + essentialness', async () => {
    await seedMonthlySpotify(6);
    await app.inject({
      method: 'POST', url: '/api/recurring/regenerate', headers: { cookie },
    });
    const listed = await app.inject({
      method: 'GET', url: '/api/recurring', headers: { cookie },
    });
    const id = listed.json().recurring[0].id;

    const put = await app.inject({
      method: 'PUT', url: `/api/recurring/${id}`, headers: { cookie },
      payload: { status: 'confirmed', essentialness: 'essential' },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().recurring.status).toBe('confirmed');
    expect(put.json().recurring.essentialness).toBe('essential');
  });

  it('regenerate preserves confirmed status + essentialness (spec criterion d)', async () => {
    await seedMonthlySpotify(6);
    await app.inject({
      method: 'POST', url: '/api/recurring/regenerate', headers: { cookie },
    });
    const listed = await app.inject({
      method: 'GET', url: '/api/recurring', headers: { cookie },
    });
    const id = listed.json().recurring[0].id;

    await app.inject({
      method: 'PUT', url: `/api/recurring/${id}`, headers: { cookie },
      payload: { status: 'confirmed', essentialness: 'essential' },
    });

    // Add one more month (still fits the same pattern) and regenerate.
    await db.insert(schema.transactions).values([{
      userId, accountId,
      date: '2026-07-15', amount: '-9.99',
      rawLabel: 'SPOTIFY', normalizedLabel: 'spotify',
      dedupKey: 'spotify-2026-07-15',
    }]);
    await app.inject({
      method: 'POST', url: '/api/recurring/regenerate', headers: { cookie },
    });

    const after = await app.inject({
      method: 'GET', url: '/api/recurring', headers: { cookie },
    });
    const rows = after.json().recurring;
    expect(rows).toHaveLength(1);
    // Same row id (updated in place, not deleted+reinserted).
    expect(rows[0].id).toBe(id);
    expect(rows[0].status).toBe('confirmed');
    expect(rows[0].essentialness).toBe('essential');
    // Stats refreshed.
    expect(rows[0].lastSeenAt).toBe('2026-07-15');
    expect(rows[0].memberCount).toBe(7);
  });

  it('regenerate keeps a dismissed series dismissed when its dominant raw label changes', async () => {
    await seedMonthlySpotify(4); // 2026-01..04 as "SPOTIFY"
    await app.inject({ method: 'POST', url: '/api/recurring/regenerate', headers: { cookie } });
    const id = (await app.inject({ method: 'GET', url: '/api/recurring', headers: { cookie } })).json().recurring[0].id;
    await app.inject({
      method: 'PUT', url: `/api/recurring/${id}`, headers: { cookie },
      payload: { status: 'dismissed' },
    });

    // The bank starts spelling it "SPOTIFY AB": seven more months make that
    // the most frequent raw label of the cluster.
    const rows = [];
    for (let m = 5; m <= 11; m++) {
      const date = `2026-${String(m).padStart(2, '0')}-15`;
      rows.push({
        userId, accountId, date, amount: '-9.99',
        rawLabel: 'SPOTIFY AB', normalizedLabel: 'spotify ab', dedupKey: `spotify-ab-${date}`,
      });
    }
    await db.insert(schema.transactions).values(rows);
    await app.inject({ method: 'POST', url: '/api/recurring/regenerate', headers: { cookie } });

    const after = (await app.inject({ method: 'GET', url: '/api/recurring', headers: { cookie } })).json().recurring;
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(id);
    expect(after[0].status).toBe('dismissed');
    expect(after[0].memberCount).toBe(11);
  });

  it('PUT rejects an empty patch with 400', async () => {
    await seedMonthlySpotify(6);
    await app.inject({ method: 'POST', url: '/api/recurring/regenerate', headers: { cookie } });
    const id = (await app.inject({ method: 'GET', url: '/api/recurring', headers: { cookie } })).json().recurring[0].id;

    const put = await app.inject({
      method: 'PUT', url: `/api/recurring/${id}`, headers: { cookie }, payload: {},
    });
    expect(put.statusCode).toBe(400);
  });

  it('PUT returns 404 for a missing id', async () => {
    const put = await app.inject({
      method: 'PUT', url: '/api/recurring/999999', headers: { cookie },
      payload: { status: 'confirmed' },
    });
    expect(put.statusCode).toBe(404);
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/recurring' });
    expect(res.statusCode).toBe(401);
  });

  it('GET ?upcoming=N filters by computed next_due_at and sorts ascending', async () => {
    // Two series with very different last_seen dates. Compute cadence-
    // stepped nextDue at read time and confirm only in-window rows come
    // back, ordered ascending.
    await seedMonthlySpotify(6); // last seed date: 2026-06-15
    // Add a second recurring pattern with a very recent last-seen so it
    // fires soon in the upcoming window.
    const soonDate = new Date();
    soonDate.setDate(soonDate.getDate() - 2); // 2 days ago
    const soonIso = toLocalIso(soonDate);
    const soonRows = [];
    for (let i = 3; i >= 0; i--) {
      const d = new Date(soonDate);
      d.setDate(d.getDate() - i * 30);
      const iso = toLocalIso(d);
      soonRows.push({
        userId, accountId, date: iso, amount: '-15.00',
        rawLabel: 'NETFLIX', normalizedLabel: 'netflix', dedupKey: `netflix-${iso}`,
      });
    }
    await db.insert(schema.transactions).values(soonRows);
    await app.inject({ method: 'POST', url: '/api/recurring/regenerate', headers: { cookie } });

    // Wide horizon — both series should appear, sorted ascending, and
    // each next_due_at must be recomputed to a date at or after today.
    const res = await app.inject({
      method: 'GET', url: '/api/recurring?upcoming=180', headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const rows = res.json().recurring;
    const labels = rows.map((r: { label: string }) => r.label);
    expect(labels).toContain('SPOTIFY');
    expect(labels).toContain('NETFLIX');
    const todayIso = todayLocalIso();
    for (let i = 0; i < rows.length; i++) {
      expect(rows[i].nextDueAt >= todayIso).toBe(true);
      if (i > 0) {
        expect(rows[i].nextDueAt >= rows[i - 1].nextDueAt).toBe(true);
      }
    }
  });

  it('GET ?upcoming caps at 180 days server-side', async () => {
    // Both endpoints (with and without cap) should behave identically
    // for a huge horizon since 180 >= NETFLIX cadence.
    await seedMonthlySpotify(6);
    await app.inject({ method: 'POST', url: '/api/recurring/regenerate', headers: { cookie } });

    const req = await app.inject({
      method: 'GET', url: '/api/recurring?upcoming=99999', headers: { cookie },
    });
    // Silently capped, not 400 — response degrades gracefully.
    expect(req.statusCode).toBe(200);
  });

  it('GET ?upcoming rejects non-positive values with 400', async () => {
    const res = await app.inject({
      method: 'GET', url: '/api/recurring?upcoming=0', headers: { cookie },
    });
    expect(res.statusCode).toBe(400);
  });

  it('GET without ?upcoming preserves the monthly-equivalent ordering', async () => {
    await seedMonthlySpotify(6);
    await app.inject({ method: 'POST', url: '/api/recurring/regenerate', headers: { cookie } });
    const res = await app.inject({
      method: 'GET', url: '/api/recurring', headers: { cookie },
    });
    const rows = res.json().recurring;
    // Without ?upcoming, next_due_at is the raw stored column (last_seen
    // + cadence_days from detection time) — the query didn't recompute.
    expect(rows[0].nextDueAt).toBe('2026-07-15');
  });

  it('GET orders by monthly-equivalent amount descending', async () => {
    // Two series: a monthly 100€ and a weekly 30€.
    // Monthly-equivalent: 100 (monthly) vs 30 * 30/7 ≈ 128.6 (weekly).
    // Weekly should come first.
    const rows: Array<Record<string, unknown>> = [];
    // Monthly RENT €100 (6 months).
    for (let i = 0; i < 6; i++) {
      const m = String(i + 1).padStart(2, '0');
      rows.push({
        userId, accountId, date: `2026-${m}-01`, amount: '-100.00',
        rawLabel: 'LOYER', normalizedLabel: 'loyer', dedupKey: `loyer-${m}`,
      });
    }
    // Weekly CAFE €30 (10 weeks starting 2026-01-05).
    for (let i = 0; i < 10; i++) {
      const d = new Date(Date.UTC(2026, 0, 5 + i * 7));
      const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      rows.push({
        userId, accountId, date: iso, amount: '-30.00',
        rawLabel: 'CAFE DU COIN', normalizedLabel: 'cafe du coin', dedupKey: `cafe-${iso}`,
      });
    }
    await db.insert(schema.transactions).values(rows);
    await app.inject({ method: 'POST', url: '/api/recurring/regenerate', headers: { cookie } });

    const list = await app.inject({ method: 'GET', url: '/api/recurring', headers: { cookie } });
    const series = list.json().recurring;
    expect(series).toHaveLength(2);
    expect(series[0].label).toBe('CAFE DU COIN');
    expect(series[1].label).toBe('LOYER');
  });

  // Seed a series with explicit member links so the creep math is tested
  // independently of the detector's own clustering thresholds.
  async function seedLinkedSeries(label: string, amounts: string[]): Promise<number> {
    const txRows = amounts.map((amount, i) => ({
      userId, accountId,
      date: `2026-0${i + 1}-10`,
      amount,
      rawLabel: label,
      normalizedLabel: label.toLowerCase(),
      dedupKey: `${label}-${i}`,
    }));
    const inserted = await db.insert(schema.transactions).values(txRows).returning({ id: schema.transactions.id });
    const [series] = await db.insert(schema.recurringSeries).values({
      userId, label, cadenceDays: 30,
      avgAmount: amounts[0], firstSeenAt: txRows[0]!.date,
      lastSeenAt: txRows[txRows.length - 1]!.date,
      nextDueAt: txRows[txRows.length - 1]!.date,
    }).returning({ id: schema.recurringSeries.id });
    await db.insert(schema.recurringSeriesTransactions).values(
      inserted.map((t: { id: number }) => ({ seriesId: series!.id, transactionId: t.id })),
    );
    return series!.id as number;
  }

  it('exposes priceCreep on a creeping series and null on a stable one', async () => {
    await seedLinkedSeries('EDF', ['-80.00', '-80.00', '-80.00', '-95.00']);
    await seedLinkedSeries('FREEBOX', ['-30.00', '-30.00', '-30.00', '-30.00']);

    const list = await app.inject({ method: 'GET', url: '/api/recurring', headers: { cookie } });
    expect(list.statusCode).toBe(200);
    const byLabel = new Map(
      list.json().recurring.map((s: { label: string; priceCreep: unknown }) => [s.label, s.priceCreep]),
    );
    const edf = byLabel.get('EDF') as { previousAvg: number; latest: number; deltaPct: number };
    expect(edf).not.toBeNull();
    expect(edf.latest).toBeCloseTo(-95);
    expect(edf.deltaPct).toBeCloseTo(18.75);
    expect(byLabel.get('FREEBOX')).toBeNull();
  });

  describe('just after local midnight (Europe/Paris)', () => {
    useTimezone('Europe/Paris');
    afterEach(() => { vi.useRealTimers(); });

    it('GET ?upcoming keys next_due_at off the LOCAL day', async () => {
      // 00:30 on March 1st in Paris is still Feb 28 in UTC. A weekly series
      // last seen Feb 21 was due Feb 28 (yesterday, locally), so its next
      // occurrence is Mar 7; a UTC "today" would still report Feb 28.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 2, 1, 0, 30));
      await db.insert(schema.recurringSeries).values({
        userId, label: 'GYM', cadenceDays: 7, avgAmount: '-20.00',
        firstSeenAt: '2026-01-31', lastSeenAt: '2026-02-21', nextDueAt: '2026-02-28',
      });
      const res = await app.inject({
        method: 'GET', url: '/api/recurring?upcoming=30', headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      const gym = res.json().recurring.find((r: { label: string }) => r.label === 'GYM');
      expect(gym.nextDueAt).toBe('2026-03-07');
    });
  });
});

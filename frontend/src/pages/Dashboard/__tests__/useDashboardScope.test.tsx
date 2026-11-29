import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useDashboardScope } from '../useDashboardScope';
import type { Account, BalancePoint } from '../../../api/types';
import type { Settings } from '../../../lib/settings';

const accounts = [{ id: 1, name: 'A', type: 'checking', currency: 'EUR', openingBalance: '0', openingDate: '2020-01-01' }] as Account[];
const pt = (bucket: string, cumulative: string): BalancePoint =>
  ({ account_id: 1, currency: 'EUR', bucket, delta: '0', cumulative }) as BalancePoint;
const points = [pt('2020-01-01', '100'), pt('2020-06-01', '200'), pt('2021-02-01', '300'), pt('2026-01-01', '400')];

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useDashboardScope({
    accounts,
    settings: { dashboardRange: 'all', dashboardChartScope: 'all' } as Settings,
    isReady: true,
    seriesData: { points, consolidated: null },
    perCurrencyCount: 1,
    primaryCurrency: 'EUR',
  }), { wrapper });
}

describe('useDashboardScope period', () => {
  it('"All" keeps the whole history', () => {
    const { result } = setup();
    expect(result.current.chartPoints.map((p) => p.bucket)).toEqual(['2020-01-01', '2020-06-01', '2021-02-01', '2026-01-01']);
  });

  it('a custom range clips both ends and carries the balance into the window', () => {
    const { result } = setup();
    act(() => { result.current.setRange({ from: '2020-03-01', to: '2020-12-31' }); });
    expect(result.current.chartPoints.map((p) => [p.bucket, p.cumulative]).sort()).toEqual([
      ['2020-03-01', '100'],
      ['2020-06-01', '200'],
    ]);
  });
});

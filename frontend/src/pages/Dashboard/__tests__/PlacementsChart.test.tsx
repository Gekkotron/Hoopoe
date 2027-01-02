import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PlacementsChart } from '../placements/PlacementsChart';
import type { WindowPoint } from '../placements/series';
import { pinLocale } from '../../../test/i18n';

pinLocale('dashboard', 'charts');

const p = (date: string, value: number, contributed: number, estimated = false): WindowPoint => ({
  date, value, contributed, deposits: contributed, gain: value - contributed, estimated, unmapped: [],
});
const points = [p('2026-01-01', 1000, 1000), p('2026-02-01', 1100, 1000, true), p('2026-03-01', 1250, 1200), p('2026-04-01', 1300, 1200)];
const plain = (s: string | null) => (s ?? '').replace(/\s/g, ' ');

function renderChart(zoom: { startMs: number; endMs: number } | null = null) {
  render(<PlacementsChart points={points} currency="EUR" granularity="day" period={false} zoom={zoom} setZoom={vi.fn()} />);
  return screen.getByRole('slider', { name: /placements/i });
}

describe('PlacementsChart keyboard cursor', () => {
  it('reads date, value, contributions and gain of each point', async () => {
    const user = userEvent.setup();
    const cursor = renderChart();
    await user.tab();
    expect(cursor).toHaveFocus();
    expect(plain(cursor.getAttribute('aria-valuetext')))
      .toBe('01/04/2026, Valeur 1 300,00 €, Versé 1 200,00 €, Plus-value +100,00 €');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(plain(cursor.getAttribute('aria-valuetext'))).toMatch(/^01\/02\/2026, estimé, Valeur 1 100,00 €/);
    expect(screen.getByText('01/02/2026')).toBeInTheDocument();
  });

  it('stays inside the zoomed window', async () => {
    const user = userEvent.setup();
    const cursor = renderChart({ startMs: Date.parse('2026-01-15'), endMs: Date.parse('2026-03-15') });
    await user.tab();
    expect(cursor.getAttribute('aria-valuetext')).toMatch(/^01\/03\/2026/);
    await user.keyboard('{Home}');
    expect(cursor.getAttribute('aria-valuetext')).toMatch(/^01\/02\/2026/);
    expect(cursor).toHaveAttribute('aria-valuemin', '2');
    expect(cursor).toHaveAttribute('aria-valuemax', '3');
  });
});

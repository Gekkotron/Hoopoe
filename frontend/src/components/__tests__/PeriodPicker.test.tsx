import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PeriodPicker } from '../PeriodPicker';
import type { ChartRange } from '../RangePicker';
import { pinLocale } from '../../test/i18n';

pinLocale('charts');

function setup(value: ChartRange) {
  const onChange = vi.fn();
  render(<PeriodPicker value={value} onChange={onChange} />);
  return onChange;
}

describe('PeriodPicker', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 10, 29)); });
  afterEach(() => { vi.useRealTimers(); });

  it('emits preset keys from the preset chips', () => {
    const onChange = setup('3m');
    fireEvent.click(screen.getByRole('button', { name: 'Tout' }));
    expect(onChange).toHaveBeenCalledWith('all');
    expect(screen.queryByLabelText('Date de début')).toBeNull();
  });

  it('opens Custom seeded from the active preset, through today', () => {
    const onChange = setup('6m');
    fireEvent.click(screen.getByRole('button', { name: 'Perso.' }));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-05-01', to: '2026-11-29' });
  });

  it('opens Custom on the last 12 months when "All" is active', () => {
    const onChange = setup('all');
    fireEvent.click(screen.getByRole('button', { name: 'Perso.' }));
    expect(onChange).toHaveBeenCalledWith({ from: '2025-11-29', to: '2026-11-29' });
  });

  it('shows the dates of a custom range and keeps from <= to', () => {
    const onChange = setup({ from: '2020-01-01', to: '2020-12-31' });
    expect(screen.getByRole('button', { name: 'Perso.' })).toHaveAttribute('aria-pressed', 'true');
    for (const b of ['1 m', '3 m', '6 m', '12 m', 'Tout']) {
      expect(screen.getByRole('button', { name: b })).toHaveAttribute('aria-pressed', 'false');
    }
    fireEvent.change(screen.getByLabelText('Date de début'), { target: { value: '2021-03-01' } });
    expect(onChange).toHaveBeenLastCalledWith({ from: '2021-03-01', to: '2021-03-01' });
    fireEvent.change(screen.getByLabelText('Date de fin'), { target: { value: '2019-06-30' } });
    expect(onChange).toHaveBeenLastCalledWith({ from: '2019-06-30', to: '2019-06-30' });
    fireEvent.change(screen.getByLabelText('Date de fin'), { target: { value: '2020-06-30' } });
    expect(onChange).toHaveBeenLastCalledWith({ from: '2020-01-01', to: '2020-06-30' });
  });
});

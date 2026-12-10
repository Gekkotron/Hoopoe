import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { SEARCH_DEBOUNCE_MS, useTransactionsPageState } from '../useTransactionsPageState';

function setup() {
  return renderHook(() => useTransactionsPageState({ accountId: 1, sourceFileId: undefined }));
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('useTransactionsPageState — search debounce', () => {
  it('echoes the input at once but applies the filter after the pause', () => {
    const { result } = setup();
    act(() => result.current.setOffset(100));

    act(() => result.current.onSearchChange('car'));
    expect(result.current.searchInput).toBe('car');
    expect(result.current.filters.search).toBeUndefined();
    expect(result.current.offset).toBe(100);

    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS); });
    expect(result.current.filters.search).toBe('car');
    expect(result.current.offset).toBe(0);
  });

  it('restarts the wait on each keystroke and applies only the last value', () => {
    const { result } = setup();
    act(() => result.current.onSearchChange('c'));
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1); });
    act(() => result.current.onSearchChange('ca'));
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1); });
    expect(result.current.filters.search).toBeUndefined();

    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.filters.search).toBe('ca');
  });

  it('routes an amount query to the amount filter', () => {
    const { result } = setup();
    act(() => result.current.onSearchChange('42'));
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS); });
    expect(result.current.filters.amount).not.toBeUndefined();
    expect(result.current.filters.search).toBeUndefined();
  });

  it('clears the filter at once when the box is emptied, dropping a pending search', () => {
    const { result } = setup();
    act(() => result.current.onSearchChange('car'));
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS); });
    expect(result.current.filters.search).toBe('car');

    act(() => result.current.onSearchChange('carr'));
    act(() => result.current.onSearchChange(''));
    expect(result.current.filters.search).toBeUndefined();

    // The pending 'carr' timer was cancelled, so it never lands later.
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS); });
    expect(result.current.filters.search).toBeUndefined();
  });

  it('cancels a pending search on unmount', () => {
    const { result, unmount } = setup();
    act(() => result.current.onSearchChange('car'));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

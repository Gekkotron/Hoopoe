import type { JSX, KeyboardEvent } from 'react';

// Keyboard access to a chart's points. A slider laid over the chart: screen
// readers pass it the arrow keys and read `valueText` on each move, while
// sighted keyboard users see the chart's own highlight and tooltip follow.
// It lets the mouse through, so hovering and drag-zooming are unaffected.
export function ChartCursor({ label, valueText, idx, firstIdx, lastIdx, onKeyDown, onFocus, onBlur }: {
  label: string;
  valueText: string;
  idx: number;
  firstIdx: number;
  lastIdx: number;
  onKeyDown: (e: KeyboardEvent) => void;
  onFocus: () => void;
  onBlur: () => void;
}): JSX.Element {
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={firstIdx + 1}
      aria-valuemax={lastIdx + 1}
      aria-valuenow={idx + 1}
      aria-valuetext={valueText}
      className="absolute inset-0 pointer-events-none rounded-lg"
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
    />
  );
}

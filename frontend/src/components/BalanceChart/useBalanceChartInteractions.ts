import { useRef, useState } from 'react';
import { MIN_ZOOM_WIDTH_VB } from './lib';

interface HoverState {
  idx: number;
  // viewBox X of the mouse itself (not the snapped bucket). Used to decide
  // whether the mouse is close enough to a checkpoint to show its drift in
  // the tooltip — under a time-based X, buckets near a checkpoint can still
  // be far in pixels if the surrounding data is sparse.
  mouseViewBoxX: number;
  // Container-relative coordinates of the snapped data point, used to
  // absolutely position the HTML tooltip so it tracks the point even when
  // the SVG is scaled to fit different container widths.
  x: number;
  y: number;
}

// Active brush drag in viewBox coordinates. The rectangle is drawn between
// `startVb` and `endVb`; on release, the range is committed as a zoom
// window (or discarded if too narrow to be intentional).
interface DragState {
  startVb: number;
  endVb: number;
}

export interface ZoomState {
  startMs: number;
  endMs: number;
}

// Points skipped by PageUp / PageDown.
const PAGE_STEP = 10;

interface SeriesPoint {
  date: string;
  value: number;
}

interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function useBalanceChartInteractions(config: {
  data: SeriesPoint[];
  xScaleAt: (i: number) => number;
  yScale: (v: number) => number;
  vbToMs: (vb: number) => number;
  w: number;
  h: number;
  pad: Padding;
  setZoom: (z: ZoomState | null) => void;
}) {
  const { data, xScaleAt, yScale, vbToMs, w, h, pad, setZoom } = config;
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverState, setHover] = useState<HoverState | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  // A refetch can shorten the series while a point is still highlighted.
  const hover = hoverState !== null && hoverState.idx < data.length ? hoverState : null;

  // Under zoom, out-of-window points have X far outside the plot area and are
  // visually clipped: neither the mouse nor the keyboard may land on them.
  const isInWindow = (i: number): boolean => {
    const cx = xScaleAt(i);
    return cx >= pad.left - 1 && cx <= w - pad.right + 1;
  };
  const firstIdx = data.findIndex((_, i) => isInWindow(i));
  let lastIdx = data.length - 1;
  while (lastIdx >= 0 && !isInWindow(lastIdx)) lastIdx--;

  const getViewBoxX = (clientX: number): number => {
    const svg = svgRef.current;
    if (!svg) return 0;
    const rect = svg.getBoundingClientRect();
    return ((clientX - rect.left) / rect.width) * w;
  };

  const inPlotArea = (vbX: number): boolean => vbX >= pad.left && vbX <= w - pad.right;

  // Pointer down starts a brush drag when inside the plot area. Skipped on
  // touch so the OS scroll gesture wins on mobile.
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') return;
    const vbX = getViewBoxX(e.clientX);
    if (!inPlotArea(vbX)) return;
    setDrag({ startVb: vbX, endVb: vbX });
    (e.currentTarget as SVGSVGElement).setPointerCapture?.(e.pointerId);
  };

  // Highlights a data point, its tooltip anchored on it.
  const highlight = (idx: number, mouseViewBoxX: number) => {
    const svg = svgRef.current;
    const container = containerRef.current;
    if (!svg || !container) return;
    const svgRect = svg.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    setHover({
      idx,
      mouseViewBoxX,
      x: svgRect.left - containerRect.left + (xScaleAt(idx) / w) * svgRect.width,
      y: svgRect.top - containerRect.top + (yScale(data[idx]!.value) / h) * svgRect.height,
    });
  };

  // Pointer move handler — updates the drag rect if a brush is active, and
  // always keeps the hover tooltip anchored to the nearest data point.
  const onMove = (e: React.MouseEvent<SVGSVGElement> | React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const svgRect = svg.getBoundingClientRect();
    const xInViewBox = ((e.clientX - svgRect.left) / svgRect.width) * w;

    if (drag !== null) {
      // Clamp the drag endpoint to the plot area so a fling into the
      // padding doesn't produce a useless zoom window.
      const clamped = Math.max(pad.left, Math.min(w - pad.right, xInViewBox));
      setDrag({ startVb: drag.startVb, endVb: clamped });
      return; // suppress hover updates while dragging — tooltip would flicker
    }

    // Snap only to buckets currently in the active window. Seed `closest`
    // with the first of them so a degenerate mouse coord (e.g. NaN from
    // jsdom's zero-size layout in tests) still lands on something visible
    // instead of dropping the tooltip.
    let closest = firstIdx;
    if (closest < 0) {
      setHover(null);
      return;
    }
    let minDist = Math.abs(xScaleAt(closest) - xInViewBox);
    for (let i = closest + 1; i < data.length; i++) {
      if (!isInWindow(i)) continue;
      const dist = Math.abs(xScaleAt(i) - xInViewBox);
      if (dist < minDist) {
        minDist = dist;
        closest = i;
      }
    }

    highlight(closest, xInViewBox);
  };

  // Keyboard twin of the mouse hover: same highlighted point, same tooltip.
  // Falls back to the latest visible point while nothing is highlighted.
  const cursorIdx = hover !== null && isInWindow(hover.idx) ? hover.idx : lastIdx;
  const moveCursor = (i: number) => {
    const idx = Math.max(firstIdx, Math.min(lastIdx, i));
    highlight(idx, xScaleAt(idx));
  };
  const onCursorKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': moveCursor(cursorIdx + 1); break;
      case 'ArrowLeft': case 'ArrowDown': moveCursor(cursorIdx - 1); break;
      case 'PageUp': moveCursor(cursorIdx + PAGE_STEP); break;
      case 'PageDown': moveCursor(cursorIdx - PAGE_STEP); break;
      case 'Home': moveCursor(firstIdx); break;
      case 'End': moveCursor(lastIdx); break;
      case 'Escape':
        if (hover === null) return;
        setHover(null);
        break;
      default: return;
    }
    e.preventDefault();
  };
  // Null when the zoom window holds no point at all.
  const cursor = lastIdx < 0 || firstIdx < 0 ? null : {
    idx: cursorIdx,
    firstIdx,
    lastIdx,
    onKeyDown: onCursorKeyDown,
    onFocus: () => moveCursor(cursorIdx),
    onBlur: () => setHover(null),
  };

  const commitZoomFromDrag = (d: DragState) => {
    const width = Math.abs(d.endVb - d.startVb);
    if (width < MIN_ZOOM_WIDTH_VB) return; // stray click — ignore
    const a = vbToMs(d.startVb);
    const b = vbToMs(d.endVb);
    setZoom({ startMs: Math.min(a, b), endMs: Math.max(a, b) });
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (drag !== null) {
      commitZoomFromDrag(drag);
      setDrag(null);
    }
    (e.currentTarget as SVGSVGElement).releasePointerCapture?.(e.pointerId);
  };

  const onPointerLeave = () => {
    setHover(null);
    // Keep `drag` active if the pointer is captured — the user can drag out
    // and back in. Pointer capture ensures we still receive the eventual
    // pointerup even when the pointer leaves the SVG bounds.
  };

  const dragRect =
    drag !== null && Math.abs(drag.endVb - drag.startVb) >= MIN_ZOOM_WIDTH_VB
      ? { x: Math.min(drag.startVb, drag.endVb), width: Math.abs(drag.endVb - drag.startVb) }
      : null;

  return {
    containerRef,
    svgRef,
    hover,
    drag,
    dragRect,
    onMove,
    onPointerDown,
    onPointerUp,
    onPointerLeave,
    cursor,
  };
}

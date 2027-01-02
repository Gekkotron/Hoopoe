import { useEffect, useRef, useState } from 'react';

export interface PageRect { x: number; y: number; w: number; h: number }

interface Props {
  pngBase64: string;
  widthPt: number;
  heightPt: number;
  // The committed rectangle, owned by the parent. A drag in progress is shown
  // on top of it without touching it until the mouse is released.
  rect: PageRect | null;
  displayMaxWidth?: number;
  // Optional context rectangles drawn as dashed outlines underneath the
  // user's paint rectangle. Used in the column-painting steps to show
  // where the table zone lives, so the user has a target to draw inside.
  referenceRects?: Array<{ rect: PageRect; label?: string; color?: string }>;
  // Color used for the user's painted rectangle. Defaults to sage-300.
  paintColor?: string;
  // Optional caption drawn inside the user's painted rect at top-left, so the
  // user can tell two stacked canvases apart at a glance (e.g. "Débit"/"Crédit").
  paintLabel?: string;
  onChange: (rect: PageRect) => void;
}

export function ZoneCanvas({
  pngBase64, widthPt, heightPt, rect: committedRect, displayMaxWidth = 720,
  referenceRects, paintColor = '#7dd3c0', paintLabel, onChange,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgReady, setImgReady] = useState(false);
  const [draft, setDraft] = useState<PageRect | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number } | null>(null);
  const rect = draft ?? committedRect;
  const dragging = drag !== null;
  const displayScale = Math.min(1, displayMaxWidth / widthPt);
  const displayWidth = widthPt * displayScale;
  const displayHeight = heightPt * displayScale;

  useEffect(() => {
    setImgReady(false);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setImgReady(true);
    };
    img.src = `data:image/png;base64,${pngBase64}`;
  }, [pngBase64]);

  useEffect(() => {
    const cnv = canvasRef.current;
    const img = imgRef.current;
    if (!cnv || !img || !imgReady) return;
    const ctx = cnv.getContext('2d')!;
    ctx.clearRect(0, 0, cnv.width, cnv.height);
    ctx.drawImage(img, 0, 0, cnv.width, cnv.height);

    // Reference rectangles (dashed, behind the user's paint).
    if (referenceRects) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.5;
      ctx.font = '600 11px "Hanken Grotesk Variable", system-ui, sans-serif';
      ctx.textBaseline = 'bottom';
      for (const r of referenceRects) {
        const color = r.color ?? '#5b6478';
        ctx.strokeStyle = color;
        ctx.fillStyle = `${color}1a`; // ~10% alpha
        ctx.fillRect(
          r.rect.x * displayScale,
          r.rect.y * displayScale,
          r.rect.w * displayScale,
          r.rect.h * displayScale,
        );
        ctx.strokeRect(
          r.rect.x * displayScale,
          r.rect.y * displayScale,
          r.rect.w * displayScale,
          r.rect.h * displayScale,
        );
        if (r.label) {
          ctx.fillStyle = color;
          ctx.fillText(
            r.label,
            r.rect.x * displayScale + 4,
            r.rect.y * displayScale - 2,
          );
        }
      }
      ctx.restore();
    }

    // User's painted rectangle (solid stroke + fill).
    if (rect) {
      const rx = rect.x * displayScale;
      const ry = rect.y * displayScale;
      const rw = rect.w * displayScale;
      const rh = rect.h * displayScale;
      ctx.strokeStyle = paintColor;
      ctx.lineWidth = 2;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = `${paintColor}33`; // ~20% alpha
      ctx.fillRect(rx, ry, rw, rh);
      if (paintLabel && rw > 30 && rh > 16) {
        ctx.save();
        ctx.font = '700 12px "Hanken Grotesk Variable", system-ui, sans-serif';
        const padX = 5;
        const padY = 3;
        const metrics = ctx.measureText(paintLabel);
        const tagW = metrics.width + padX * 2;
        const tagH = 18;
        ctx.fillStyle = paintColor;
        ctx.fillRect(rx, ry, Math.min(tagW, rw), tagH);
        ctx.fillStyle = '#0b0d11'; // ink-950 ≈ near-black for legibility on bright sage/clay
        ctx.textBaseline = 'top';
        ctx.fillText(paintLabel, rx + padX, ry + padY);
        ctx.restore();
      }
    }
  }, [imgReady, rect, displayScale, referenceRects, paintColor, paintLabel]);

  // Escape cancels an in-progress drag and leaves the committed rect as-is.
  // Captured first and marked as handled, so the dialog around stays open.
  useEffect(() => {
    if (!dragging) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      setDrag(null);
      setDraft(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dragging]);

  function toPagePt(ev: React.MouseEvent): { x: number; y: number } {
    const cnv = canvasRef.current!;
    const r = cnv.getBoundingClientRect();
    // CSS may shrink the canvas (max-width / max-height fit), so map through
    // its on-screen size rather than the bitmap size. Falls back to the bitmap
    // scale when layout reports no size (jsdom).
    const sx = r.width > 0 ? widthPt / r.width : 1 / displayScale;
    const sy = r.height > 0 ? heightPt / r.height : 1 / displayScale;
    return {
      x: (ev.clientX - r.left) * sx,
      y: (ev.clientY - r.top) * sy,
    };
  }

  function onMouseDown(ev: React.MouseEvent) {
    const p = toPagePt(ev);
    setDrag({ x0: p.x, y0: p.y });
    setDraft(null);
  }
  function onMouseMove(ev: React.MouseEvent) {
    if (!drag) return;
    const p = toPagePt(ev);
    const next: PageRect = {
      x: Math.min(drag.x0, p.x),
      y: Math.min(drag.y0, p.y),
      w: Math.abs(p.x - drag.x0),
      h: Math.abs(p.y - drag.y0),
    };
    setDraft(next);
  }
  function onMouseUp() {
    if (drag && draft && draft.w > 5 && draft.h > 5) onChange(draft);
    setDrag(null);
    setDraft(null);
  }

  return (
    <canvas
      ref={canvasRef}
      width={displayWidth}
      height={displayHeight}
      // --zone-canvas-max-h is set by the wizard to its scroll area's height,
      // so a whole page (and the whole table on it) fits without scrolling.
      style={{
        border: '1px solid #272d3b', borderRadius: 8, cursor: 'crosshair', display: 'block',
        width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: 'var(--zone-canvas-max-h, none)',
      }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
    />
  );
}

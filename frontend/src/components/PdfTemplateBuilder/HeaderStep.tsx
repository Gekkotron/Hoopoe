import { ZoneCanvas, type PageRect } from './ZoneCanvas.js';
import { PAINT_COLOR } from './constants';
import type { JSX } from 'react';

interface Props {
  pngBase64: string;
  widthPt: number;
  heightPt: number;
  headerRect: PageRect;
  onHeaderChange: (r: PageRect) => void;
}

export function HeaderStep({
  pngBase64,
  widthPt,
  heightPt,
  headerRect,
  onHeaderChange,
}: Props): JSX.Element {
  return (
    <ZoneCanvas
      pngBase64={pngBase64}
      widthPt={widthPt}
      heightPt={heightPt}
      rect={headerRect}
      paintColor={PAINT_COLOR.header}
      onChange={onHeaderChange}
    />
  );
}

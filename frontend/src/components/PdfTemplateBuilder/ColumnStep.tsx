import { ZoneCanvas, type PageRect } from './ZoneCanvas.js';
import type { ReferenceRect } from './lib';
import type { JSX } from 'react';

interface Props {
  pngBase64: string;
  widthPt: number;
  heightPt: number;
  rect: PageRect | null;
  referenceRects: ReferenceRect[];
  paintColor: string | undefined;
  paintLabel: string;
  onChange: (r: PageRect) => void;
}

// Shared shell for the two paint-only column steps (date, description) —
// only the paint colour, label and reference-rect list differ. The prompt
// lives in the pinned StepInstructions card.
export function ColumnStep({
  pngBase64,
  widthPt,
  heightPt,
  rect,
  referenceRects,
  paintColor,
  paintLabel,
  onChange,
}: Props): JSX.Element {
  return (
    <ZoneCanvas
      pngBase64={pngBase64}
      widthPt={widthPt}
      heightPt={heightPt}
      rect={rect}
      referenceRects={referenceRects}
      paintColor={paintColor}
      paintLabel={paintLabel}
      onChange={onChange}
    />
  );
}

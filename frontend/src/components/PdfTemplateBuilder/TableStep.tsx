import { useTranslation } from 'react-i18next';
import { ZoneCanvas, type PageRect } from './ZoneCanvas.js';
import { PAINT_COLOR } from './constants';
import type { PdfImportNeedsTemplate } from '../../api/pdf-templates.js';
import type { JSX } from 'react';

interface Props {
  needsTemplate: PdfImportNeedsTemplate;
  page: PdfImportNeedsTemplate['pages'][number];
  tableRect: PageRect | null;
  onTableChange: (r: PageRect) => void;
  tableRepeats: boolean;
  onTableRepeatsChange: (v: boolean) => void;
  nextPagesDifferent: boolean;
  onNextPagesDifferentChange: (v: boolean) => void;
  nextPagesTableRect: PageRect | null;
  onNextPagesTableChange: (r: PageRect) => void;
  nextPagesPageIndex: number | undefined;
}

export function TableStep({
  needsTemplate,
  page,
  tableRect,
  onTableChange,
  tableRepeats,
  onTableRepeatsChange,
  nextPagesDifferent,
  onNextPagesDifferentChange,
  nextPagesTableRect,
  onNextPagesTableChange,
  nextPagesPageIndex,
}: Props): JSX.Element {
  const { t } = useTranslation('pdf-template');
  const nextPage =
    needsTemplate.pages.find((p) => p.pageIndex === nextPagesPageIndex) ?? needsTemplate.pages[1];
  return (
    <>
      <ZoneCanvas
        pngBase64={page.pngBase64}
        widthPt={page.widthPt}
        heightPt={page.heightPt}
        rect={tableRect}
        paintColor={PAINT_COLOR.table}
        onChange={onTableChange}
      />
      <label className="flex items-center gap-2 mt-4 text-sm text-ink-200">
        <input
          type="checkbox"
          checked={tableRepeats}
          onChange={(e) => onTableRepeatsChange(e.target.checked)}
          className="accent-sage-300"
        />
        {t('tableStep.repeatsLabel')}
      </label>

      {needsTemplate.pages.length >= 2 && nextPage && (
        <>
          <label className="flex items-center gap-2 mt-2 text-sm text-ink-200">
            <input
              type="checkbox"
              checked={nextPagesDifferent}
              onChange={(e) => onNextPagesDifferentChange(e.target.checked)}
              className="accent-sage-300"
            />
            {t('tableStep.nextPagesLabel')}
          </label>
          {nextPagesDifferent && (
            <div className="mt-3">
              <h3 className="text-sm font-semibold text-sage-300 mb-1">
                {t('tableStep.nextPagesHeading')}
              </h3>
              <p className="text-xs text-ink-400 mb-2">
                {t('tableStep.nextPagesHint', { number: nextPage.pageIndex + 1 })}
              </p>
              <ZoneCanvas
                pngBase64={nextPage.pngBase64}
                widthPt={nextPage.widthPt}
                heightPt={nextPage.heightPt}
                rect={nextPagesTableRect}
                paintColor={PAINT_COLOR.table}
                paintLabel={t('tableStep.nextPagesCanvasLabel')}
                onChange={onNextPagesTableChange}
              />
            </div>
          )}
        </>
      )}

    </>
  );
}

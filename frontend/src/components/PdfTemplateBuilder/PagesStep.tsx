import { useTranslation } from 'react-i18next';
import { ExtractedTextPanel } from './ExtractedTextPanel';
import { AnchorPickerPanel } from './AnchorPickerPanel';
import type { PdfImportNeedsTemplate } from '../../api/pdf-templates.js';
import type { JSX } from 'react';

interface Props {
  needsTemplate: PdfImportNeedsTemplate;
  selectedPages: number[];
  onSelectedPagesChange: (updater: (prev: number[]) => number[]) => void;
  pageAnchor: string | null;
  otherAnchors: string[];
  onPageAnchorChange: (a: string | null) => void;
  onOtherAnchorsChange: (updater: (prev: string[]) => string[]) => void;
}

export function PagesStep({
  needsTemplate,
  selectedPages,
  onSelectedPagesChange,
  pageAnchor,
  otherAnchors,
  onPageAnchorChange,
  onOtherAnchorsChange,
}: Props): JSX.Element {
  const { t } = useTranslation('pdf-template');
  return (
    <>
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(9rem,11rem))]">
        {needsTemplate.pages.map((p) => {
          const included = selectedPages.includes(p.pageIndex);
          return (
            <button
              key={p.pageIndex}
              type="button"
              aria-pressed={included}
              onClick={() =>
                onSelectedPagesChange((prev) =>
                  included
                    ? prev.filter((i) => i !== p.pageIndex)
                    : Array.from(new Set([...prev, p.pageIndex])).sort((a, b) => a - b),
                )
              }
              className={
                'relative rounded-lg border p-1.5 text-left transition ' +
                (included
                  ? 'border-sage-300 bg-sage-300/10'
                  : 'border-ink-700 opacity-50 hover:opacity-80')
              }
            >
              <img
                src={`data:image/png;base64,${p.pngBase64}`}
                alt={t('tableStep.pageLabel', { number: p.pageIndex + 1 })}
                className="w-full rounded-sm bg-white"
              />
              <span className="flex items-center justify-between mt-1.5 text-xs">
                <span className={included ? 'text-sage-300' : 'text-ink-400'}>
                  {included ? '✓ ' : ''}{t('tableStep.pageLabel', { number: p.pageIndex + 1 })}
                </span>
                {!included && (
                  <span className="px-1.5 py-0.5 rounded-sm bg-ink-800 text-ink-300">
                    {t('pagesStep.ignored')}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {selectedPages.length === 0 && (
        <p className="mt-2 text-xs text-clay-300">{t('tableStep.noPagesSelected')}</p>
      )}

      <AnchorPickerPanel
        needsTemplate={needsTemplate}
        pageAnchor={pageAnchor}
        otherAnchors={otherAnchors}
        onPageAnchorChange={onPageAnchorChange}
        onOtherAnchorsChange={onOtherAnchorsChange}
      />

      <ExtractedTextPanel needsTemplate={needsTemplate} />
    </>
  );
}

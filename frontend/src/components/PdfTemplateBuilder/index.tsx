import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { type PdfImportNeedsTemplate, type PdfImportImported } from '../../api/pdf-templates.js';
import { StepIndicator } from './StepIndicator';
import { StepInstructions } from './StepInstructions';
import { PagesStep } from './PagesStep';
import { TableStep } from './TableStep';
import { AmountStep } from './AmountStep';
import { OcrProgress } from './OcrProgress';
import { PAINT_COLOR } from './constants';
import { HeaderStep } from './HeaderStep';
import { ColumnStep } from './ColumnStep';
import { PreviewSection } from './PreviewSection';
import { StepNavigation } from './StepNavigation';
import { usePdfTemplateBuilder } from './usePdfTemplateBuilder';
import type { JSX } from 'react';
import { Modal, ModalTitle } from '../Modal';

interface Props {
  needsTemplate: PdfImportNeedsTemplate;
  onClose: () => void;
  onImported: (r: PdfImportImported) => void;
  // Edit mode only: called after the template zones were saved.
  onSaved?: () => void;
}

export function PdfTemplateBuilder({ needsTemplate, onClose, onImported, onSaved }: Props): JSX.Element {
  const { t } = useTranslation(['pdf-template', 'imports', 'common']);
  const s = usePdfTemplateBuilder(needsTemplate, onImported, onSaved);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Each step starts at the top of the scrolling region.
  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, [s.step]);

  // Tell every ZoneCanvas how tall the scroll area is, so a page is shown
  // whole instead of overflowing below the pinned navigation bar (a drag
  // can't reach past it, so a tall table couldn't be selected in one go).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const cs = getComputedStyle(el);
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) || 0;
      const avail = Math.max(320, el.clientHeight - padY);
      el.style.setProperty('--zone-canvas-max-h', `${avail}px`);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const wizardVisible = !(s.isOcrSource && !s.ocrReady);
  const refCanvasProps = {
    pngBase64: s.firstPage.pngBase64,
    widthPt: s.firstPage.widthPt,
    heightPt: s.firstPage.heightPt,
  };
  const canClear =
    s.step === 'pages' ? s.selectedPages.length < s.allPageIndices.length :
    s.step === 'header' ? !rectEq(s.headerRect, s.initialHeaderRect) :
    s.step === 'table' ? s.tableRect !== null :
    s.step === 'date' ? s.dateCol !== null :
    s.step === 'description' ? s.descCol !== null :
    s.amountMode === 'signed' ? s.signedCol !== null : s.debitCol !== null || s.creditCol !== null;

  return (
    <Modal
      className="fixed inset-0 bg-ink-950/80 backdrop-blur-xs flex items-center justify-center z-50 p-4"
      onClose={onClose}
      closeOnBackdrop={false}
    >
      <div
        className="bg-ink-900 border border-ink-700 rounded-xl shadow-card max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden text-ink-100"
        style={{ backgroundColor: '#11141a', color: '#e6e8ed' }}
      >
        <div className="shrink-0 px-4 sm:px-6 pt-4 pb-3 border-b border-ink-800/60">
          <div className="flex justify-between items-start mb-2">
            <ModalTitle className="display text-xl text-[#f4f5f8]">
              {s.isEdit ? t('modal.editTitle') : t('modal.title')}
            </ModalTitle>
            <button
              onClick={onClose}
              className="text-ink-300 hover:text-ink-50 transition text-lg leading-none px-2"
              aria-label={t('modal.close')}
            >✕</button>
          </div>
          {wizardVisible && (
            <>
              <StepIndicator
                steps={s.steps}
                currentStep={s.step}
                isDone={s.isStepDone}
                canGoTo={s.canGoTo}
                onSelect={s.goTo}
              />
              <StepInstructions
                step={s.step}
                stepIdx={s.stepIdx}
                totalSteps={s.totalSteps}
                amountMode={s.amountMode}
                done={s.isStepDone(s.step)}
                canClear={canClear}
                onClear={s.clearCurrentStep}
                keptCount={s.selectedPages.length}
              />
            </>
          )}
        </div>

        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4">
        {!wizardVisible ? (
          <>
            <OcrProgress
              draftId={needsTemplate.draftId}
              onReady={s.handleOcrReady}
              onError={s.setOcrError}
            />
            {s.ocrError && (
              <p className="text-center text-xs text-ink-500 -mt-6">
                {t('ocrProgress.retryHint')}
              </p>
            )}
          </>
        ) : (
        <>
        {needsTemplate.reason === 'template_stale' && (
          <div className="bg-clay-900/30 border border-clay-800/60 text-clay-200 p-3 rounded-lg mb-4 text-sm">
            <div className="font-medium mb-1">{t('staleBanner.title')}</div>
            <div className="text-clay-300/90 text-xs leading-relaxed">
              {needsTemplate.staleDiagnostic ?? t('staleBanner.fallbackDiagnostic')}
            </div>
            <div className="text-clay-300/70 text-xs mt-2">
              {t('staleBanner.replaceNote', { importLabel: t('preview.importButton') })}
            </div>
          </div>
        )}

        {s.step === 'pages' && (
          <PagesStep
            needsTemplate={s.effectiveNeedsTemplate}
            selectedPages={s.selectedPages}
            onSelectedPagesChange={s.setSelectedPages}
            pageAnchor={s.pickedAnchor}
            otherAnchors={s.pickedOtherAnchors}
            onPageAnchorChange={s.setPickedAnchor}
            onOtherAnchorsChange={s.setPickedOtherAnchors}
          />
        )}

        {s.step === 'header' && (
          <HeaderStep
            {...refCanvasProps}
            headerRect={s.headerRect}
            onHeaderChange={s.setHeaderRect}
          />
        )}

        {s.step === 'table' && (
          <TableStep
            needsTemplate={s.effectiveNeedsTemplate}
            page={s.firstPage}
            tableRect={s.tableRect}
            onTableChange={s.setTableRect}
            tableRepeats={s.tableRepeats}
            onTableRepeatsChange={s.setTableRepeats}
            nextPagesDifferent={s.nextPagesDifferent}
            onNextPagesDifferentChange={s.setNextPagesDifferent}
            nextPagesTableRect={s.nextPagesTableRect}
            onNextPagesTableChange={s.setNextPagesTableRect}
            nextPagesPageIndex={s.nextPagesPageIndex}
          />
        )}

        {s.step === 'date' && (
          <ColumnStep
            {...refCanvasProps}
            rect={s.dateCol}
            referenceRects={s.refsFor('date')}
            paintColor={PAINT_COLOR.date}
            paintLabel={t('columns.date')}
            onChange={s.onDateChange}
          />
        )}

        {s.step === 'description' && (
          <ColumnStep
            {...refCanvasProps}
            rect={s.descCol}
            referenceRects={s.refsFor('description')}
            paintColor={PAINT_COLOR.description}
            paintLabel={t('columns.description')}
            onChange={s.onDescChange}
          />
        )}

        {s.step === 'amount' && (
          <AmountStep
            page={s.firstPage}
            amountMode={s.amountMode}
            onAmountModeChange={s.setAmountMode}
            signedCol={s.signedCol}
            onSignedChange={s.setSignedCol}
            debitCol={s.debitCol}
            onDebitChange={s.setDebitCol}
            creditCol={s.creditCol}
            onCreditChange={s.setCreditCol}
            refsFor={s.refsFor}
            label={s.label}
            onLabelChange={s.setLabel}
            err={s.err}
          />
        )}

        {s.showsPreview && (
          <PreviewSection
            canSubmit={s.canSubmit}
            previewLoading={s.previewLoading}
            previewError={s.previewError}
            previewRows={s.previewRows}
            previewSkipped={s.previewSkipped}
            isOcrSource={s.isOcrSource && !s.isEdit}
            editableRows={s.editableRows}
            submitting={s.submitting}
            onPreview={s.handlePreview}
            onEditableRowChange={(i, patch) =>
              s.setEditableRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))
            }
            onEditableRowDelete={(i) =>
              s.setEditableRows((rows) => rows.filter((_, idx) => idx !== i))
            }
            onOcrImport={s.handleOcrImport}
          />
        )}
        </>
        )}
        </div>

        {wizardVisible && (
          <div className="shrink-0 px-4 sm:px-6 py-3 border-t border-ink-800/60">
            <StepNavigation
              stepIdx={s.stepIdx}
              isLast={s.isLast}
              showSubmitButton={s.isLast && (!s.isOcrSource || s.isEdit)}
              isEdit={s.isEdit}
              canSubmit={s.canSubmit}
              submitting={s.submitting}
              nextDisabled={s.nextDisabled}
              onCancel={onClose}
              onPrev={s.prev}
              onNext={s.next}
              onSubmit={() => (s.isEdit ? s.handleSave() : s.handleSubmit())}
            />
          </div>
        )}
      </div>
    </Modal>
  );
}

function rectEq(a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

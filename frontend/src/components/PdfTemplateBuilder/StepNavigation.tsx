import { useTranslation } from 'react-i18next';
import type { JSX } from 'react';

interface Props {
  stepIdx: number;
  isLast: boolean;
  showSubmitButton: boolean;
  isEdit: boolean;
  canSubmit: boolean;
  submitting: boolean;
  nextDisabled: boolean;
  onCancel: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSubmit: () => void;
}

export function StepNavigation({
  stepIdx,
  isLast,
  showSubmitButton,
  isEdit,
  canSubmit,
  submitting,
  nextDisabled,
  onCancel,
  onPrev,
  onNext,
  onSubmit,
}: Props): JSX.Element {
  const { t } = useTranslation(['pdf-template', 'common']);
  const submitLabel = isEdit
    ? submitting ? t('preview.saveButtonLoading') : t('preview.saveButton')
    : submitting ? t('preview.importButtonLoading') : t('preview.importButton');
  return (
    <div className="flex justify-between gap-2">
      {stepIdx === 0 ? (
        <button
          className="px-4 py-2 rounded-lg border border-ink-700 text-ink-200 hover:bg-ink-850 transition"
          onClick={onCancel}
        >{t('cancel', { ns: 'common' })}</button>
      ) : (
        <button
          className="px-4 py-2 rounded-lg border border-ink-700 text-ink-200 hover:bg-ink-850 transition"
          onClick={onPrev}
          title={t('navigation.previousHint')}
        >← {t('previous', { ns: 'common' })}</button>
      )}

      {!isLast ? (
        <button
          className="px-4 py-2 rounded-lg bg-sage-300 text-ink-950 font-medium hover:bg-sage-200 transition disabled:opacity-40 disabled:cursor-not-allowed"
          onClick={onNext}
          disabled={nextDisabled}
        >{t('next', { ns: 'common' })} →</button>
      ) : showSubmitButton ? (
        <button
          className="px-4 py-2 rounded-lg bg-sage-300 text-ink-950 font-medium hover:bg-sage-200 transition disabled:opacity-40 disabled:cursor-not-allowed"
          onClick={onSubmit}
          disabled={!canSubmit || submitting}
        >{submitLabel}</button>
      ) : null}
    </div>
  );
}

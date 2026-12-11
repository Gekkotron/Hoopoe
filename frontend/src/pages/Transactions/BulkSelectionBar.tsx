import { useTranslation } from 'react-i18next';
import type { Category } from '../../api/types';
import { CategoryPicker } from '../../components/CategoryPicker';
import type { JSX } from 'react';

interface Props {
  selectedIds: Set<number>;
  onClearSelection: () => void;
  isBulkCategorizePending: boolean;
  onBulkCategorize: (categoryId: number | null) => void;
  sortedCategories: Category[];
  onStartBulkDelete: () => void;
}

export function BulkSelectionBar({
  selectedIds,
  onClearSelection,
  isBulkCategorizePending,
  onBulkCategorize,
  sortedCategories,
  onStartBulkDelete,
}: Props): JSX.Element {
  const { t } = useTranslation(['transactions', 'common']);
  return (
    <div className="rounded-lg border border-sage-800/40 bg-sage-900/15 px-4 py-2 flex items-center justify-between gap-3 text-sm">
      <span className="text-ink-100">
        <span className="font-mono">{selectedIds.size}</span>{' '}
        {t('selection.suffix', { count: selectedIds.size })}
      </span>
      <div className="flex items-center gap-2">
        <button
          className="text-[11px] text-ink-500 hover:text-ink-100 transition"
          onClick={onClearSelection}
        >
          {t('selection.clear')}
        </button>
        {/* Always shows the placeholder: picking applies to the selection at once. */}
        <CategoryPicker
          size="sm"
          className="w-auto"
          categories={sortedCategories}
          value={undefined}
          placeholder={t('selection.categoryPlaceholder')}
          noneLabel={t('selection.categoryNone')}
          disabled={isBulkCategorizePending}
          ariaLabel={t('selection.changeCategoryAriaLabel')}
          onChange={onBulkCategorize}
        />
        <button
          className="btn-secondary !py-1.5 !px-3 text-clay-300 hover:text-clay-200 border-clay-800/60 hover:border-clay-700"
          onClick={onStartBulkDelete}
        >
          {t('delete', { ns: 'common' })}
        </button>
      </div>
    </div>
  );
}

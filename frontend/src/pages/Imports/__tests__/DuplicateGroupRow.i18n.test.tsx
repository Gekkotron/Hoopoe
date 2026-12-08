import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import i18n from '../../../i18n';
import { pinLocale } from '../../../test/i18n';
import { DuplicateGroupRow } from '../DuplicateGroupRow';

pinLocale('imports');

const group = {
  accountId: 1, date: '2026-06-15', amount: '1234.50',
  transactions: [{ id: 5, raw_label: 'A', normalized_label: 'a', source_file_id: null, category_id: null }],
};

function renderRow() {
  return render(
    <table><tbody>
      <DuplicateGroupRow
        group={group} similarity={0.9}
        accounts={[{ id: 1, name: 'Main', type: 'checking', currency: 'EUR', openingBalance: '0.00', openingDate: '2025-01-01' } as never]}
        selectedIds={new Set()} onToggleSelect={vi.fn()}
        confirmDeleteTxId={null} setConfirmDeleteTxId={vi.fn()}
        dupDeleteError={null} setDupDeleteError={vi.fn()}
        deleteTxMut={{ mutate: vi.fn(), isPending: false }}
        markNotDuplicateMut={{ mutate: vi.fn(), isPending: false }}
      />
    </tbody></table>,
  );
}

describe('DuplicateGroupRow amount', () => {
  it('formats in French', () => {
    const { container } = renderRow();
    expect(container.textContent).toMatch(/1\s?234,50\s€/);
  });
  it('formats in English', async () => {
    await i18n.changeLanguage('en');
    const { container } = renderRow();
    expect(container.textContent).toContain('€1,234.50');
    expect(container.textContent).not.toContain('234,50');
  });
});

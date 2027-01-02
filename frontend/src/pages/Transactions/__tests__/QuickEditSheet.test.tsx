import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuickEditSheet } from '../QuickEditSheet';
import type { Account, Category, Transaction } from '../../../api/types';
import { pinLocale } from '../../../test/i18n';

pinLocale('transactions');

const ACCOUNT = { id: 1, name: 'Compte courant', currency: 'EUR' } as Account;

const FOOD = { id: 10, name: 'Alimentation', kind: 'expense', parentId: null } as Category;
const GROCERIES = { id: 11, name: 'Courses', kind: 'expense', parentId: 10 } as Category;
const CATEGORIES = [FOOD, GROCERIES];
const CAT_BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

function mkTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 42, accountId: 1, date: '2026-11-03', amount: '-12.40',
    rawLabel: 'CARREFOUR MARKET', normalizedLabel: 'carrefour market',
    memo: null, notes: 'pain', fitid: null, dedupKey: 'k',
    categoryId: 10, categorySource: 'manual', transferGroupId: null,
    sourceFileId: null, importedAt: '2026-11-03T00:00:00Z', splits: [],
    ...overrides,
  } as Transaction;
}

function renderSheet(tx: Transaction | null = mkTx(), account: Account | undefined = ACCOUNT) {
  const props = {
    onClose: vi.fn(),
    onUpdateNotes: vi.fn(),
    onUpdateCategory: vi.fn(),
    onAdvancedEdit: vi.fn(),
    onDelete: vi.fn(),
  };
  const utils = render(
    <QuickEditSheet
      tx={tx}
      account={account}
      sortedCategories={CATEGORIES}
      catById={CAT_BY_ID}
      {...props}
    />,
  );
  return { ...props, ...utils };
}

const saveButton = () => screen.getByRole('button', { name: 'Enregistrer' });
const notes = () => screen.getByRole('textbox', { name: 'Notes' });

describe('QuickEditSheet', () => {
  it('renders nothing without a transaction', () => {
    const { container } = renderSheet(null);
    expect(container).toBeEmptyDOMElement();
    expect(document.body.style.overflow).toBe('');
  });

  it('shows the transaction summary with the current note and category preselected', () => {
    renderSheet();

    expect(screen.getByRole('dialog', { name: 'CARREFOUR MARKET' })).toBeInTheDocument();
    expect(screen.getByText('CARREFOUR MARKET')).toBeInTheDocument();
    expect(screen.getByText('Compte courant')).toBeInTheDocument();
    expect(screen.getByText(/12,40/)).toBeInTheDocument();
    expect(notes()).toHaveValue('pain');
    expect(screen.getByRole('button', { name: 'Alimentation' })).toHaveAttribute('aria-pressed', 'true');
    // Child categories are labelled with their parent path.
    expect(screen.getByRole('button', { name: 'Courses' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('lists subcategories indented under their parent', () => {
    renderSheet();
    expect(screen.getByRole('button', { name: 'Courses' }).closest('li')).toHaveAttribute('data-depth', '1');
    expect(screen.getByRole('button', { name: 'Alimentation' }).closest('li')).toHaveAttribute('data-depth', '0');
  });

  it('filters the list from the search box, on word starts, showing the parent path', async () => {
    const maison = { id: 20, name: 'Maison', kind: 'expense', parentId: null, emoji: '🏠' } as Category;
    const animaux = { id: 21, name: 'Animaux', kind: 'expense', parentId: null } as Category;
    const cats = [...CATEGORIES, maison, animaux];
    render(
      <QuickEditSheet
        tx={mkTx()} account={ACCOUNT} sortedCategories={cats} catById={new Map(cats.map((c) => [c.id, c]))}
        onClose={vi.fn()} onUpdateNotes={vi.fn()} onUpdateCategory={vi.fn()} onAdvancedEdit={vi.fn()} onDelete={vi.fn()}
      />,
    );
    const search = screen.getByRole('searchbox');
    await userEvent.type(search, 'ma');
    expect(screen.getByRole('button', { name: '🏠 Maison' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Animaux' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Alimentation' })).not.toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, 'cour');
    expect(screen.getByRole('button', { name: 'Alimentation › Courses' })).toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, 'zzz');
    expect(screen.getByText('Aucune catégorie trouvée')).toBeInTheDocument();
  });

  it('keeps save disabled until something changes, and again once reverted', async () => {
    renderSheet();
    const user = userEvent.setup();
    expect(saveButton()).toBeDisabled();

    await user.type(notes(), 's');
    expect(saveButton()).toBeEnabled();

    await user.type(notes(), '{Backspace}');
    expect(saveButton()).toBeDisabled();
  });

  it('commits only the note when only the note changed, then closes', async () => {
    const p = renderSheet();
    const user = userEvent.setup();

    await user.clear(notes());
    await user.type(notes(), 'baguette');
    await user.click(saveButton());

    expect(p.onUpdateNotes).toHaveBeenCalledWith(42, { notes: 'baguette' });
    expect(p.onUpdateCategory).not.toHaveBeenCalled();
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it('sends a null note when the note is cleared', async () => {
    const p = renderSheet();

    await userEvent.clear(notes());
    await userEvent.click(saveButton());

    expect(p.onUpdateNotes).toHaveBeenCalledWith(42, { notes: null });
  });

  it('commits only the category when only the category changed', async () => {
    const p = renderSheet();

    await userEvent.click(screen.getByRole('button', { name: 'Courses' }));
    expect(screen.getByRole('button', { name: 'Courses' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(saveButton());

    expect(p.onUpdateCategory).toHaveBeenCalledWith(42, { categoryId: 11 });
    expect(p.onUpdateNotes).not.toHaveBeenCalled();
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it('can clear the category back to uncategorized', async () => {
    const p = renderSheet();
    const pressed = () =>
      screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true');

    // The first entry of the picker is "no category".
    const pickerButtons = screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'));
    await userEvent.click(pickerButtons[0]!);
    expect(pressed()).toEqual([pickerButtons[0]]);
    await userEvent.click(saveButton());

    expect(p.onUpdateCategory).toHaveBeenCalledWith(42, { categoryId: null });
  });

  it('closes without saving from cancel or the backdrop', async () => {
    const p = renderSheet();

    await userEvent.type(notes(), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await userEvent.click(screen.getByRole('button', { name: 'Fermer' }));

    expect(p.onClose).toHaveBeenCalledTimes(2);
    expect(p.onUpdateNotes).not.toHaveBeenCalled();
  });

  it('hands the transaction to the delete and advanced-edit callbacks', async () => {
    const p = renderSheet();

    await userEvent.click(screen.getByRole('button', { name: 'Supprimer' }));
    await userEvent.click(screen.getByRole('button', { name: 'Édition avancée' }));

    expect(p.onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
    expect(p.onAdvancedEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
  });

  it('locks page scrolling while open and restores it when closed', () => {
    document.body.style.overflow = 'auto';
    const { rerender } = renderSheet();
    expect(document.body.style.overflow).toBe('hidden');

    rerender(
      <QuickEditSheet
        tx={null}
        account={ACCOUNT}
        sortedCategories={CATEGORIES}
        catById={CAT_BY_ID}
        onClose={vi.fn()}
        onUpdateNotes={vi.fn()}
        onUpdateCategory={vi.fn()}
        onAdvancedEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(document.body.style.overflow).toBe('auto');
    document.body.style.overflow = '';
  });

  it('resets its drafts when a different transaction is opened', () => {
    const { rerender } = renderSheet();
    rerender(
      <QuickEditSheet
        tx={mkTx({ id: 43, notes: null, categoryId: null })}
        account={undefined}
        sortedCategories={CATEGORIES}
        catById={CAT_BY_ID}
        onClose={vi.fn()}
        onUpdateNotes={vi.fn()}
        onUpdateCategory={vi.fn()}
        onAdvancedEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(notes()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Alimentation' })).toHaveAttribute('aria-pressed', 'false');
    // Unknown account: falls back to "?" for the name.
    expect(screen.getByText('?')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });
});

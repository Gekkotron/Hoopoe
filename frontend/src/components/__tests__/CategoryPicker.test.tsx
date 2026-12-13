import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '../../i18n';
import { pinLocale } from '../../test/i18n';
import { CategoryPicker } from '../CategoryPicker';
import { filterCategoryTree } from '../../lib/categories';
import type { Category } from '../../api/types';

// The real tree builder, wrapped so a test can count calls to it.
vi.mock('../../lib/categories', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/categories')>();
  return { ...actual, filterCategoryTree: vi.fn(actual.filterCategoryTree) };
});

pinLocale();

function cat(id: number, name: string, parentId: number | null = null, emoji: string | null = null): Category {
  return { id, name, kind: 'expense', color: null, parentId, isDefault: false, isInternalTransfer: false, emoji };
}

const CATS: Category[] = [
  cat(1, 'Maison', null, '🏠'),
  cat(2, 'Électricité', 1, '💡'),
  cat(3, 'Animaux', null, '🐾'),
  cat(4, 'Supermarché'),
  cat(5, 'Loisirs'),
];

function setup(over: Partial<Parameters<typeof CategoryPicker>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <CategoryPicker
      categories={CATS}
      value={null}
      onChange={onChange}
      noneLabel="—"
      ariaLabel="Catégorie"
      {...over}
    />,
  );
  return { onChange, user: userEvent.setup() };
}

const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent?.trim());

describe('CategoryPicker', () => {
  it('shows the selected category with its emoji and parent path', () => {
    setup({ value: 2 });
    expect(screen.getByRole('button', { name: /Catégorie/ })).toHaveTextContent('🏠 Maison › 💡 Électricité');
  });

  it('shows the none label when nothing is selected', () => {
    setup({ value: null });
    expect(screen.getByRole('button', { name: /Catégorie/ })).toHaveTextContent('—');
  });

  it('opens a searchable list with subcategories indented under their parent', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    expect(screen.getByRole('combobox')).toHaveFocus();
    expect(optionNames()).toEqual(['—', '🐾 Animaux', 'Loisirs', '🏠 Maison', '💡 Électricité', 'Supermarché']);
    const child = screen.getByRole('option', { name: '💡 Électricité' });
    expect(child).toHaveAttribute('data-depth', '1');
    expect(screen.getByRole('option', { name: '🏠 Maison' })).toHaveAttribute('data-depth', '0');
  });

  it('typing "ma" leaves only Maison', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    await user.keyboard('ma');
    expect(optionNames()).toEqual(['🏠 Maison']);
  });

  it('a matching subcategory shows its parent path', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    await user.keyboard('elec');
    expect(optionNames()).toEqual(['🏠 Maison › 💡 Électricité']);
  });

  it('says so when nothing matches', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    await user.keyboard('zzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('Aucune catégorie trouvée')).toBeInTheDocument();
  });

  it('Enter picks the first match and closes', async () => {
    const { user, onChange } = setup();
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    await user.keyboard('ma{Enter}');
    expect(onChange).toHaveBeenCalledWith(1);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('arrow keys move through the options', async () => {
    const { user, onChange } = setup();
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    // Opens on the current value (none), then two steps down: Animaux, Loisirs.
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith(5);
  });

  it('clicking an option picks it; the none option picks null', async () => {
    const { user, onChange } = setup({ value: 1 });
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    await user.click(screen.getByRole('option', { name: 'Loisirs' }));
    expect(onChange).toHaveBeenLastCalledWith(5);
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    await user.click(screen.getByRole('option', { name: '—' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('marks the current value as selected', async () => {
    const { user } = setup({ value: 3 });
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    const listbox = screen.getByRole('listbox');
    expect(within(listbox).getByRole('option', { name: '🐾 Animaux' })).toHaveAttribute('aria-selected', 'true');
  });

  it('Escape closes without picking and gives focus back to the button', async () => {
    const { user, onChange } = setup();
    const button = screen.getByRole('button', { name: /Catégorie/ });
    await user.click(button);
    await user.keyboard('ma{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
  });

  it('shows a placeholder when value is undefined and hides the none option when allowNone is false', async () => {
    const { user } = setup({ value: undefined, placeholder: 'Changer la catégorie', allowNone: false });
    const button = screen.getByRole('button', { name: /Catégorie/ });
    expect(button).toHaveTextContent('Changer la catégorie');
    await user.click(button);
    expect(optionNames()[0]).toBe('🐾 Animaux');
  });

  it('does not open when disabled', async () => {
    const { user } = setup({ disabled: true });
    await user.click(screen.getByRole('button', { name: /Catégorie/ }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  // The list lives in a portal at the end of <body>. Tab must give focus back
  // to the button without cancelling the key, so the browser's own Tab then
  // moves on from the button to the next (or previous) field.
  it.each([false, true])('Tab (shift: %s) closes and gives focus back to the button without cancelling the key', async (shiftKey) => {
    const { user, onChange } = setup();
    const button = screen.getByRole('button', { name: /Catégorie/ });
    await user.click(button);
    const notCancelled = fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Tab', shiftKey });
    expect(notCancelled).toBe(true);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('builds the category tree only while the list is open', async () => {
    vi.mocked(filterCategoryTree).mockClear();
    const { user } = setup({ value: 2 });
    const button = screen.getByRole('button', { name: /Catégorie/ });
    expect(button).toHaveTextContent('🏠 Maison › 💡 Électricité');
    expect(filterCategoryTree).not.toHaveBeenCalled();
    await user.click(button);
    expect(filterCategoryTree).toHaveBeenCalled();
    expect(optionNames()).toContain('💡 Électricité');
  });
});

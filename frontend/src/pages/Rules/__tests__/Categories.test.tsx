import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Categories } from '../Categories';
import { withTips } from '../../../test/renderWithProviders';
import { pinLocale } from '../../../test/i18n';

// Categories renders French strings by default (the app's current UI
// language). Preload 'rules' and 'common' (CategoryColorPicker reuses
// common:close) for both locales so `useTranslation` never suspends
// mid-render, then pin the active language to French so the existing
// French-literal assertions below keep matching real rendered text.
pinLocale('rules', 'charts', 'tips');

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../../api/client';
import { jsonBody, type ApiInit } from '../../../test/apiInit';
import type { DndContextProps } from '@dnd-kit/core';
const apiMock = vi.mocked(api);

// jsdom can't drive real pointer drags, so we mock DndContext to capture its
// onDragEnd prop and invoke it directly to simulate a drag.
let capturedOnDragEnd: ((e: unknown) => void) | null = null;
vi.mock('@dnd-kit/core', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    DndContext: (props: DndContextProps) => {
      capturedOnDragEnd = props.onDragEnd as unknown as (e: unknown) => void;
      return <actual.DndContext {...props} />;
    },
  };
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{withTips(<Categories />)}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function withProviders({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{withTips(<>{children}</>)}</MemoryRouter>
    </QueryClientProvider>
  );
}

const cat = (id: number, name: string, kind: 'expense' | 'income' | 'neutral' = 'expense', overrides: Record<string, unknown> = {}) =>
  ({ id, name, kind, color: null, parentId: null, isDefault: false, ...overrides });

// Nested pair used by the grouped-rows tests: Courses (root) + Alimentation (child).
const nestedCats = () => [
  cat(20, 'Courses', 'expense'),
  cat(21, 'Alimentation', 'expense', { parentId: 20 }),
];

function mockNestedCategories() {
  apiMock.mockImplementation(async (path: string) => {
    if (path === '/api/categories') return { categories: nestedCats() };
    if (path === '/api/reports/categories') return { rows: [] };
    throw new Error(`unexpected: ${path}`);
  });
}

// A root category's name can also show up as the *selected* option inside a
// child row's Parent <select> (e.g. Alimentation's Parent select shows
// "Courses" as selected) — findByDisplayValue alone would then be ambiguous.
// Scope to the actual name <input> to get the row unambiguously.
async function findCategoryNameInput(name: string): Promise<HTMLElement> {
  const matches = await screen.findAllByDisplayValue(name);
  const input = matches.find((el) => el.tagName === 'INPUT');
  if (!input) throw new Error(`no name input found for "${name}"`);
  return input;
}

beforeEach(() => {
  apiMock.mockReset();
  capturedOnDragEnd = null;
});

describe('Categories page', () => {
  it('renders the category list with kind badges', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/categories') {
        return {
          categories: [
            cat(1, 'Courses', 'expense'),
            cat(2, 'Salaire', 'income'),
            cat(3, 'Divers', 'neutral', { isDefault: true }),
          ],
        };
      }
      if (path === '/api/reports/categories') return { rows: [] };
      throw new Error(`unexpected: ${path}`);
    });
    renderPage();
    // Names are rendered inside <input defaultValue>, not text nodes.
    expect(await screen.findByDisplayValue('Courses')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Salaire')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Divers')).toBeInTheDocument();
    // Kind badges next to each row's kind select. The badge span is
    // rendered alongside every row's kind, so the count includes both the
    // badge + the select's active <option> text.
    expect(screen.getAllByText(/dépense/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/revenu/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/neutre/i).length).toBeGreaterThan(0);
  });

  it('POSTs a new category when the create form is submitted', async () => {
    const posted: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) return { categories: [] };
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories' && init?.method === 'POST') {
        posted.push(jsonBody(init));
        return { category: { ...jsonBody(init), id: 99 } };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: /ajouter/i });

    // Labels aren't associated to inputs via htmlFor, so pick the sole
    // required text input (the create form's "Nom" field).
    const nameInputs = screen.getAllByRole('textbox');
    await user.type(nameInputs[0]!, 'Nouvelle');
    await user.click(screen.getByRole('button', { name: /ajouter/i }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ name: 'Nouvelle', kind: 'expense' });
  });

  it('POSTs the emoji chosen in the create form, then resets it', async () => {
    const posted: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) return { categories: [] };
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories' && init?.method === 'POST') {
        posted.push(jsonBody(init));
        return { category: { ...jsonBody(init), id: 99 } };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: /ajouter/i });

    await user.type(screen.getAllByRole('textbox')[0]!, 'Maison');
    await user.click(screen.getByRole('button', { name: 'Emoji de la nouvelle catégorie' }));
    await user.click(screen.getByRole('button', { name: '🏠' }));
    expect(screen.getByRole('button', { name: 'Emoji de la nouvelle catégorie' })).toHaveTextContent('🏠');
    await user.click(screen.getByRole('button', { name: /ajouter/i }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ name: 'Maison', emoji: '🏠' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Emoji de la nouvelle catégorie' })).not.toHaveTextContent('🏠'),
    );
  });

  // The picker's custom-emoji <form> is portalled, but React synthetic events
  // bubble through the React tree: submitting it must not submit the
  // surrounding create form too.
  it('applies a custom emoji typed in the create form without submitting the form', async () => {
    const posted: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) return { categories: [] };
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories' && init?.method === 'POST') {
        posted.push(jsonBody(init));
        return { category: { ...jsonBody(init), id: 99 } };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: /ajouter/i });
    const pickerButton = () => screen.getByRole('button', { name: 'Emoji de la nouvelle catégorie' });

    // Empty name: Enter in the custom field applies the emoji, no POST.
    // fireEvent.change: user-event types an emoji as two broken surrogates.
    await user.click(pickerButton());
    const field = screen.getByRole('textbox', { name: 'Autre emoji' });
    fireEvent.change(field, { target: { value: '🚀' } });
    await user.type(field, '{Enter}');
    expect(pickerButton()).toHaveTextContent('🚀');
    expect(screen.queryByRole('textbox', { name: 'Autre emoji' })).not.toBeInTheDocument();

    // Name typed: the "Valider" button applies the emoji, still no POST.
    await user.type(screen.getAllByRole('textbox')[0]!, 'Voyage');
    await user.click(pickerButton());
    fireEvent.change(screen.getByRole('textbox', { name: 'Autre emoji' }), { target: { value: '🧳' } });
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect(pickerButton()).toHaveTextContent('🧳');
    await new Promise((r) => setTimeout(r, 20));
    expect(posted).toHaveLength(0);

    // The create form's own submit carries the custom emoji.
    await user.click(screen.getByRole('button', { name: /ajouter/i }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ name: 'Voyage', emoji: '🧳' });
  });

  it('PUTs the emoji picked on a category row, and null when removed', async () => {
    const puts: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) return { categories: [cat(1, 'Maison', 'expense', { emoji: '🏠' })] };
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/1' && init?.method === 'PUT') {
        puts.push(jsonBody(init));
        return { category: { ...cat(1, 'Maison'), ...jsonBody(init) } };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    const user = userEvent.setup();
    renderPage();
    const rowButton = await screen.findByRole('button', { name: 'Emoji de Maison' });
    expect(rowButton).toHaveTextContent('🏠');

    await user.click(rowButton);
    await user.click(screen.getByRole('button', { name: '🔧' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ emoji: '🔧' });

    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    await user.click(screen.getByRole('button', { name: "Retirer l'emoji" }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]).toEqual({ emoji: null });
  });

  it('PUTs a rename when a category name is edited and blurred', async () => {
    const puts: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) {
        return { categories: [cat(1, 'Old')] };
      }
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/1' && init?.method === 'PUT') {
        puts.push(jsonBody(init));
        return { category: { ...cat(1, 'Old'), ...jsonBody(init) } };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    const user = userEvent.setup();
    renderPage();
    const oldInput = await screen.findByDisplayValue('Old');
    await user.clear(oldInput);
    await user.type(oldInput, 'New');
    oldInput.blur();

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ name: 'New' });
  });

  it('opens the confirm dialog on delete and DELETEs on confirm', async () => {
    let deleted = false;
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) {
        return { categories: deleted ? [] : [cat(7, 'Deletable')] };
      }
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/7' && init?.method === 'DELETE') {
        deleted = true;
        return { ok: true };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByDisplayValue('Deletable');

    await user.click(screen.getByRole('button', { name: /^supprimer$/i }));
    await user.click(await screen.findByRole('button', { name: /supprimer la catégorie/i }));

    await waitFor(() =>
      expect(screen.queryByDisplayValue('Deletable')).not.toBeInTheDocument(),
    );
  });

  it('hides the delete button for the default category', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/categories') {
        return { categories: [cat(1, 'Divers', 'neutral', { isDefault: true }), cat(2, 'Loisirs')] };
      }
      if (path === '/api/reports/categories') return { rows: [] };
      throw new Error(`unexpected: ${path}`);
    });
    renderPage();
    await screen.findByDisplayValue('Divers');
    // Only one "supprimer" button visible — the one for Loisirs.
    const dels = screen.getAllByRole('button', { name: /^supprimer$/i });
    expect(dels).toHaveLength(1);
  });

  it('renders a child row indented beneath its parent', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    const parent = await findCategoryNameInput('Courses');
    const child = await findCategoryNameInput('Alimentation');
    const parentRow = parent.closest('tr')!;
    const childRow = child.closest('tr')!;
    // Child row appears immediately after its parent row.
    expect(parentRow.nextElementSibling).toBe(childRow);
    // Child row has a data-depth attribute we set for indentation styling.
    expect(childRow.getAttribute('data-depth')).toBe('1');
  });

  it('disables the kind picker on a child row', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    const child = await findCategoryNameInput('Alimentation');
    const childRow = child.closest('tr')!;
    const kindSelect = within(childRow).getByRole('combobox', { name: /type/i });
    expect(kindSelect).toBeDisabled();
    expect(kindSelect).toHaveAttribute('title', expect.stringContaining('hérité'));
  });

  it('does not render a Parent column in the table header', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Courses');
    // The "Parent" <th> was the only cell with the exact text "Parent"; other
    // occurrences ("Parent (optionnel)") were in the create form label, which
    // Task 1 deleted.
    expect(screen.queryByRole('columnheader', { name: /^parent$/i })).not.toBeInTheDocument();
  });

  it('does not render a Parent field in the create form', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Courses');
    expect(
      screen.queryByRole('combobox', { name: /parent \(optionnel\)/i }),
    ).not.toBeInTheDocument();
  });

  it('appends the "sous-catégories deviendront racines" line to the delete confirm for a parent', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    const parent = await findCategoryNameInput('Courses');
    const parentRow = parent.closest('tr')!;
    fireEvent.click(within(parentRow).getByText('supprimer'));
    expect(
      await screen.findByText(/sous-catégories deviendront des catégories racine/i),
    ).toBeInTheDocument();
  });

  it('renders a drag handle button on every row', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Courses');
    // One handle per row (2 rows in the nested fixture).
    const handles = screen.getAllByRole('button', { name: /déplacer la catégorie/i });
    expect(handles).toHaveLength(2);
  });

  it('disables the drag handle on a root that already has children', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    const parent = await findCategoryNameInput('Courses');
    const parentRow = parent.closest('tr')!;
    const handle = within(parentRow).getByRole('button', { name: /déplacer la catégorie/i });
    expect(handle).toBeDisabled();
    expect(handle).toHaveAttribute(
      'title',
      expect.stringContaining('sous-catégories'),
    );
  });

  it('leaves the drag handle enabled on a child row', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    const child = await findCategoryNameInput('Alimentation');
    const childRow = child.closest('tr')!;
    const handle = within(childRow).getByRole('button', { name: /déplacer la catégorie/i });
    expect(handle).not.toBeDisabled();
  });

  it('inserts a spacer row after each root+children group', async () => {
    mockNestedCategories();
    render(<Categories />, { wrapper: withProviders });
    const childInput = await findCategoryNameInput('Alimentation');
    const childRow = childInput.closest('tr')!;
    // parent → child → spacer (data-spacer="true", aria-hidden)
    const spacer = childRow.nextElementSibling as HTMLElement | null;
    expect(spacer).not.toBeNull();
    expect(spacer!.tagName).toBe('TR');
    expect(spacer!.getAttribute('data-spacer')).toBe('true');
    expect(spacer!.getAttribute('aria-hidden')).toBe('true');
  });

  it('drop of a childless root onto another root fires PUT with the new parentId', async () => {
    const puts: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) {
        return {
          categories: [
            cat(1, 'A', 'expense'),
            cat(2, 'B', 'expense'),
          ],
        };
      }
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/1' && init?.method === 'PUT') {
        puts.push(jsonBody(init));
        return { category: {} };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('A');
    // Simulate dropping A onto B via the captured onDragEnd.
    expect(capturedOnDragEnd).not.toBeNull();
    capturedOnDragEnd!({ active: { id: 1 }, over: { id: 2 }, delta: { x: 0, y: 0 } });
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ parentId: 2 });
  });

  // jsdom returns { left: 0, top: 0, ... } from getBoundingClientRect, so the
  // table's left edge is treated as x=0. A pointer whose final clientX (start
  // + delta.x) is < 0 counts as "outside the table" for the promote check.

  it('promotes a child back to root when the pointer ends up LEFT of the table', async () => {
    const puts: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) return { categories: nestedCats() };
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/21' && init?.method === 'PUT') {
        puts.push(jsonBody(init));
        return { category: {} };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Alimentation');
    expect(capturedOnDragEnd).not.toBeNull();
    // Started at clientX 100, dragged left by 200 → end pointer at -100.
    // Table left = 0 in jsdom → -100 < 0 → promote.
    // `over` is intentionally non-null (id 20) — with closestCenter, some
    // root is almost always the closest droppable, so the promote branch
    // must beat the drop-target branch when the pointer left the table.
    capturedOnDragEnd!({
      active: { id: 21 },
      over: { id: 20 },
      delta: { x: -200, y: 0 },
      activatorEvent: { clientX: 100 },
    });
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ parentId: null });
  });

  it('does NOT promote when the pointer stays inside the table', async () => {
    const puts: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) return { categories: nestedCats() };
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/21' && init?.method === 'PUT') {
        puts.push(jsonBody(init));
        return { category: {} };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Alimentation');
    expect(capturedOnDragEnd).not.toBeNull();
    // Start clientX 100, delta -20 → end at 80, still inside the table.
    // `over` is null so nesting doesn't fire either → total no-op.
    capturedOnDragEnd!({
      active: { id: 21 },
      over: null,
      delta: { x: -20, y: 0 },
      activatorEvent: { clientX: 100 },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(puts).toHaveLength(0);
  });

  it('renders the color swatch with a fallback background even when c.color is null', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/categories') return { categories: [cat(1, 'Loisirs')] };
      if (path === '/api/reports/categories') return { rows: [] };
      throw new Error(`unexpected: ${path}`);
    });
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Loisirs');
    const swatch = screen.getByRole('button', { name: /choisir une couleur pour « loisirs »/i });
    // Inline style resolves the deterministic fallback via c.id % palette.length
    // — c(1) → index 1 → '#dc7861' (clay).
    expect(swatch.getAttribute('style')).toMatch(/background-color:\s*rgb\(220,\s*120,\s*97\)/);
  });

  it('opens the color picker dialog when the color swatch is clicked, and PUTs on preset selection', async () => {
    const puts: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) {
        return { categories: [cat(1, 'Loisirs', 'expense')] };
      }
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/1' && init?.method === 'PUT') {
        puts.push(jsonBody(init));
        return { category: {} };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    const user = userEvent.setup();
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Loisirs');

    // Dialog is closed initially.
    expect(screen.queryByRole('dialog', { name: /choisir une couleur/i })).not.toBeInTheDocument();

    // Click the swatch button (no color yet → matches the "choisir une couleur" aria-label).
    await user.click(
      screen.getByRole('button', { name: /choisir une couleur pour « loisirs »/i }),
    );

    // Dialog is open with the palette rendered.
    const dialog = await screen.findByRole('dialog', { name: /choisir une couleur/i });
    // Pick the first preset color.
    const firstPreset = within(dialog).getByRole('button', { name: /couleur #7dd3c0/i });
    await user.click(firstPreset);

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ color: '#7dd3c0' });
  });

  it('clears the color when "Aucune couleur" is clicked in the picker', async () => {
    const puts: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) {
        return { categories: [cat(1, 'Loisirs', 'expense', { color: '#7dd3c0' })] };
      }
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/1' && init?.method === 'PUT') {
        puts.push(jsonBody(init));
        return { category: {} };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    const user = userEvent.setup();
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Loisirs');
    // Swatch aria-label reflects the current color when set.
    await user.click(
      screen.getByRole('button', { name: /modifier la couleur de « loisirs »/i }),
    );
    const dialog = await screen.findByRole('dialog', { name: /choisir une couleur/i });
    await user.click(within(dialog).getByRole('button', { name: /^aucune couleur$/i }));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ color: null });
  });

  it('does NOT render an inline hex text-input inside a category row', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/categories') return { categories: [cat(1, 'Loisirs')] };
      if (path === '/api/reports/categories') return { rows: [] };
      throw new Error(`unexpected: ${path}`);
    });
    render(<Categories />, { wrapper: withProviders });
    const nameInput = await findCategoryNameInput('Loisirs');
    const row = nameInput.closest('tr')!;
    // The old inline hex input used placeholder "#7dd3c0" and lived in the
    // row's Couleur cell — asserting nothing with that placeholder remains
    // inside THIS row (the create form's identical placeholder is not in a tr).
    expect(within(row).queryByPlaceholderText('#7dd3c0')).not.toBeInTheDocument();
  });

  it('does NOT promote a root that is left-dragged outside (it has no parent)', async () => {
    const puts: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories' && !init) return { categories: nestedCats() };
      if (path === '/api/reports/categories') return { rows: [] };
      if (path === '/api/categories/20' && init?.method === 'PUT') {
        puts.push(jsonBody(init));
        return { category: {} };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });
    render(<Categories />, { wrapper: withProviders });
    await findCategoryNameInput('Courses');
    expect(capturedOnDragEnd).not.toBeNull();
    capturedOnDragEnd!({
      active: { id: 20 },
      over: null,
      delta: { x: -300, y: 0 },
      activatorEvent: { clientX: 100 },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(puts).toHaveLength(0);
  });
});

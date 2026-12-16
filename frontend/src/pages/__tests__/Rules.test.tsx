import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Rules } from '../Rules';
import { withTips } from '../../test/renderWithProviders';
import { pinLocale } from '../../test/i18n';

// The Rules page renders French strings by default and reuses the shared
// 'common' namespace (AdvancedEditor's Save/Cancel/Delete). Preload both
// namespaces for both locales, pinned to French, so `useTranslation` never
// suspends mid-render and the existing French-literal assertions below keep
// matching real rendered text.
pinLocale('rules', 'tips');

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../api/client';
import { jsonBody, type ApiInit } from '../../test/apiInit';
const apiMock = vi.mocked(api);

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

// Pass a client to mount the page twice on one cache (leave and come back).
function renderRules(client = newClient()) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        {withTips(<Rules />)}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// The quick-add form renders plain `<label>` siblings next to the
// `<input>`/`<select>` without a `for`/`id` association, so `getByLabelText`
// cannot find them. This helper walks from the visible label text to its
// containing field wrapper (same pattern as the Accounts characterization
// suite).
function fieldFor(labelText: string | RegExp): HTMLElement {
  const label = screen.getByText(labelText, { selector: 'label' });
  const control = label.parentElement?.querySelector('input, select, textarea');
  if (!control) throw new Error(`no control found near label ${String(labelText)}`);
  return control as HTMLElement;
}

beforeEach(() => {
  apiMock.mockReset();
});

const cat = (id: number, name: string, kind: 'expense' | 'income' | 'neutral' = 'expense') => ({
  id, name, kind, color: null, parentId: null, isDefault: false,
});

const rule = (id: number, categoryId: number, keyword: string, extras: Record<string, unknown> = {}) => ({
  id, categoryId, keyword,
  signConstraint: 'any', matchMode: 'word', priority: 0, enabled: true,
  createdAt: '2026-01-01T00:00:00Z',
  ...extras,
});

// The category name also appears as an <option> inside the quick-add and
// advanced-editor <select> elements, so a plain `getByText` collides. This
// matches only the grouped-view category header (a <span>, not an <option>).
function categoryHeader(name: string): HTMLElement {
  return screen.getByText(name, { selector: 'span.font-medium' });
}

describe('Rules page (characterization)', () => {
  it('renders the grouped view with rules grouped by category', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/categories') {
        return { categories: [cat(10, 'Courses'), cat(20, 'Salaire', 'income')] };
      }
      if (path === '/api/rules') {
        return { rules: [
          rule(1, 10, 'carrefour'),
          rule(2, 10, 'monoprix'),
          rule(3, 20, 'salaire'),
        ] };
      }
      throw new Error(`unexpected: ${path}`);
    });

    renderRules();

    await screen.findByText('carrefour');
    expect(categoryHeader('Courses')).toBeInTheDocument();
    expect(categoryHeader('Salaire')).toBeInTheDocument();
    expect(screen.getByText('carrefour')).toBeInTheDocument();
    expect(screen.getByText('monoprix')).toBeInTheDocument();
    expect(screen.getByText('salaire')).toBeInTheDocument();
  });

  it('toggles between grouped and flat views', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules') return { rules: [rule(1, 10, 'carrefour')] };
      throw new Error(`unexpected: ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await screen.findByText('carrefour');

    // Grouped view: category header visible.
    expect(categoryHeader('Courses')).toBeInTheDocument();

    // Switch to flat ("Détaillé").
    await user.click(screen.getByRole('button', { name: /détaillé/i }));

    // Flat view renders a table with a "Mot-clé" column header and the
    // keyword as an editable input's value rather than plain text.
    expect(screen.getByRole('columnheader', { name: 'Mot-clé' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('carrefour')).toBeInTheDocument();

    // Toggle back to grouped ("Par catégorie").
    await user.click(screen.getByRole('button', { name: /par catégorie/i }));
    expect(categoryHeader('Courses')).toBeInTheDocument();
    expect(screen.getByText('carrefour')).toBeInTheDocument();
  });

  it('creates a rule via the top form', async () => {
    let created = false;
    const postedBodies: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) {
        return { rules: created
          ? [rule(1, 10, 'new-kw')]
          : [] };
      }
      if (path === '/api/rules' && init?.method === 'POST') {
        postedBodies.push(jsonBody(init));
        created = true;
        return { rule: rule(1, 10, 'new-kw') };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();

    // Wait for the category to render before interacting with the form.
    await waitFor(() => expect(categoryHeader('Courses')).toBeInTheDocument());

    await user.type(fieldFor('Mot-clé(s)'), 'new-kw');
    await user.selectOptions(fieldFor('Catégorie'), '10');
    await user.click(screen.getByRole('button', { name: /ajouter la règle/i }));

    await waitFor(() => expect(postedBodies).toHaveLength(1));
    expect(postedBodies[0]).toEqual(expect.objectContaining({
      keyword: 'new-kw',
      categoryId: 10,
    }));
    expect(await screen.findByText('new-kw')).toBeInTheDocument();
  });

  // T-747: a saved rule must sort the transactions already imported, not
  // only future imports. One re-apply per batch, keeping manual choices.
  it('re-applies the rules to history once after creating a batch of rules', async () => {
    const recatBodies: unknown[] = [];
    let posts = 0;
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Énergie')] };
      if (path === '/api/rules' && !init?.method) return { rules: [] };
      if (path === '/api/rules' && init?.method === 'POST') {
        posts++;
        return { rule: rule(posts, 10, 'kw') };
      }
      if (path === '/api/recategorize' && init?.method === 'POST') {
        recatBodies.push(jsonBody(init));
        return { total: 12, recategorized: 3, unknown: 9, preserved: 0 };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await waitFor(() => expect(categoryHeader('Énergie')).toBeInTheDocument());

    await user.type(fieldFor('Mot-clé(s)'), 'OCTOPUSENERG, EDF');
    await user.selectOptions(fieldFor('Catégorie'), '10');
    await user.click(screen.getByRole('button', { name: /ajouter la règle/i }));

    await waitFor(() => expect(recatBodies).toHaveLength(1));
    expect(posts).toBe(2);
    expect(recatBodies[0]).toEqual({ preserveManual: true });
    expect(await screen.findByText('recatégorisées', { exact: false })).toBeInTheDocument();
  });

  it('re-applies the rules to history after editing a rule', async () => {
    const original = rule(1, 10, 'oldkw');
    let recategorized = 0;
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) return { rules: [original] };
      if (path === '/api/rules/1' && init?.method === 'PUT') return { rule: { ...original, keyword: 'newkw' } };
      if (path === '/api/recategorize' && init?.method === 'POST') {
        recategorized++;
        return { total: 1, recategorized: 1, unknown: 0, preserved: 0 };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await screen.findByText('oldkw');
    await user.click(screen.getByRole('button', { name: 'Modifier' }));
    const kwInput = screen.getByDisplayValue('oldkw');
    await user.clear(kwInput);
    await user.type(kwInput, 'newkw');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(recategorized).toBe(1));
  });

  // A bulk toggle fires one PUT per rule. The backend pass loads the rules
  // once and writes outside a transaction, so overlapping passes could leave
  // history sorted by a stale rule set: passes must run one at a time, and a
  // burst collapses into the running pass plus one trailing pass.
  it('serializes the re-apply passes after a bulk toggle', async () => {
    const rules = [rule(1, 10, 'carrefour'), rule(2, 10, 'monoprix'), rule(3, 10, 'lidl')];
    let puts = 0;
    let running = 0;
    let maxRunning = 0;
    const putsSeenByPass: number[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let firstStarted!: () => void;
    const firstPassRunning = new Promise<void>((resolve) => { firstStarted = resolve; });
    let putCalls = 0;
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) return { rules };
      if (/^\/api\/rules\/\d+$/.test(path) && init?.method === 'PUT') {
        // The first PUT starts a pass; the others land while it runs.
        if (++putCalls > 1) await firstPassRunning;
        puts++;
        return { rule: rules[0] };
      }
      if (path === '/api/recategorize' && init?.method === 'POST') {
        running++;
        maxRunning = Math.max(maxRunning, running);
        putsSeenByPass.push(puts);
        if (putsSeenByPass.length === 1) {
          firstStarted();
          await firstGate;
        }
        running--;
        return { total: 3, recategorized: 3, unknown: 0, preserved: 0 };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await screen.findByText('carrefour');
    await user.click(screen.getByRole('button', { name: /désactiver tout/i }));

    await waitFor(() => expect(puts).toBe(3));
    expect(putsSeenByPass).toEqual([1]);
    releaseFirst();

    await waitFor(() => expect(putsSeenByPass).toHaveLength(2));
    await screen.findByText('recatégorisées', { exact: false });
    expect(maxRunning).toBe(1);
    // The trailing pass starts after the last write, so it sees every rule.
    expect(putsSeenByPass[1]).toBe(3);
    // No third pass: the burst coalesced.
    expect(putsSeenByPass).toHaveLength(2);
  });

  // T-748: a batch is one POST per keyword. When one fails, the others are
  // still saved, so they must still sort the history.
  it('still re-applies the rules when one POST of a batch fails', async () => {
    let posts = 0;
    let ruleLoads = 0;
    let recategorized = 0;
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Énergie')] };
      if (path === '/api/rules' && !init?.method) {
        ruleLoads++;
        return { rules: [] };
      }
      if (path === '/api/rules' && init?.method === 'POST') {
        posts++;
        if ((jsonBody(init) as { keyword: string }).keyword === 'EDF') throw new Error('boom');
        return { rule: rule(posts, 10, 'OCTOPUSENERG') };
      }
      if (path === '/api/recategorize' && init?.method === 'POST') {
        recategorized++;
        return { total: 12, recategorized: 3, unknown: 9, preserved: 0 };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await waitFor(() => expect(categoryHeader('Énergie')).toBeInTheDocument());
    const loadsBefore = ruleLoads;

    await user.type(fieldFor('Mot-clé(s)'), 'OCTOPUSENERG, EDF');
    await user.selectOptions(fieldFor('Catégorie'), '10');
    await user.click(screen.getByRole('button', { name: /ajouter la règle/i }));

    await waitFor(() => expect(recategorized).toBe(1));
    expect(posts).toBe(2);
    // The saved rule shows up in the list too.
    await waitFor(() => expect(ruleLoads).toBeGreaterThan(loadsBefore));
  });

  // T-748: the "a write landed mid-pass" flag is shared by every mount of the
  // page. A write made after leaving and coming back must still reach the
  // pass the first mount started, and leave no stale flag behind.
  it('runs the trailing pass for a write made after the page remounts', async () => {
    const rules = [rule(1, 10, 'carrefour')];
    let puts = 0;
    const putsSeenByPass: number[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) return { rules };
      if (/^\/api\/rules\/\d+$/.test(path) && init?.method === 'PUT') {
        puts++;
        return { rule: rules[0] };
      }
      if (path === '/api/recategorize' && init?.method === 'POST') {
        putsSeenByPass.push(puts);
        if (putsSeenByPass.length === 1) await firstGate;
        return { total: 1, recategorized: 1, unknown: 0, preserved: 0 };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const client = newClient();
    const user = userEvent.setup();
    const first = renderRules(client);
    await screen.findByText('carrefour');
    await user.click(screen.getByRole('button', { name: /désactiver tout/i }));
    await waitFor(() => expect(putsSeenByPass).toHaveLength(1));

    // Leave the page and come back while the first pass is still running.
    first.unmount();
    renderRules(client);
    await screen.findByText('carrefour');
    await user.click(screen.getByRole('button', { name: /désactiver tout/i }));
    await waitFor(() => expect(puts).toBe(2));

    releaseFirst();
    await waitFor(() => expect(putsSeenByPass).toHaveLength(2));
    expect(putsSeenByPass[1]).toBe(2);
    await waitFor(() => expect(client.isMutating()).toBe(0));

    // The next write, with no pass running, costs exactly one pass.
    await user.click(screen.getByRole('button', { name: /désactiver tout/i }));
    await waitFor(() => expect(putsSeenByPass).toHaveLength(3));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(putsSeenByPass).toHaveLength(3);
  });

  // T-749: logout clears the cache with no page reload, so the QueryClient
  // lives on into the next login. A pass still queued at that moment is
  // dropped and never runs: it must not keep blocking later passes.
  it('re-applies the rules after a logout dropped a queued pass', async () => {
    const rules = [rule(1, 10, 'carrefour')];
    let passes = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) return { rules };
      if (/^\/api\/rules\/\d+$/.test(path) && init?.method === 'PUT') return { rule: rules[0] };
      if (path === '/api/recategorize' && init?.method === 'POST') {
        passes++;
        if (passes === 1) await firstGate;
        return { total: 1, recategorized: 1, unknown: 0, preserved: 0 };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const client = newClient();
    const user = userEvent.setup();
    const first = renderRules(client);
    await screen.findByText('carrefour');
    await user.click(screen.getByRole('button', { name: /désactiver tout/i }));
    await waitFor(() => expect(passes).toBe(1));

    // A fresh mount queues a second pass behind the running one.
    first.unmount();
    const second = renderRules(client);
    await screen.findByText('carrefour');
    await user.click(screen.getByRole('button', { name: "Recatégoriser l'historique" }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Recatégoriser' }));
    await waitFor(() => expect(client.isMutating()).toBe(2));

    // Logout (Layout calls qc.clear()), then the running pass finishes.
    second.unmount();
    client.clear();
    releaseFirst();

    // Next login: a rule write starts a pass again.
    renderRules(client);
    await screen.findByText('carrefour');
    await user.click(screen.getByRole('button', { name: /désactiver tout/i }));
    await waitFor(() => expect(passes).toBe(2));
  });

  // T-748: a rule write during a pass started from the confirm dialog makes
  // that pass run again, and the dialog must still close once it is done.
  it('closes the re-apply dialog when a rule write lands during its pass', async () => {
    const rules = [rule(1, 10, 'carrefour')];
    let puts = 0;
    const putsSeenByPass: number[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) return { rules };
      if (/^\/api\/rules\/\d+$/.test(path) && init?.method === 'PUT') {
        puts++;
        return { rule: rules[0] };
      }
      if (path === '/api/recategorize' && init?.method === 'POST') {
        putsSeenByPass.push(puts);
        if (putsSeenByPass.length === 1) await firstGate;
        return { total: 1, recategorized: 1, unknown: 0, preserved: 0 };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await screen.findByText('carrefour');
    await user.click(screen.getByRole('button', { name: "Recatégoriser l'historique" }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Recatégoriser' }));
    await waitFor(() => expect(putsSeenByPass).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: /désactiver tout/i }));
    await waitFor(() => expect(puts).toBe(1));
    releaseFirst();

    await waitFor(() => expect(putsSeenByPass).toHaveLength(2));
    expect(putsSeenByPass[1]).toBe(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('recatégorisées', { exact: false })).toBeInTheDocument();
  });

  it('edits a rule with a PUT body containing only the changed field', async () => {
    const original = rule(1, 10, 'oldkw', { priority: 0 });
    const updated = { ...original, keyword: 'newkw' };
    let edited = false;
    const putBodies: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) return { rules: [edited ? updated : original] };
      if (path === '/api/rules/1' && init?.method === 'PUT') {
        putBodies.push(jsonBody(init));
        edited = true;
        return { rule: updated };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await screen.findByText('oldkw');

    // The chip's pencil button (aria-label "Modifier") opens the advanced
    // editor modal.
    await user.click(screen.getByRole('button', { name: 'Modifier' }));

    const kwInput = screen.getByDisplayValue('oldkw');
    await user.clear(kwInput);
    await user.type(kwInput, 'newkw');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(putBodies[0]).toEqual({ keyword: 'newkw' });
    expect(await screen.findByText('newkw')).toBeInTheDocument();
  });

  it('deletes a rule after confirming', async () => {
    let deleted = false;
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) return { rules: deleted ? [] : [rule(1, 10, 'doomed')] };
      if (path === '/api/rules/1' && init?.method === 'DELETE') {
        deleted = true;
        return { ok: true };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await screen.findByText('doomed');

    // Switch to the flat view where the delete affordance is a visible
    // "supprimer" text button in the row (the grouped-view chip's delete
    // button only becomes visible on hover, which jsdom does not simulate).
    await user.click(screen.getByRole('button', { name: /détaillé/i }));
    await user.click(screen.getByRole('button', { name: 'supprimer' }));

    // ConfirmDialog appears — click the destructive confirm.
    await user.click(await screen.findByRole('button', { name: 'Supprimer la règle' }));

    await waitFor(() => expect(screen.queryByDisplayValue('doomed')).not.toBeInTheDocument());
  });

  it('bulk-recategorizes after confirming', async () => {
    let recategorized = false;
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules' && !init?.method) return { rules: [rule(1, 10, 'carrefour')] };
      if (path === '/api/recategorize' && init?.method === 'POST') {
        recategorized = true;
        return { total: 42, recategorized: 42, unknown: 0, preserved: 0 };
      }
      throw new Error(`unexpected: ${init?.method ?? 'GET'} ${path}`);
    });

    const user = userEvent.setup();
    renderRules();
    await screen.findByText('carrefour');

    await user.click(screen.getByRole('button', { name: /recatégoriser l.historique/i }));
    await user.click(await screen.findByRole('button', { name: 'Recatégoriser' }));

    await waitFor(() => expect(recategorized).toBe(true));
  });

  it('renders an empty-state copy when there are no categories or rules', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/categories') return { categories: [] };
      if (path === '/api/rules') return { rules: [] };
      throw new Error(`unexpected: ${path}`);
    });

    renderRules();

    expect(await screen.findByText(/aucune catégorie/i)).toBeInTheDocument();
  });

  it('renders the flat-view empty state when rules is empty', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/categories') return { categories: [cat(10, 'Courses')] };
      if (path === '/api/rules') return { rules: [] };
      throw new Error(`unexpected: ${path}`);
    });

    const user = userEvent.setup();
    renderRules();

    // Switch to flat view.
    await user.click(await screen.findByRole('button', { name: /détaillé/i }));

    expect(await screen.findByText(/aucune règle/i)).toBeInTheDocument();
  });
});

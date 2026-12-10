import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GoalDetailDrawer } from '../GoalDetailDrawer';
import type { Account, SavingsGoal, SavingsGoalEvent } from '../../../api/types';
import { pinLocale } from '../../../test/i18n';

pinLocale('goals');

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../../api/client';
const apiMock = vi.mocked(api);

const ACCOUNTS = [{ id: 1, name: 'Livret A', currency: 'EUR' }] as Account[];

function mkGoal(overrides: Partial<SavingsGoal> = {}): SavingsGoal {
  return {
    id: 5, accountId: 1, name: 'Vacances 2027',
    targetAmount: '1000.00', targetDate: '2027-06-01',
    color: null, closedAt: null, currency: 'EUR',
    savedAmount: '400.00', eventCount: 1,
    rawPct: 40, progressPct: 40,
    perMonthNeeded: '55.00', overdueDays: null,
    ...overrides,
  };
}

const EVENT: SavingsGoalEvent = {
  id: 31, goalId: 5, amount: '150.00', eventDate: '2026-11-02',
  note: 'prime de fin d’année', createdAt: '2026-11-02T10:00:00Z',
};

type Call = { method: string; path: string; json?: unknown; query?: unknown };
type Handler = (call: Call) => unknown;

let calls: Call[];

// Route the api mock by "METHOD path"; unrouted calls reject loudly.
function routeApi(handlers: Record<string, Handler>): void {
  apiMock.mockImplementation(async (path: string, init?: { method?: string; json?: unknown; query?: unknown }) => {
    const call = { method: init?.method ?? 'GET', path, json: init?.json, query: init?.query };
    calls.push(call);
    const handler = handlers[`${call.method} ${path}`];
    if (!handler) throw new Error(`no mock for ${call.method} ${path}`);
    return handler(call);
  });
}

function renderDrawer(goal = mkGoal(), events: SavingsGoalEvent[] = [EVENT], extra: Record<string, Handler> = {}) {
  routeApi({ 'GET /api/goals/5/events': () => ({ events }), ...extra });
  const onClose = vi.fn();
  const onReached = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <GoalDetailDrawer goal={goal} accounts={ACCOUNTS} onClose={onClose} onReached={onReached} />
    </QueryClientProvider>,
  );
  return { onClose, onReached, invalidate };
}

const sent = (method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);

beforeEach(() => {
  apiMock.mockReset();
  calls = [];
});

describe('GoalDetailDrawer', () => {
  it('lists the latest 50 events of the goal', async () => {
    renderDrawer();

    expect(await screen.findByText('prime de fin d’année')).toBeInTheDocument();
    expect(screen.getByText('Vacances 2027')).toBeInTheDocument();
    expect(sent('GET', '/api/goals/5/events')[0]!.query).toEqual({ limit: '50' });
  });

  it('says so when the goal has no events yet', async () => {
    renderDrawer(mkGoal(), []);
    expect(await screen.findByText("Aucun mouvement pour l'instant.")).toBeInTheDocument();
  });

  it('records a contribution with a French decimal, then resets the form', async () => {
    const { onReached, invalidate } = renderDrawer(mkGoal(), [EVENT], {
      'POST /api/goals/5/events': () => ({ event: EVENT, justReached: false }),
    });
    const user = userEvent.setup();

    const submit = screen.getByRole('button', { name: 'Enregistrer' });
    expect(submit).toBeDisabled();

    const amount = screen.getByPlaceholderText('50,00');
    await user.type(amount, '25,50');
    const date = screen.getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/);
    await user.clear(date);
    await user.type(date, '2026-12-01');
    const note = screen.getAllByRole('textbox').find((el) => el.getAttribute('maxlength') === '200')!;
    await user.type(note, 'cadeau');
    await user.click(submit);

    await waitFor(() => expect(sent('POST', '/api/goals/5/events')).toHaveLength(1));
    expect(sent('POST', '/api/goals/5/events')[0]!.json).toEqual({
      amount: '25.50', eventDate: '2026-12-01', note: 'cadeau',
    });
    await waitFor(() => expect(amount).toHaveValue(''));
    expect(note).toHaveValue('');
    expect(onReached).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['goals'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['goal-events', 5] });
  });

  it('sends a null note when left empty and fires onReached when the goal is just reached', async () => {
    const { onReached } = renderDrawer(mkGoal(), [EVENT], {
      'POST /api/goals/5/events': () => ({ event: EVENT, justReached: true }),
    });

    await userEvent.type(screen.getByPlaceholderText('50,00'), '600');
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(onReached).toHaveBeenCalledTimes(1));
    expect(sent('POST', '/api/goals/5/events')[0]!.json).toMatchObject({ amount: '600', note: null });
  });

  it('refuses a zero amount without calling the API', async () => {
    renderDrawer();

    await userEvent.type(screen.getByPlaceholderText('50,00'), '0');
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    // Give the rejected mutation a tick to settle, then confirm nothing was sent.
    await waitFor(() => expect(screen.getByPlaceholderText('50,00')).toHaveValue('0'));
    expect(sent('POST', '/api/goals/5/events')).toHaveLength(0);
  });

  it('closes an open goal', async () => {
    renderDrawer(mkGoal(), [EVENT], { 'POST /api/goals/5/close': () => ({ goal: mkGoal() }) });

    await userEvent.click(screen.getByRole('button', { name: "Clore l'objectif" }));

    await waitFor(() => expect(sent('POST', '/api/goals/5/close')).toHaveLength(1));
  });

  it('offers reopen instead of close and hides the contribution form on a closed goal', async () => {
    renderDrawer(mkGoal({ closedAt: '2026-10-01T00:00:00Z' }), [EVENT], {
      'POST /api/goals/5/reopen': () => ({ goal: mkGoal() }),
    });

    expect(screen.queryByPlaceholderText('50,00')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "Clore l'objectif" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Réouvrir' }));

    await waitFor(() => expect(sent('POST', '/api/goals/5/reopen')).toHaveLength(1));
  });

  it('edits the goal through the shared form, then returns to the detail view', async () => {
    renderDrawer(mkGoal(), [EVENT], { 'PUT /api/goals/5': () => ({ goal: mkGoal() }) });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: "Modifier l'objectif" }));
    const name = screen.getByDisplayValue('Vacances 2027');
    await user.clear(name);
    await user.type(name, 'Japon');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(sent('PUT', '/api/goals/5')).toHaveLength(1));
    expect(sent('PUT', '/api/goals/5')[0]!.json).toEqual({
      name: 'Japon', targetAmount: '1000.00', targetDate: '2027-06-01', color: null,
    });
    expect(await screen.findByRole('button', { name: "Clore l'objectif" })).toBeInTheDocument();
  });

  it('keeps the form open with the server error when the update fails', async () => {
    renderDrawer(mkGoal(), [EVENT], {
      'PUT /api/goals/5': () => { throw new Error('Un objectif de ce nom existe déjà sur ce compte.'); },
    });

    await userEvent.click(screen.getByRole('button', { name: "Modifier l'objectif" }));
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Un objectif de ce nom existe déjà sur ce compte.');

    // Cancel drops the error and goes back to the detail view.
    await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.getByRole('button', { name: "Clore l'objectif" })).toBeInTheDocument();
  });

  it('deletes the goal only after confirmation, then closes the drawer', async () => {
    const { onClose } = renderDrawer(mkGoal(), [EVENT], {
      'DELETE /api/goals/5': () => ({ ok: true }),
    });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: "Supprimer l'objectif" }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Supprimer cet objectif ?')).toBeInTheDocument();

    // Cancelling sends nothing.
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent('DELETE', '/api/goals/5')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: "Supprimer l'objectif" }));
    dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Confirmer' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sent('DELETE', '/api/goals/5')).toHaveLength(1);
  });

  it('deletes a single event after confirmation', async () => {
    renderDrawer(mkGoal(), [EVENT], {
      'DELETE /api/goals/5/events/31': () => ({ ok: true }),
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Supprimer ce mouvement' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Supprimer ce mouvement ?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Confirmer' }));

    await waitFor(() => expect(sent('DELETE', '/api/goals/5/events/31')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('GoalDetailDrawer — load error', () => {
  it('shows an error with retry instead of "no events" when the event log fails', async () => {
    let fail = true;
    renderDrawer(mkGoal(), [EVENT], {
      'GET /api/goals/5/events': () => {
        if (fail) throw new Error('events down');
        return { events: [EVENT] };
      },
    });
    const user = userEvent.setup();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Impossible de charger l'historique");
    expect(alert).toHaveTextContent('events down');
    expect(screen.queryByText(/aucun mouvement/i)).not.toBeInTheDocument();

    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText(/prime de fin d’année/)).toBeInTheDocument();
  });
});

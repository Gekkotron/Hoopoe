import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TransactionModal } from '../TransactionModal';
import type { Account, Category, Transaction } from '../../../api/types';
import { pinLocale } from '../../../test/i18n';

// TransactionModal renders French strings by default (the app's current UI
// language). Preload the 'transactions'/'common' namespaces for both locales
// so `useTranslation` never suspends mid-render, then pin the active
// language to French so the existing French-literal assertions below keep
// matching real rendered text (per the i18n migration recipe's
// locale-preserving-helper fallback).
pinLocale('transactions');

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api, ApiError } from '../../../api/client';
const apiMock = vi.mocked(api);

// Labels are not wired with for/id, so locate the sibling control by DOM
// proximity instead of getByLabelText.
function fieldFor(labelText: string | RegExp): HTMLElement {
  const label = screen.getByText(labelText, { selector: 'label' });
  const control = label.parentElement?.querySelector('input, select, textarea');
  if (!control) throw new Error(`no control near label ${String(labelText)}`);
  return control as HTMLElement;
}

const accs: Account[] = [
  { id: 1, name: 'Compte', type: 'checking', currency: 'EUR', openingBalance: '0', openingDate: '2025-01-01' },
];
const cats: Category[] = [
  { id: 10, name: 'Courses', kind: 'expense', color: null, parentId: null, isDefault: false, isInternalTransfer: false },
];

function renderModal(overrides: Partial<{
  open: boolean;
  transaction: Transaction | null;
  onClose: () => void;
}> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TransactionModal
        open={overrides.open ?? true}
        transaction={overrides.transaction ?? null}
        accounts={accs}
        categories={cats}
        onClose={overrides.onClose ?? (() => {})}
      />
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  apiMock.mockReset();
});

describe('TransactionModal', () => {
  it('renders the create form when open is true', () => {
    renderModal();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Créer la transaction' })).toBeInTheDocument();
  });

  it('renders nothing when open is false', () => {
    renderModal({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('submits a POST with the shaped body in create mode', async () => {
    apiMock.mockResolvedValue({ transaction: { id: 999 } });
    const user = userEvent.setup();
    renderModal();

    await user.selectOptions(fieldFor('Compte'), '1');
    await user.clear(screen.getByPlaceholderText('JJ/MM/AAAA'));
    await user.type(screen.getByPlaceholderText('JJ/MM/AAAA'), '15/06/2026');
    await user.type(screen.getByPlaceholderText('-25,30'), '-42.30');
    await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'CB CARREFOUR');
    await user.click(screen.getByRole('button', { name: 'Créer la transaction' }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/transactions', {
        method: 'POST',
        json: {
          accountId: 1,
          date: '2026-06-15',
          amount: '-42.30',
          rawLabel: 'CB CARREFOUR',
          categoryId: null,
          notes: null,
          lockYears: null,
        },
      }),
    );
  });

  it('submits a PATCH with only the changed fields in edit mode', async () => {
    const original: Transaction = {
      id: 1, accountId: 1, date: '2026-06-15', amount: '-42.30',
      rawLabel: 'CB CARREFOUR', normalizedLabel: 'carrefour', memo: null, notes: null,
      fitid: null, dedupKey: 'dk-1', categoryId: null, categorySource: 'auto',
      transferGroupId: null, sourceFileId: null, importedAt: '2026-06-15T00:00:00Z',
      splits: [],
    };
    apiMock.mockResolvedValue({ transaction: { ...original, rawLabel: 'CARREFOUR EVRY' } });
    const user = userEvent.setup();
    renderModal({ transaction: original });

    const labelInput = screen.getByPlaceholderText('Carrefour Évry');
    await user.clear(labelInput);
    await user.type(labelInput, 'CARREFOUR EVRY');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/transactions/1', {
        method: 'PATCH',
        json: { rawLabel: 'CARREFOUR EVRY' },
      }),
    );
  });

  it('does not submit when the required label field is left empty', async () => {
    apiMock.mockResolvedValue({ transaction: { id: 999 } });
    const user = userEvent.setup();
    renderModal();

    await user.selectOptions(fieldFor('Compte'), '1');
    await user.type(screen.getByPlaceholderText('-25,30'), '-42.30');
    await user.click(screen.getByRole('button', { name: 'Créer la transaction' }));

    // The rawLabel input carries the native `required` attribute, so jsdom
    // blocks the submit event before the component's handler runs.
    expect(apiMock).not.toHaveBeenCalled();
  });

  it('fires onClose when the cancel button is clicked', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderModal({ onClose });

    await user.click(screen.getByRole('button', { name: 'Annuler' }));

    expect(onClose).toHaveBeenCalled();
  });

  // Backdrop click and Escape are easy to hit by accident; on a dirty form
  // they must ask before throwing the typed values away.
  describe('closing with unsaved changes', () => {
    const editTx: Transaction = {
      id: 1, accountId: 1, date: '2026-06-15', amount: '-42.30',
      rawLabel: 'CB CARREFOUR', normalizedLabel: 'carrefour', memo: null, notes: null,
      fitid: null, dedupKey: 'dk-1', categoryId: null, categorySource: 'auto',
      transferGroupId: null, sourceFileId: null, importedAt: '2026-06-15T00:00:00Z',
      splits: [],
    };

    it('closes a pristine form on Escape and on backdrop click without asking', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderModal({ onClose });

      await user.keyboard('{Escape}');
      expect(onClose).toHaveBeenCalledTimes(1);
      await user.click(screen.getByRole('dialog'));
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('Abandonner les modifications ?')).not.toBeInTheDocument();
    });

    it('closes a pristine edit form without asking', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderModal({ transaction: editTx, onClose });

      await user.keyboard('{Escape}');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('asks on Escape when dirty, and "keep editing" keeps the typed values', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderModal({ onClose });

      await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'CB CARREFOUR');
      await user.keyboard('{Escape}');

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByText('Abandonner les modifications ?')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Continuer la saisie' }));

      expect(screen.queryByText('Abandonner les modifications ?')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByPlaceholderText('Carrefour Évry')).toHaveValue('CB CARREFOUR');
    });

    it('Escape on the confirmation dismisses it without closing the modal', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderModal({ onClose });

      await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'X');
      await user.keyboard('{Escape}');
      expect(screen.getByText('Abandonner les modifications ?')).toBeInTheDocument();
      await user.keyboard('{Escape}');

      expect(screen.queryByText('Abandonner les modifications ?')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('asks on backdrop click when an edit changed a field, and "discard" closes', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderModal({ transaction: editTx, onClose });

      const labelInput = screen.getByPlaceholderText('Carrefour Évry');
      await user.clear(labelInput);
      await user.type(labelInput, 'CARREFOUR EVRY');
      await user.click(screen.getAllByRole('dialog')[0]);

      expect(onClose).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Abandonner' }));
      expect(onClose).toHaveBeenCalledTimes(1);
      // Only the attachments list was fetched; nothing was saved.
      expect(apiMock.mock.calls.some(([, opts]) => (opts as { method?: string } | undefined)?.method)).toBe(false);
    });

    it('does not ask once an edit is typed back to its original value', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderModal({ transaction: editTx, onClose });

      const labelInput = screen.getByPlaceholderText('Carrefour Évry');
      await user.type(labelInput, 'Z');
      await user.type(labelInput, '{Backspace}');
      await user.keyboard('{Escape}');

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('the Cancel button still closes a dirty form straight away', async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      renderModal({ onClose });

      await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'CB CARREFOUR');
      await user.click(screen.getByRole('button', { name: 'Annuler' }));

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('chains PUT /splits after POST when splits are drafted in create mode', async () => {
    apiMock
      .mockResolvedValueOnce({ transaction: { id: 999 } }) // POST /api/transactions
      .mockResolvedValueOnce({ splits: [] }); // PUT /api/transactions/999/splits
    const user = userEvent.setup();
    renderModal();

    await user.selectOptions(fieldFor('Compte'), '1');
    await user.clear(screen.getByPlaceholderText('JJ/MM/AAAA'));
    await user.type(screen.getByPlaceholderText('JJ/MM/AAAA'), '15/06/2026');
    await user.type(screen.getByPlaceholderText('-25,30'), '-100.00');
    await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'Amazon');

    // Ventilate: click the trigger, then set categories on the two seeded
    // rows. The SplitEditor's row selects are the last two comboboxes in
    // the form — the Compte select and the top-level "Catégorie
    // (optionnelle)" select both precede the split section in DOM order.
    await user.click(screen.getByRole('button', { name: /Ventiler cette transaction/ }));
    const [firstCategory, secondCategory] = screen.getAllByRole('combobox').slice(-2);
    await user.selectOptions(firstCategory, '10');
    await user.selectOptions(secondCategory, '10');

    await user.click(screen.getByRole('button', { name: 'Créer la transaction' }));

    await waitFor(() => {
      // First call POSTs the transaction.
      expect(apiMock).toHaveBeenNthCalledWith(1, '/api/transactions', expect.objectContaining({
        method: 'POST',
      }));
      // Second call PUTs the splits.
      expect(apiMock).toHaveBeenNthCalledWith(2, '/api/transactions/999/splits', expect.objectContaining({
        method: 'PUT',
        json: expect.objectContaining({
          splits: expect.arrayContaining([
            expect.objectContaining({ categoryId: 10, amount: expect.stringMatching(/^-?\d+\.\d{2}$/) }),
          ]),
        }),
      }));
    });
  });

  it('persists newly-added splits in edit mode even when no parent field changes', async () => {
    const original: Transaction = {
      id: 1, accountId: 1, date: '2026-06-15', amount: '-100.00',
      rawLabel: 'Amazon', normalizedLabel: 'amazon', memo: null, notes: null,
      fitid: null, dedupKey: 'dk-1', categoryId: null, categorySource: 'auto',
      transferGroupId: null, sourceFileId: null, importedAt: '2026-06-15T00:00:00Z',
      splits: [],
    };
    apiMock.mockResolvedValueOnce({ splits: [] });
    const user = userEvent.setup();
    renderModal({ transaction: original });

    await user.click(screen.getByRole('button', { name: /Ventiler cette transaction/ }));
    const [firstCategory, secondCategory] = screen.getAllByRole('combobox').slice(-2);
    await user.selectOptions(firstCategory, '10');
    await user.selectOptions(secondCategory, '10');

    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/api/transactions/1/splits', expect.objectContaining({
        method: 'PUT',
        json: expect.objectContaining({
          splits: expect.arrayContaining([
            expect.objectContaining({ categoryId: 10, amount: expect.stringMatching(/^-?\d+\.\d{2}$/) }),
          ]),
        }),
      }));
    });
    // The parent transaction never had a field change, so no PATCH should fire.
    expect(apiMock).not.toHaveBeenCalledWith('/api/transactions/1', expect.objectContaining({ method: 'PATCH' }));
  });

  it('locks the create button when the parent POST succeeds but the splits PUT fails, so re-clicking cannot mint a duplicate', async () => {
    apiMock
      .mockResolvedValueOnce({ transaction: { id: 999 } })    // POST /api/transactions
      .mockRejectedValueOnce(new Error('splits went boom')); // PUT /api/transactions/999/splits
    const user = userEvent.setup();
    renderModal();

    await user.selectOptions(fieldFor('Compte'), '1');
    await user.clear(screen.getByPlaceholderText('JJ/MM/AAAA'));
    await user.type(screen.getByPlaceholderText('JJ/MM/AAAA'), '15/06/2026');
    await user.type(screen.getByPlaceholderText('-25,30'), '-100.00');
    await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'Amazon');

    await user.click(screen.getByRole('button', { name: /Ventiler cette transaction/ }));
    const [firstCategory, secondCategory] = screen.getAllByRole('combobox').slice(-2);
    await user.selectOptions(firstCategory, '10');
    await user.selectOptions(secondCategory, '10');

    const submitBtn = screen.getByRole('button', { name: 'Créer la transaction' });
    await user.click(submitBtn);

    // The failure banner appears and the create button becomes disabled;
    // clicking again would previously fire a second POST and duplicate.
    await waitFor(() =>
      expect(screen.getByText(/transaction créée/i)).toBeInTheDocument(),
    );
    expect(submitBtn).toBeDisabled();

    await user.click(submitBtn);
    // Exactly two API calls: the POST and the failed splits PUT — no third
    // POST from the second click.
    expect(apiMock).toHaveBeenCalledTimes(2);
  });

  it('does not enable the submit button while remainder is non-zero', async () => {
    const user = userEvent.setup();
    renderModal();

    await user.selectOptions(fieldFor('Compte'), '1');
    await user.clear(screen.getByPlaceholderText('JJ/MM/AAAA'));
    await user.type(screen.getByPlaceholderText('JJ/MM/AAAA'), '15/06/2026');
    await user.type(screen.getByPlaceholderText('-25,30'), '-100.00');
    await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'Amazon');
    await user.click(screen.getByRole('button', { name: /Ventiler cette transaction/ }));

    // Unbalance: type over the first magnitude.
    const firstMag = screen.getAllByPlaceholderText(/\d+,\d\d/)[0];
    await user.clear(firstMag);
    await user.type(firstMag, '999.00');
    const submit = screen.getByRole('button', { name: 'Créer la transaction' });
    expect(submit).toBeDisabled();
  });

  describe('duplicate transaction (409)', () => {
    const DUP_MSG = 'une transaction identique existe déjà pour ce compte (même date, montant et libellé)';
    const BODY = {
      accountId: 1, date: '2026-06-15', amount: '-4.50', rawLabel: 'Café',
      categoryId: null, notes: null, lockYears: null,
    };

    async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
      await user.selectOptions(fieldFor('Compte'), '1');
      await user.clear(screen.getByPlaceholderText('JJ/MM/AAAA'));
      await user.type(screen.getByPlaceholderText('JJ/MM/AAAA'), '15/06/2026');
      await user.type(screen.getByPlaceholderText('-25,30'), '-4.50');
      await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'Café');
      await user.click(screen.getByRole('button', { name: 'Créer la transaction' }));
    }

    it('shows "Ajouter quand même" and re-sends the same payload with force: true', async () => {
      const onClose = vi.fn();
      apiMock
        .mockRejectedValueOnce(new ApiError(DUP_MSG, 409, { code: 'duplicate_transaction', error: DUP_MSG }))
        .mockResolvedValueOnce({ transaction: { id: 5 } });
      const user = userEvent.setup();
      renderModal({ onClose });
      await fillAndSubmit(user);

      expect(await screen.findByText(DUP_MSG)).toBeInTheDocument();
      // First attempt never carries force.
      expect(apiMock).toHaveBeenNthCalledWith(1, '/api/transactions', { method: 'POST', json: BODY });

      await user.click(screen.getByRole('button', { name: 'Ajouter quand même' }));
      await waitFor(() =>
        expect(apiMock).toHaveBeenNthCalledWith(2, '/api/transactions', {
          method: 'POST', json: { ...BODY, force: true },
        }),
      );
      await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it('hides the button once the form is edited', async () => {
      apiMock.mockRejectedValueOnce(new ApiError(DUP_MSG, 409, { code: 'duplicate_transaction', error: DUP_MSG }));
      const user = userEvent.setup();
      renderModal();
      await fillAndSubmit(user);
      await screen.findByRole('button', { name: 'Ajouter quand même' });

      await user.type(screen.getByPlaceholderText('Carrefour Évry'), 'x');
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Ajouter quand même' })).not.toBeInTheDocument(),
      );
    });

    it('does not show the button for other errors', async () => {
      apiMock.mockRejectedValueOnce(new ApiError('boom', 409, { error: 'boom' }));
      const user = userEvent.setup();
      renderModal();
      await fillAndSubmit(user);

      expect(await screen.findByText('boom')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Ajouter quand même' })).not.toBeInTheDocument();
    });
  });
});

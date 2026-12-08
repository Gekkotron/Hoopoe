import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../api/client';
import type { Transaction } from '../../api/types';
import { invalidateTransactionDerived } from '../../lib/invalidateTransactionDerived';
import { parseMagnitudeCents, type DraftSplit } from './SplitEditor';
import type { TxPatch } from './transaction-modal-lib';

export interface CreateInput {
  accountId: number;
  date: string;
  amount: string;
  rawLabel: string;
  categoryId: number | null;
  notes: string | null;
  lockYears: number | null;
}

export function isDuplicateTransactionError(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 409) return false;
  const data = err.data;
  return !!data && typeof data === 'object'
    && (data as { code?: unknown }).code === 'duplicate_transaction';
}

export function useTransactionModalMutations({
  transaction,
  splitsDraft,
  parentCents,
  onClose,
}: {
  transaction: Transaction | null;
  splitsDraft: DraftSplit[];
  parentCents: number;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  // Parent POST succeeded but the follow-up splits PUT failed. Set once, the
  // "Create" button is locked so re-clicking cannot mint a duplicate parent
  // server-side; the user has to close and re-open the transaction from the
  // list (onSettled has already refreshed it) to retry the splits.
  const [createdTxIdOnFailure, setCreatedTxIdOnFailure] = useState<number | null>(null);

  // Runs on success AND on error: a create or an edit can commit its parent
  // row and then fail on the splits call, and the list, budgets and reports
  // must then show what the server holds.
  const invalidate = () => { void invalidateTransactionDerived(qc); };

  async function persistSplits(txId: number): Promise<void> {
    const sign = parentCents < 0 ? -1 : 1;
    if (splitsDraft.length === 0) {
      // Only DELETE when we're editing a previously-split transaction.
      if (transaction && transaction.splits.length > 0) {
        await api(`/api/transactions/${txId}/splits`, { method: 'DELETE' });
      }
      return;
    }
    await api(`/api/transactions/${txId}/splits`, {
      method: 'PUT',
      json: {
        splits: splitsDraft.map((r) => {
          const cents = parseMagnitudeCents(r.amountMagnitude) ?? 0;
          if (r.categoryId === '') {
            throw new Error('invariant: persistSplits reached with empty categoryId (splitsInvalid guard failed)');
          }
          return {
            categoryId: r.categoryId,
            amount: ((cents * sign) / 100).toFixed(2),
            memo: r.memo.trim() ? r.memo : null,
          };
        }),
      },
    });
  }

  // Set when the backend refuses a create as an exact duplicate (409
  // duplicate_transaction). Holds the refused input so "add anyway" can
  // re-submit precisely it with force: true.
  const [duplicateInput, setDuplicateInput] = useState<CreateInput | null>(null);

  const create = useMutation({
    mutationFn: async (input: CreateInput & { force?: boolean }) => {
      const { transaction: tx } = await api<{ transaction: Transaction }>('/api/transactions', {
        method: 'POST', json: input,
      });
      try {
        await persistSplits(tx.id);
      } catch (err) {
        // Parent already committed server-side (onSettled refreshes the
        // list so the row shows up). Remember the id: it switches the modal
        // into a "close-only" mode so re-submitting cannot create a second
        // parent transaction.
        setCreatedTxIdOnFailure(tx.id);
        throw err;
      }
      return { transaction: tx };
    },
    onSuccess: () => onClose(),
    onSettled: invalidate,
    onError: (err: unknown, variables) => {
      const message = err instanceof ApiError || err instanceof Error ? err.message : String(err);
      setError(message);
      if (isDuplicateTransactionError(err)) {
        const { force: _force, ...refused } = variables;
        setDuplicateInput(refused);
      }
    },
  });

  const update = useMutation({
    mutationFn: async (input: { id: number; patch: TxPatch }) => {
      // Skip the PATCH when the parent has no field changes — splits alone
      // might be what changed, and we still want to hit persistSplits below.
      // An empty PATCH body would 400.
      if (Object.keys(input.patch).length > 0) {
        await api<{ transaction: Transaction }>(`/api/transactions/${input.id}`, {
          method: 'PATCH', json: input.patch,
        });
      }
      await persistSplits(input.id);
    },
    onSuccess: () => onClose(),
    // The PATCH may have committed before persistSplits failed.
    onSettled: invalidate,
    onError: (err: ApiError) => setError(err.message),
  });

  const pending = create.isPending || update.isPending;
  const resetErrorState = () => {
    setError(null);
    setCreatedTxIdOnFailure(null);
    setDuplicateInput(null);
  };
  // Called when the form changes after a duplicate warning: the pending
  // "add anyway" no longer matches what is on screen.
  const clearDuplicate = () => { setDuplicateInput(null); setError(null); };
  const addAnyway = () => {
    if (duplicateInput) create.mutate({ ...duplicateInput, force: true });
  };

  return {
    error, setError, createdTxIdOnFailure, resetErrorState, create, update, pending,
    duplicateInput, clearDuplicate, addAnyway,
  };
}

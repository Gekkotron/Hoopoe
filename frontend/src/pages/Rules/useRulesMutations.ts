import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../api/client';
import { invalidateTransactionDerived } from '../../lib/invalidateTransactionDerived';
import type { MatchMode, Rule, SignConstraint } from '../../api/types';

const RECATEGORIZE_KEY = ['recategorize'] as const;

// Owns the four write-path mutations on the Rules page plus the delete
// error slot. Keeping them here lets the page stay focused on layout +
// view selection.
export function useRulesMutations() {
  const qc = useQueryClient();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Set when a rule write lands while a pass is running: that pass loaded
  // the rule set before the write, so one more must follow it.
  const trailingPass = useRef(false);

  // Re-runs every enabled rule over the history, keeping manual choices.
  // Also chained after a rule is created or edited (T-747): rules used to
  // apply only to future imports, so a keyword added for a transaction
  // already in the list never sorted it.
  //
  // The backend pass is not one transaction: it loads the rules once, then
  // writes in batches. Two passes running together could let the older rule
  // set land last, so passes share a scope and run one at a time.
  const recategorize = useMutation({
    mutationKey: RECATEGORIZE_KEY,
    scope: { id: 'recategorize' },
    mutationFn: () =>
      api<{ total: number; recategorized: number; unknown: number; preserved: number }>(
        '/api/recategorize',
        { method: 'POST', json: { preserveManual: true } },
      ),
    onSettled: () => {
      void invalidateTransactionDerived(qc);
      if (!trailingPass.current) return;
      trailingPass.current = false;
      // This pass still counts as pending here. If another is already
      // queued behind it, that one reads the latest rules: no extra pass.
      if (qc.isMutating({ mutationKey: RECATEGORIZE_KEY }) <= 1) recategorize.mutate();
    },
  });

  // A burst of rule writes ("tout désactiver", quick toggles, table edits)
  // collapses into the running pass plus at most one trailing pass.
  const requestRecategorize = () => {
    if (qc.isMutating({ mutationKey: RECATEGORIZE_KEY }) > 0) trailingPass.current = true;
    else recategorize.mutate();
  };

  const createBatch = useMutation({
    mutationFn: async (input: {
      keywords: string[];
      categoryId: number;
      signConstraint: SignConstraint;
      matchMode: MatchMode;
      priority: number;
      splits?: Array<{ categoryId: number; percent: number }>;
    }) => {
      await Promise.all(
        input.keywords.map((kw) =>
          api('/api/rules', {
            method: 'POST',
            json: {
              keyword: kw,
              categoryId: input.categoryId,
              signConstraint: input.signConstraint,
              matchMode: input.matchMode,
              priority: input.priority,
              ...(input.splits ? { splits: input.splits } : {}),
            },
          }),
        ),
      );
      return input.keywords.length;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rules'] });
      // One pass for the whole batch, after every POST has landed.
      requestRecategorize();
    },
  });

  const updateRule = useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: Partial<Rule> }) =>
      api(`/api/rules/${id}`, { method: 'PUT', json: patch }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rules'] });
      requestRecategorize();
    },
  });

  const del = useMutation({
    mutationFn: (id: number) => api(`/api/rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rules'] });
      setDeleteError(null);
    },
    onError: (err: ApiError) => setDeleteError(err.message),
  });

  return { createBatch, updateRule, del, recategorize, deleteError, setDeleteError };
}

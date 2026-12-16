import { useState } from 'react';
import { QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../api/client';
import { invalidateTransactionDerived } from '../../lib/invalidateTransactionDerived';
import type { MatchMode, Rule, SignConstraint } from '../../api/types';

type RecategorizeResult = { total: number; recategorized: number; unknown: number; preserved: number };

const RECATEGORIZE_SCOPE = 'recategorize';

// Shared by every mount of the page on one QueryClient (T-748): a pass
// started before leaving the page must still see a write made after coming
// back. `started` holds the passes whose mutationFn has begun; `running`
// spans the mutationFn, re-runs included; `again` asks the running pass for
// one more run.
type PassState = { started: WeakSet<object>; running: boolean; again: boolean };
const passStates = new WeakMap<QueryClient, PassState>();
function passStateFor(qc: QueryClient): PassState {
  let state = passStates.get(qc);
  if (!state) {
    state = { started: new WeakSet(), running: false, again: false };
    passStates.set(qc, state);
  }
  return state;
}

// The passes still in the cache, in the order they run.
function pendingPasses(qc: QueryClient) {
  return qc.getMutationCache().findAll({
    status: 'pending',
    predicate: (m) => m.options.scope?.id === RECATEGORIZE_SCOPE,
  });
}

// Owns the four write-path mutations on the Rules page plus the delete
// error slot. Keeping them here lets the page stay focused on layout +
// view selection.
export function useRulesMutations() {
  const qc = useQueryClient();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const passState = passStateFor(qc);

  // Re-runs every enabled rule over the history, keeping manual choices.
  // Also chained after a rule is created or edited (T-747): rules used to
  // apply only to future imports, so a keyword added for a transaction
  // already in the list never sorted it.
  //
  // The backend pass is not one transaction: it loads the rules once, then
  // writes in batches. Two passes running together could let the older rule
  // set land last, so passes share a scope and run one at a time.
  //
  // A rule write that lands during a pass sets `again`: that pass loaded the
  // rule set before the write, so it runs once more. The extra pass runs
  // inside the same mutation, not as a new mutate() from onSettled, which
  // would detach the observer and drop the caller's per-call callbacks
  // (the confirm dialog's onSuccess).
  const recategorize = useMutation({
    scope: { id: RECATEGORIZE_SCOPE },
    mutationFn: async () => {
      // A scope runs its passes in order, so this one is the first pending
      // pass that has not started. Gone from the cache if it was cleared.
      const self = pendingPasses(qc).find((m) => !passState.started.has(m));
      if (self) passState.started.add(self);
      passState.running = true;
      try {
        for (;;) {
          passState.again = false;
          let result: RecategorizeResult;
          try {
            result = await api<RecategorizeResult>('/api/recategorize', {
              method: 'POST',
              json: { preserveManual: true },
            });
          } catch (err) {
            if (passState.again) continue;
            throw err;
          }
          if (!passState.again) return result;
        }
      } finally {
        passState.running = false;
      }
    },
    onSettled: () => { void invalidateTransactionDerived(qc); },
  });

  // A burst of rule writes ("tout désactiver", quick toggles, table edits)
  // collapses into the running pass plus at most one more run of it. A pass
  // still waiting its turn has not loaded the rules yet: it covers the write.
  //
  // "Waiting" is read from the cache, not kept as a count (T-749): logout
  // calls qc.clear() with no reload, which drops a queued pass for good. A
  // count would stay above 0 and block every pass after the next login.
  const requestRecategorize = () => {
    if (pendingPasses(qc).some((m) => !passState.started.has(m))) return;
    if (passState.running) passState.again = true;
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
      const results = await Promise.allSettled(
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
      // One pass for the whole batch, after every POST has settled. A failed
      // POST does not undo the others (T-748): the saved rules still sort
      // the history.
      const saved = results.filter((r) => r.status === 'fulfilled').length;
      if (saved > 0) {
        void qc.invalidateQueries({ queryKey: ['rules'] });
        requestRecategorize();
      }
      const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed) throw failed.reason;
      return saved;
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

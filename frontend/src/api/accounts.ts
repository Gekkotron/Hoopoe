import { api } from './client';

export interface MergeResult {
  transactionsMoved: number;
  dedupCollisionsDropped: number;
  transferGroupsCollapsed: number;
  patternsMoved: number;
  checkpointsMoved: number;
  budgetsMoved: number;
  importsMoved: number;
  templatesMoved: number;
  draftsMoved: number;
  openingBalanceAdded: string;
}

interface MergeResponse {
  ok: true;
  merged: MergeResult;
}

export async function mergeAccount(
  sourceId: number, targetId: number,
): Promise<MergeResult> {
  const res = await api<MergeResponse>(`/api/accounts/${sourceId}/merge`, {
    method: 'POST',
    json: { targetId },
  });
  return res.merged;
}

export interface ExtendHistoryPreview {
  previousOpeningDate: string;
  previousOpeningBalance: string;
  openingDate: string;
  openingBalance: string;
  transactionCount: number;
}

// Moves the account's opening date back to its earliest transaction while
// keeping today's balance (see backend accounts/extend-history.ts).
// dryRun returns the preview without changing anything.
export async function extendAccountHistory(
  accountId: number, dryRun: boolean,
): Promise<ExtendHistoryPreview> {
  const res = await api<{ preview: ExtendHistoryPreview }>(`/api/accounts/${accountId}/extend-history`, {
    method: 'POST',
    json: dryRun ? { dryRun: true } : {},
  });
  return res.preview;
}

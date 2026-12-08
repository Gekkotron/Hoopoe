import { useRef, useState, useMemo } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../api/client';
import type { FileImport } from '../../api/types';
import { useAccounts } from '../../lib/useReferenceData';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useAutoStartTour } from '../../hooks/useAutoStartTour';
import { useTourAnchor } from '../../hooks/useTourAnchor';
import { TourReplayIcon } from '../../components/TourReplayIcon';
import type { PdfImportNeedsTemplate, PdfImportImported } from '../../api/pdf-templates';
import { PdfTemplateWizard } from '../Imports/PdfTemplateWizard';
import { FileImportsList } from '../Imports/FileImportsList';
import { UploadForm } from '../Imports/UploadForm';
import { ErrorState, LoadingBlock } from '../../components/StateBlocks';
import { Trans, useTranslation } from 'react-i18next';

export function Imports() {
  const qc = useQueryClient();
  const { t } = useTranslation('imports');

  useAutoStartTour('imports');
  const dropzoneAnchor = useTourAnchor('imports:dropzone');

  const [lastResult, setLastResult] = useState<{
    filename: string;
    inserted: number;
    skipped: number;
    total: number;
  } | null>(null);

  // PDF-specific state
  const [needsTpl, setNeedsTpl] = useState<PdfImportNeedsTemplate | null>(null);
  const [lastImported, setLastImported] = useState<PdfImportImported | null>(null);
  // When a batch retry opens the wizard, UploadForm passes a resolver so we
  // can report back whether the wizard finalized (true) or was cancelled
  // (false). Cleared after firing.
  const wizardResolverRef = useRef<((success: boolean) => void) | null>(null);

  const accountsQ = useAccounts();
  // Cursor pagination (perf audit 2026-09-11) — 100 imports per page,
  // fetched on demand via "Load more". nextCursor: null on the response
  // marks the end of history, so `hasNextPage` is derived directly.
  const importsQ = useInfiniteQuery({
    queryKey: ['imports'],
    queryFn: ({ pageParam }) => {
      const url = pageParam == null
        ? '/api/imports'
        : `/api/imports?before=${pageParam}`;
      return api<{ imports: FileImport[]; nextCursor: number | null }>(url);
    },
    initialPageParam: null as number | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  const importsFlat = useMemo(
    () => importsQ.data?.pages.flatMap((p) => p.imports) ?? [],
    [importsQ.data],
  );

  // Cascading delete: removes the import row and all transactions that came
  // from it. Used to undo a bad import or replay an old PDF with the new label
  // logic without leaving duplicates behind.
  const [pendingDeleteImport, setPendingDeleteImport] = useState<FileImport | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteImportMut = useMutation({
    mutationFn: (id: number) =>
      api<{ deleted: { transactions: number; fileImport: number } }>(
        `/api/imports/${id}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['imports'] });
      qc.invalidateQueries({ queryKey: ['transactions'] });
      qc.invalidateQueries({ queryKey: ['accounts'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['tri-groups'] });
      setPendingDeleteImport(null);
      setDeleteError(null);
    },
    onError: (err: ApiError) => setDeleteError(err.message),
  });

  return (
    <div className="flex flex-col gap-8">
      <div className="page-header">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="page-title">{t('page.title')}</h1>
            <TourReplayIcon pageId="imports" />
          </div>
          <p className="page-subtitle">
            {t('page.subtitle')}
          </p>
        </div>
      </div>

      <div ref={dropzoneAnchor}>
        <UploadForm
          accounts={accountsQ.data ?? []}
          onPdfNeedsTemplate={(p, ctx) => {
            wizardResolverRef.current = ctx?.resolve ?? null;
            setNeedsTpl(p);
            setLastImported(null);
          }}
          onPdfImported={(p) => { setLastImported(p); setNeedsTpl(null); }}
          onOfxCsvSuccess={(r) => { setLastResult(r); }}
          onFileSelected={() => {
            setLastResult(null);
            setLastImported(null);
            setNeedsTpl(null);
          }}
        />
      </div>

      <PdfTemplateWizard
        needsTpl={needsTpl}
        lastImported={lastImported}
        accountId={''}
        onFinalize={(r) => {
          setNeedsTpl(null);
          setLastImported(r);
          qc.invalidateQueries({ queryKey: ['imports'] });
          qc.invalidateQueries({ queryKey: ['transactions'] });
          qc.invalidateQueries({ queryKey: ['accounts'] });
          qc.invalidateQueries({ queryKey: ['reports'] });
          qc.invalidateQueries({ queryKey: ['tri-groups'] });
          // Newly-imported rows can create fresh (account, date, amount)
          // clusters — refresh the "Possibles doublons" panel so those
          // show up without a page reload.
          qc.invalidateQueries({ queryKey: ['transaction-duplicates'] });
          wizardResolverRef.current?.(true);
          wizardResolverRef.current = null;
        }}
        onCancel={() => {
          setNeedsTpl(null);
          wizardResolverRef.current?.(false);
          wizardResolverRef.current = null;
        }}
      />

      {lastResult && (
        <div className="surface p-5">
          <div className="label mb-2">{t('lastResult.title')}</div>
          <div className="font-mono text-sm text-ink-100 truncate">{lastResult.filename}</div>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <div>
              <span className="display text-2xl text-ink-100">{lastResult.total}</span>
              <span className="text-ink-500 ml-2">{t('lastResult.read', { count: lastResult.total })}</span>
            </div>
            <div>
              <span className="display text-2xl text-sage-300">{lastResult.inserted}</span>
              <span className="text-ink-500 ml-2">{t('lastResult.inserted', { count: lastResult.inserted })}</span>
            </div>
            <div>
              <span className="display text-2xl text-ink-400">{lastResult.skipped}</span>
              <span className="text-ink-500 ml-2">{t('lastResult.skipped', { count: lastResult.skipped })}</span>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!pendingDeleteImport}
        title={t('deleteImport.title')}
        description={
          pendingDeleteImport ? (
            <Trans
              t={t}
              i18nKey="deleteImport.description"
              count={pendingDeleteImport.insertedCount}
              values={{ filename: pendingDeleteImport.filename }}
              components={{
                f: <span className="display-italic" />,
                n: <span className="display-italic" />,
              }}
            />
          ) : null
        }
        confirmLabel={t('deleteImport.confirm')}
        destructive
        busy={deleteImportMut.isPending}
        error={deleteError}
        onConfirm={() => {
          if (!pendingDeleteImport) return;
          deleteImportMut.mutate(pendingDeleteImport.id);
        }}
        onCancel={() => { setPendingDeleteImport(null); setDeleteError(null); }}
      />

      {importsQ.isError ? (
        <ErrorState
          title={t('fileImports.errorTitle')}
          error={importsQ.error}
          onRetry={() => void importsQ.refetch()}
        />
      ) : importsQ.isLoading ? (
        <LoadingBlock height="min-h-32" />
      ) : (
        <>
          <FileImportsList
            imports={importsFlat}
            accounts={accountsQ.data ?? []}
            onRequestDelete={(fi) => { setDeleteError(null); setPendingDeleteImport(fi); }}
          />
          {importsQ.hasNextPage && (
            <div className="flex justify-center">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void importsQ.fetchNextPage()}
                disabled={importsQ.isFetchingNextPage}
              >
                {importsQ.isFetchingNextPage
                  ? t('fileImports.loadingMore')
                  : t('fileImports.loadMore')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

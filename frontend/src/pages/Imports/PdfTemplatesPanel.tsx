import { useRef, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listPdfTemplates,
  deletePdfTemplate,
  renamePdfTemplate,
  startTemplateEdit,
  type PdfImportNeedsTemplate,
  type PdfTemplateRow,
} from '../../api/pdf-templates';
import { PdfTemplateBuilder } from '../../components/PdfTemplateBuilder/index';
import { getAccountName } from '../../lib/accounts';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, LoadingBlock } from '../../components/StateBlocks';
import { SectionRule } from '../../components/SectionRule';
import { useAccounts } from '../../lib/useReferenceData';

// Reads YYYY-MM-DD from an ISO timestamp and formats it as a short
// human-readable date. Kept inline to avoid pulling in the full formatDate
// helper's Intl overhead for a tiny label.
function shortIsoDate(ts: string): string {
  return ts.slice(0, 10);
}

export function PdfTemplatesPanel(): JSX.Element {
  const { t } = useTranslation(['imports', 'common']);
  const qc = useQueryClient();

  const accountsQ = useAccounts();
  const templatesQ = useQuery({
    queryKey: ['pdf-templates'],
    queryFn: listPdfTemplates,
  });

  const [pending, setPending] = useState<PdfTemplateRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: number; draft: string } | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  // Escape closes the editor synchronously; the flag stops a stray blur from
  // committing the abandoned draft right after.
  const renameCancelled = useRef(false);

  // "Modify": templates don't keep their sample PDF, so the user picks a
  // statement first; the wizard then opens on it, prefilled with the
  // template's zones, and saves them back onto that template.
  const editFileInput = useRef<HTMLInputElement>(null);
  const [editTarget, setEditTarget] = useState<PdfTemplateRow | null>(null);
  const [editDraft, setEditDraft] = useState<PdfImportNeedsTemplate | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const editMut = useMutation({
    mutationFn: ({ id, file }: { id: number; file: File }) => startTemplateEdit(id, file),
    onSuccess: (draft) => { setEditDraft(draft); setEditError(null); },
    onError: (err: Error) => setEditError(err.message),
  });
  const pickEditFile = (tpl: PdfTemplateRow): void => {
    setEditTarget(tpl);
    setEditError(null);
    editFileInput.current?.click();
  };
  const closeEditor = (): void => {
    setEditDraft(null);
    setEditTarget(null);
  };
  const renameMut = useMutation({
    mutationFn: ({ id, label }: { id: number; label: string }) => renamePdfTemplate(id, label),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pdf-templates'] });
      setEditing(null);
      setRenameError(null);
    },
    onError: (err: Error) => setRenameError(err.message),
  });

  const commitRename = (tpl: PdfTemplateRow): void => {
    if (!editing || editing.id !== tpl.id || renameMut.isPending) return;
    const label = editing.draft.trim();
    if (!label || label === tpl.label) {
      setEditing(null);
      return;
    }
    renameMut.mutate({ id: tpl.id, label });
  };

  const deleteMut = useMutation({
    mutationFn: (id: number) => deletePdfTemplate(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pdf-templates'] });
      setPending(null);
      setDeleteError(null);
    },
    onError: (err: Error) => setDeleteError(err.message),
  });

  const accounts = accountsQ.data ?? [];
  const templates = templatesQ.data ?? [];

  if (templatesQ.isError) {
    return (
      <section>
        <SectionRule className="mb-4">{t('templates.sectionTitle')}</SectionRule>
        <ErrorState
          title={t('templates.errorTitle')}
          error={templatesQ.error}
          onRetry={() => void templatesQ.refetch()}
        />
      </section>
    );
  }

  if (templatesQ.isLoading) {
    return (
      <section>
        <SectionRule className="mb-4">{t('templates.sectionTitle')}</SectionRule>
        <LoadingBlock height="min-h-24" />
      </section>
    );
  }

  if (templates.length === 0) {
    return (
      <section>
        <SectionRule className="mb-4">{t('templates.sectionTitle')}</SectionRule>
        <div className="surface p-5 text-sm text-ink-400 display-italic">
          {t('templates.emptyState')}
        </div>
      </section>
    );
  }

  const legacyCount = templates.filter((tpl) => !tpl.hasPageAnchor).length;

  return (
    <section>
      <SectionRule className="mb-4">{t('templates.sectionTitle')}</SectionRule>
      <div className="surface p-5">
        <p className="text-sm text-ink-300 mb-3">
          {t('templates.description')}
        </p>
        {editError && (
          <div className="rounded-lg border border-clay-800/60 bg-clay-900/25 px-3 py-2 mb-3 text-sm text-clay-200">
            {t('templates.modifyError', { label: editTarget?.label ?? '' })} {editError}
          </div>
        )}
        <input
          ref={editFileInput}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          data-testid="template-edit-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file && editTarget) editMut.mutate({ id: editTarget.id, file });
          }}
        />
        {renameError && (
          <div className="rounded-lg border border-clay-800/60 bg-clay-900/25 px-3 py-2 mb-3 text-sm text-clay-200">
            {renameError}
          </div>
        )}
        {legacyCount > 0 && (
          <div className="rounded-lg border border-clay-800/60 bg-clay-900/25 px-3 py-2 mb-3 text-sm text-clay-200">
            {t('templates.legacyWarning', { count: legacyCount })}{' '}
            {t('templates.legacyWarningSuffix')}
          </div>
        )}
        <div className="table-scroll">
          <table className="w-full text-sm stack-md">
            <thead className="text-left">
              <tr className="border-b border-ink-800/70">
                <th className="px-3 py-2 label font-normal">{t('templates.table.label')}</th>
                <th className="px-3 py-2 label font-normal">{t('templates.table.account')}</th>
                <th className="px-3 py-2 label font-normal">{t('templates.table.pageFilter')}</th>
                <th className="px-3 py-2 label font-normal">{t('templates.table.origin')}</th>
                <th className="px-3 py-2 label font-normal whitespace-nowrap">{t('templates.table.updated')}</th>
                <th className="px-3 py-2 label font-normal text-right">{t('templates.table.action')}</th>
              </tr>
            </thead>
            <tbody>
              {templates.map((tpl) => (
                <tr key={tpl.id} className="border-b border-ink-800/40 last:border-0 align-top">
                  <td className="px-3 py-2 text-ink-100 max-w-[18rem]">
                    {editing?.id === tpl.id ? (
                      <input
                        autoFocus
                        aria-label={t('templates.renameInputLabel')}
                        className="w-full rounded-md border border-ink-700 bg-ink-900/60 px-2 py-1 text-sm text-ink-100 focus:border-sage-600 focus:outline-hidden disabled:opacity-40"
                        value={editing.draft}
                        disabled={renameMut.isPending}
                        onChange={(e) => setEditing({ id: tpl.id, draft: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(tpl);
                          if (e.key === 'Escape') {
                            renameCancelled.current = true;
                            setEditing(null);
                          }
                        }}
                        onBlur={() => {
                          if (renameCancelled.current) {
                            renameCancelled.current = false;
                            return;
                          }
                          commitRename(tpl);
                        }}
                      />
                    ) : (
                      <div className="truncate" title={tpl.label}>{tpl.label}</div>
                    )}
                    {(tpl.pageAnchor || tpl.otherAnchors.length > 0) && (
                      <div className="mt-1 text-[10px] text-ink-500 font-mono leading-relaxed">
                        {tpl.pageAnchor && (
                          <div title={t('templates.matchTooltip')}>
                            <span className="text-ink-600">{t('templates.matchLabel')}</span>
                            <span className="text-ink-300">{tpl.pageAnchor}</span>
                          </div>
                        )}
                        {tpl.otherAnchors.length > 0 && (
                          <div title={t('templates.cutTooltip')}>
                            <span className="text-ink-600">{t('templates.cutLabel')}</span>
                            <span className="text-ink-300">{tpl.otherAnchors.join(' · ')}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-ink-300">
                    {tpl.accountId !== null ? getAccountName(accounts, tpl.accountId) : '—'}
                  </td>
                  <td className="px-3 py-2">
                    {tpl.hasPageAnchor ? (
                      <span className="text-xs text-sage-300" title={t('templates.byContentTitle')}>
                        {t('templates.byContent')}
                      </span>
                    ) : (
                      <span className="text-xs text-clay-300" title={t('templates.byPageNumberTitle')}>
                        {t('templates.byPageNumber')}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-ink-400 text-xs">
                    {tpl.source === 'interactive' ? t('templates.originInteractive') : t('templates.originHeuristic')}
                  </td>
                  <td className="px-3 py-2 text-ink-400 font-mono text-xs whitespace-nowrap">
                    {shortIsoDate(tpl.updatedAt)}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button
                      className="text-xs text-sage-300 hover:text-sage-200 border border-sage-800/60 hover:border-sage-700 rounded-md px-2 py-1 transition disabled:opacity-40 mr-2"
                      disabled={editMut.isPending || tpl.accountId === null}
                      title={tpl.accountId === null ? t('templates.modifyNoAccount') : t('templates.modifyTitle')}
                      onClick={() => pickEditFile(tpl)}
                    >
                      {editMut.isPending && editTarget?.id === tpl.id ? t('templates.modifyLoading') : t('templates.modify')}
                    </button>
                    <button
                      className="text-xs text-ink-300 hover:text-ink-100 border border-ink-700/60 hover:border-ink-600 rounded-md px-2 py-1 transition disabled:opacity-40 mr-2"
                      disabled={renameMut.isPending}
                      onClick={() => {
                        renameCancelled.current = false;
                        setRenameError(null);
                        setEditing({ id: tpl.id, draft: tpl.label });
                      }}
                    >
                      {t('templates.rename')}
                    </button>
                    <button
                      className="text-xs text-clay-300 hover:text-clay-200 border border-clay-800/60 hover:border-clay-700 rounded-md px-2 py-1 transition disabled:opacity-40"
                      disabled={deleteMut.isPending}
                      onClick={() => { setPending(tpl); setDeleteError(null); }}
                    >
                      {t('delete', { ns: 'common' })}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editDraft && (
        <PdfTemplateBuilder
          needsTemplate={editDraft}
          onClose={closeEditor}
          onImported={closeEditor}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['pdf-templates'] });
            closeEditor();
          }}
        />
      )}

      <ConfirmDialog
        open={!!pending}
        title={t('templates.deleteDialog.title')}
        description={
          pending ? (
            <>
              {t('templates.deleteDialog.descriptionPrefix')} <span className="display-italic">{pending.label}</span>{' '}
              {t('templates.deleteDialog.descriptionSuffix')}
            </>
          ) : null
        }
        confirmLabel={t('delete', { ns: 'common' })}
        destructive
        busy={deleteMut.isPending}
        error={deleteError}
        onConfirm={() => { if (pending) deleteMut.mutate(pending.id); }}
        onCancel={() => { setPending(null); setDeleteError(null); }}
      />
    </section>
  );
}

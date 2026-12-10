import type { ComponentProps } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UploadForm } from '../UploadForm';
import type { Account } from '../../../api/types';
import { pinLocale } from '../../../test/i18n';

// UploadForm renders French strings by default (the app's current UI
// language). Preload the 'imports' namespace for both locales so
// `useTranslation` never suspends mid-render, then pin the active language
// to French so the existing French-literal assertions below keep matching
// real rendered text.
pinLocale('imports');

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn(), apiUpload: vi.fn() };
});
import { apiUpload } from '../../../api/client';
const uploadMock = vi.mocked(apiUpload);

vi.mock('../../../api/pdf-templates', async () => {
  const actual = await vi.importActual<typeof import('../../../api/pdf-templates')>('../../../api/pdf-templates');
  return { ...actual, submitPdf: vi.fn(), submitPhoto: vi.fn() };
});
import { submitPdf, submitPhoto } from '../../../api/pdf-templates';
import type { PdfImportNeedsTemplate } from '../../../api/pdf-templates';
const submitPdfMock = vi.mocked(submitPdf);
const submitPhotoMock = vi.mocked(submitPhoto);

vi.mock('../../../api/imports', () => ({ previewImport: vi.fn(), commitImport: vi.fn() }));
import { previewImport, commitImport } from '../../../api/imports';
const previewMock = vi.mocked(previewImport);
const commitMock = vi.mocked(commitImport);

const accs: Account[] = [
  { id: 1, name: 'Compte', type: 'checking', currency: 'EUR',
    openingBalance: '0', openingDate: '2025-01-01' },
];

function renderForm(overrides: Partial<ComponentProps<typeof UploadForm>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = {
    accounts: accs,
    onPdfNeedsTemplate: vi.fn(),
    onPdfImported: vi.fn(),
    onOfxCsvSuccess: vi.fn(),
    onFileSelected: vi.fn(),
    ...overrides,
  };
  return {
    ...render(
      <QueryClientProvider client={client}>
        <UploadForm {...props} />
      </QueryClientProvider>,
    ),
    props,
  };
}

// The file input and account select render a plain <label> sibling with no
// htmlFor/id association, so getByLabelText cannot find them (same
// limitation documented in Imports.test.tsx / AccountForm.test.tsx).
function fieldFor(labelText: string | RegExp): HTMLElement {
  const label = screen.getByText(labelText, { selector: 'label' });
  const control = label.parentElement?.querySelector('input, select, textarea');
  if (!control) throw new Error(`no control near label ${String(labelText)}`);
  return control as HTMLElement;
}

beforeEach(() => {
  uploadMock.mockReset();
  submitPdfMock.mockReset();
  submitPhotoMock.mockReset();
  previewMock.mockReset();
  commitMock.mockReset();
});

describe('UploadForm', () => {
  it('renders file input + account select + submit button', () => {
    renderForm();
    expect(fieldFor(/^Fichier/)).toBeInTheDocument();
    expect(fieldFor(/^Compte$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Importer' })).toBeInTheDocument();
  });

  it('CSV single-file submit opens the preview modal, then Importer inside the modal fires commitImport', async () => {
    previewMock.mockResolvedValue({
      filename: 'new.csv', format: 'csv', accountId: 1, totalRows: 1,
      newRows: [{ date: '2026-06-15', amount: '-10.00', rawLabel: 'A', memo: null }],
      duplicateRows: [],
      fuzzyDuplicateRows: [],
    });
    commitMock.mockResolvedValue({
      filename: 'new.csv', insertedCount: 5, dedupSkipped: 1, userSkipped: 0, totalLines: 6,
    });
    const user = userEvent.setup();
    const { props } = renderForm();

    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    const file = new File(['date;label;amount\n2026-06-15;A;-10'], 'new.csv', { type: 'text/csv' });
    await user.upload(fileInput, file);
    await user.selectOptions(fieldFor(/^Compte$/), '1');
    await user.click(screen.getByRole('button', { name: 'Importer' }));

    // Preview endpoint fires first; commit has NOT happened yet.
    await waitFor(() => expect(previewMock).toHaveBeenCalledTimes(1));
    expect(commitMock).not.toHaveBeenCalled();

    // Click the modal's Importer (second one on screen).
    const modalImporter = screen.getAllByRole('button', { name: /^(Importer|Import…)$/ })
      .find((b) => b.closest('[role="dialog"]'));
    await user.click(modalImporter!);

    await waitFor(() => expect(commitMock).toHaveBeenCalledWith(file, { accountId: 1, skipParsedIndices: [] }));
    expect(props.onOfxCsvSuccess).toHaveBeenCalledWith({
      filename: 'new.csv',
      inserted: 5,
      skipped: 1,
      userSkipped: 0,
      total: 6,
    });
  });

  it('clicking Annuler in the preview modal closes it and does not call apiUpload', async () => {
    previewMock.mockResolvedValue({
      filename: 'p.csv', format: 'csv', accountId: 1, totalRows: 1,
      newRows: [{ date: '2026-06-15', amount: '-1.00', rawLabel: 'X', memo: null }],
      duplicateRows: [],
      fuzzyDuplicateRows: [],
    });
    const user = userEvent.setup();
    renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    await user.upload(fileInput, new File(['x'], 'p.csv', { type: 'text/csv' }));
    await user.selectOptions(fieldFor(/^Compte$/), '1');
    await user.click(screen.getByRole('button', { name: 'Importer' }));
    await screen.findByRole('dialog', { name: /Prévisualiser/ });
    const modalCancel = screen.getAllByRole('button', { name: 'Annuler' })
      .find((b) => b.closest('[role="dialog"]'));
    await user.click(modalCancel!);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Prévisualiser/ })).not.toBeInTheDocument());
    expect(commitMock).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it('PDF single-file submit skips the preview modal (goes straight to submitPdf)', async () => {
    submitPdfMock.mockResolvedValue({
      kind: 'imported',
      result: { fileImportId: 1, insertedCount: 1, dedupSkipped: 0, totalLines: 1 },
      skippedRows: [],
    });
    const user = userEvent.setup();
    renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    await user.upload(fileInput, new File(['%PDF'], 'x.pdf', { type: 'application/pdf' }));
    await user.selectOptions(fieldFor(/^Compte$/), '1');
    await user.click(screen.getByRole('button', { name: 'Importer' }));
    await waitFor(() => expect(submitPdfMock).toHaveBeenCalledTimes(1));
    expect(previewMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: /Prévisualiser/ })).not.toBeInTheDocument();
  });

  it('multi-file batch skips the preview modal (imports directly)', async () => {
    uploadMock.mockResolvedValue({ filename: 'a.csv', insertedCount: 1, dedupSkipped: 0, totalLines: 1 });
    const user = userEvent.setup();
    renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    await user.upload(fileInput, [
      new File(['x'], 'a.csv', { type: 'text/csv' }),
      new File(['x'], 'b.csv', { type: 'text/csv' }),
    ]);
    await user.click(screen.getByRole('button', { name: /Importer 2 fichiers/ }));
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(2));
    expect(previewMock).not.toHaveBeenCalled();
  });

  it('PDF needs_template response fires onPdfNeedsTemplate', async () => {
    const response = {
      kind: 'needs_template' as const,
      draftId: 42,
      fingerprint: 'x',
      pages: [],
      textItems: [],
      suggestedZones: null,
      reason: 'low_confidence' as const,
      sourceKind: 'pdf' as const,
      ocrStatus: 'not_needed' as const,
      ocrTotal: 0,
    };
    submitPdfMock.mockResolvedValue(response);
    const user = userEvent.setup();
    const { props } = renderForm();

    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    const file = new File([Uint8Array.from([0x25, 0x50, 0x44, 0x46])], 'a.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, file);
    await user.selectOptions(fieldFor(/^Compte$/), '1');
    await user.click(screen.getByRole('button', { name: 'Importer' }));

    await waitFor(() => expect(submitPdfMock).toHaveBeenCalledWith(file, 1));
    expect(props.onPdfNeedsTemplate).toHaveBeenCalledWith(response);
  });

  it('submit is disabled when no file is picked', () => {
    renderForm();
    expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled();
  });

  it('rejects a PDF submit when no account is selected', async () => {
    const user = userEvent.setup();
    const { props } = renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    const file = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, file);
    // Leave account empty (the "—" placeholder).
    await user.click(screen.getByRole('button', { name: 'Importer' }));

    // Neither submitPdf nor apiUpload should fire.
    expect(submitPdfMock).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
    // Error banner surfaces the account-required message.
    expect(await screen.findByText(/veuillez sélectionner un compte/i)).toBeInTheDocument();
    // Callbacks that indicate success mustn't have fired.
    expect(props.onPdfNeedsTemplate).not.toHaveBeenCalled();
    expect(props.onPdfImported).not.toHaveBeenCalled();
  });

  it('PDF imported response fires onPdfImported', async () => {
    const response = {
      kind: 'imported' as const,
      result: { fileImportId: 7, insertedCount: 4, dedupSkipped: 1, totalLines: 5 },
      skippedRows: [],
    };
    submitPdfMock.mockResolvedValue(response);
    const user = userEvent.setup();
    const { props } = renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    const file = new File(['%PDF'], 'b.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, file);
    await user.selectOptions(fieldFor(/^Compte$/), '1');
    await user.click(screen.getByRole('button', { name: 'Importer' }));

    await waitFor(() => expect(props.onPdfImported).toHaveBeenCalledWith(response));
  });

  it('OFX/CSV error from preview surfaces the ApiError message in the banner', async () => {
    const { ApiError } = await import('../../../api/client');
    previewMock.mockRejectedValue(new ApiError('doublon détecté', 409, null));
    const user = userEvent.setup();
    const { props } = renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    const file = new File(['x'], 'x.csv', { type: 'text/csv' });
    await user.upload(fileInput, file);
    await user.selectOptions(fieldFor(/^Compte$/), '1');
    await user.click(screen.getByRole('button', { name: 'Importer' }));

    expect(await screen.findByText(/doublon détecté/i)).toBeInTheDocument();
    expect(props.onOfxCsvSuccess).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it('picking a file calls onFileSelected so the parent can clear stale banners', async () => {
    const user = userEvent.setup();
    const { props } = renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    await user.upload(fileInput, new File(['x'], 'x.csv', { type: 'text/csv' }));
    expect(props.onFileSelected).toHaveBeenCalled();
  });

  it('multi-file batch: label reads "Importer N fichiers" and drives sequential apiUpload calls', async () => {
    uploadMock.mockResolvedValue({ filename: 'x', insertedCount: 1, dedupSkipped: 0, totalLines: 1 });
    const user = userEvent.setup();
    renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    const f1 = new File(['a'], 'a.csv', { type: 'text/csv' });
    const f2 = new File(['b'], 'b.csv', { type: 'text/csv' });
    await user.upload(fileInput, [f1, f2]);
    // Label now advertises the count.
    expect(await screen.findByRole('button', { name: /importer 2 fichiers/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /importer 2 fichiers/i }));
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(2));
    // Batch summary card shows up with a "Fermer" button — its presence
    // proves the batch.done state rendered.
    expect(await screen.findByRole('button', { name: /^fermer$/i })).toBeInTheDocument();
  });

  it('drops files with unsupported extensions from the batch (e.g. .DS_Store)', async () => {
    const user = userEvent.setup();
    renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    const junk = new File([''], '.DS_Store', { type: 'application/octet-stream' });
    const good = new File(['x'], 'x.csv', { type: 'text/csv' });
    await user.upload(fileInput, [junk, good]);
    // Only 1 file survives → single-file mode → submit label stays "Importer".
    expect(screen.getByRole('button', { name: 'Importer' })).toBeInTheDocument();
  });

  it('accepts files dropped onto the drop zone', async () => {
    renderForm();
    const zone = screen.getByTestId('upload-drop-zone');
    const file = new File(['x'], 'dropped.csv', { type: 'text/csv' });
    const dataTransfer = {
      files: [file] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      types: ['Files'],
    };
    fireEvent.drop(zone, { dataTransfer });
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: /^Importer$/ });
      expect(btn).not.toBeDisabled();
    });
  });

  it('filters out unsupported extensions from a drop', async () => {
    renderForm();
    const zone = screen.getByTestId('upload-drop-zone');
    const junk = new File(['x'], '.DS_Store', { type: '' });
    const good = new File(['x'], 'ok.csv', { type: 'text/csv' });
    const dataTransfer = {
      files: [junk, good] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      types: ['Files'],
    };
    fireEvent.drop(zone, { dataTransfer });
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: /^Importer$/ });
      expect(btn).not.toBeDisabled();
    });
    expect(screen.queryByText(/2 fichiers sélectionnés/)).not.toBeInTheDocument();
  });

  it('retry from the batch summary re-runs apiUpload for a failed CSV and removes the error row on success', async () => {
    uploadMock.mockImplementationOnce(async () => ({ filename: 'a.csv', insertedCount: 1, dedupSkipped: 0, totalLines: 1 }));
    uploadMock.mockImplementationOnce(async () => { throw new Error('boom'); });
    const user = userEvent.setup();
    renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    await user.upload(fileInput, [
      new File(['x'], 'a.csv', { type: 'text/csv' }),
      new File(['x'], 'b.csv', { type: 'text/csv' }),
    ]);
    await user.click(screen.getByRole('button', { name: /Importer 2 fichiers/ }));

    await waitFor(() => expect(screen.getByText(/1 en erreur/)).toBeInTheDocument());
    await user.click(screen.getByText(/1 en erreur/));

    uploadMock.mockResolvedValueOnce({ filename: 'b.csv', insertedCount: 3, dedupSkipped: 0, totalLines: 3 });
    await user.click(screen.getByRole('button', { name: /Réessayer b\.csv/ }));

    await waitFor(() => expect(screen.queryByText(/1 en erreur/)).not.toBeInTheDocument());
  });

  it('retry that fails again updates the error message in place', async () => {
    uploadMock.mockImplementationOnce(async () => ({ filename: 'a.csv', insertedCount: 1, dedupSkipped: 0, totalLines: 1 }));
    uploadMock.mockImplementationOnce(async () => { throw new Error('first'); });
    const user = userEvent.setup();
    renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    await user.upload(fileInput, [
      new File(['x'], 'a.csv', { type: 'text/csv' }),
      new File(['x'], 'b.csv', { type: 'text/csv' }),
    ]);
    await user.click(screen.getByRole('button', { name: /Importer 2 fichiers/ }));
    await waitFor(() => expect(screen.getByText(/1 en erreur/)).toBeInTheDocument());
    await user.click(screen.getByText(/1 en erreur/));

    uploadMock.mockRejectedValueOnce(new Error('second'));
    await user.click(screen.getByRole('button', { name: /Réessayer b\.csv/ }));

    await waitFor(() => expect(screen.getByText(/second/)).toBeInTheDocument());
    expect(screen.getAllByText(/1 en erreur/)).toHaveLength(1);
  });

  it('"Réessayer tout" retries every failed file', async () => {
    uploadMock.mockRejectedValueOnce(new Error('e1'));
    uploadMock.mockRejectedValueOnce(new Error('e2'));
    const user = userEvent.setup();
    renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    await user.upload(fileInput, [
      new File(['x'], 'a.csv', { type: 'text/csv' }),
      new File(['x'], 'b.csv', { type: 'text/csv' }),
    ]);
    await user.click(screen.getByRole('button', { name: /Importer 2 fichiers/ }));
    await waitFor(() => expect(screen.getByText(/2 en erreur/)).toBeInTheDocument());
    await user.click(screen.getByText(/2 en erreur/));

    uploadMock.mockResolvedValueOnce({ filename: 'a.csv', insertedCount: 1, dedupSkipped: 0, totalLines: 1 });
    uploadMock.mockResolvedValueOnce({ filename: 'b.csv', insertedCount: 1, dedupSkipped: 0, totalLines: 1 });
    await user.click(screen.getByRole('button', { name: 'Réessayer tout' }));

    await waitFor(() => expect(screen.queryByText(/en erreur/)).not.toBeInTheDocument());
  });

  it('routes a JPEG upload from the single file input to /api/imports/photo', async () => {
    const response = {
      kind: 'needs_template' as const,
      draftId: 5,
      fingerprint: '',
      pages: [],
      textItems: [],
      suggestedZones: null,
      reason: 'no_text_layer' as const,
      sourceKind: 'photo' as const,
      ocrStatus: 'pending' as const,
      ocrTotal: 1,
    };
    submitPhotoMock.mockResolvedValue(response);
    const user = userEvent.setup();
    const { props } = renderForm();

    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'st.jpg', { type: 'image/jpeg' });
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    await user.upload(fileInput, jpeg);
    await user.selectOptions(fieldFor(/^Compte$/), '1');
    await user.click(screen.getByRole('button', { name: 'Importer' }));

    await waitFor(() => expect(submitPhotoMock).toHaveBeenCalledWith(jpeg, 1));
    expect(props.onPdfNeedsTemplate).toHaveBeenCalledWith(response);
    // apiUpload / submitPdf must not fire on the image path.
    expect(uploadMock).not.toHaveBeenCalled();
    expect(submitPdfMock).not.toHaveBeenCalled();
  });

  it('PDF without a text layer opens the wizard on the OCR draft, never the photo endpoint', async () => {
    // The backend OCRs the scanned PDF's pages inside this draft itself.
    const ocrDraft: PdfImportNeedsTemplate = {
      kind: 'needs_template',
      draftId: 9,
      fingerprint: 'f',
      pages: [],
      textItems: [],
      suggestedZones: null,
      reason: 'no_text_layer',
      sourceKind: 'pdf',
      ocrStatus: 'pending',
      ocrTotal: 1,
    };
    submitPdfMock.mockResolvedValue(ocrDraft);

    const user = userEvent.setup();
    const { props } = renderForm();
    const fileInput = fieldFor(/^Fichier/) as HTMLInputElement;
    const scanned = new File(['%PDF-scan'], 'scan.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, scanned);
    await user.selectOptions(fieldFor(/^Compte$/), '1');
    await user.click(screen.getByRole('button', { name: 'Importer' }));

    await waitFor(() => expect(submitPdfMock).toHaveBeenCalledWith(scanned, 1));
    await waitFor(() => expect(props.onPdfNeedsTemplate).toHaveBeenCalledWith(ocrDraft));
    // The photo endpoint rejects PDF bytes ("format d'image non supporté").
    expect(submitPhotoMock).not.toHaveBeenCalled();
    expect(props.onPdfImported).not.toHaveBeenCalled();
  });
});

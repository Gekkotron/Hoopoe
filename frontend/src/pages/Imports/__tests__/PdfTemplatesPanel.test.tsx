import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PdfTemplatesPanel } from '../PdfTemplatesPanel';
import { pinLocale } from '../../../test/i18n';

// PdfTemplatesPanel renders French strings by default (the app's current UI
// language). Preload the 'imports'/'common' namespaces for both locales so
// `useTranslation` never suspends mid-render, then pin the active language
// to French so the existing French-literal assertions below keep matching
// real rendered text.
pinLocale('imports');

vi.mock('../../../api/pdf-templates', () => ({
  listPdfTemplates: vi.fn(),
  deletePdfTemplate: vi.fn(),
  renamePdfTemplate: vi.fn(),
  startTemplateEdit: vi.fn(),
}));
// The wizard has its own suite; here we only check the panel wires it up.
vi.mock('../../../components/PdfTemplateBuilder/index', () => ({
  PdfTemplateBuilder: (p: { needsTemplate: { templateLabel?: string }; onSaved?: () => void; onClose: () => void }) => (
    <div data-testid="builder">
      editing {p.needsTemplate.templateLabel}
      <button onClick={p.onSaved}>fake-save</button>
      <button onClick={p.onClose}>fake-close</button>
    </div>
  ),
}));
vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn() };
});

import { listPdfTemplates, deletePdfTemplate, renamePdfTemplate, startTemplateEdit } from '../../../api/pdf-templates';
import { api } from '../../../api/client';
const listMock = vi.mocked(listPdfTemplates);
const deleteMock = vi.mocked(deletePdfTemplate);
const renameMock = vi.mocked(renamePdfTemplate);
const editMock = vi.mocked(startTemplateEdit);
const apiMock = vi.mocked(api);

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><PdfTemplatesPanel /></QueryClientProvider>);
}

const account = (id: number, name: string) => ({
  id, name, type: 'checking', currency: 'EUR',
  openingBalance: '0', openingDate: '2025-01-01',
  currentBalance: '0', availableBalance: '0',
  transactionCount: 0, countedTransactionCount: 0,
});

beforeEach(() => {
  listMock.mockReset();
  deleteMock.mockReset();
  renameMock.mockReset();
  editMock.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation(async (path: string) => {
    if (path === '/api/accounts') return { accounts: [account(1, 'Compte courant'), account(2, 'Livret A')] };
    throw new Error(`unexpected: ${path}`);
  });
});

describe('PdfTemplatesPanel', () => {
  it('shows the empty state when no templates exist', async () => {
    listMock.mockResolvedValueOnce([]);
    renderPanel();
    expect(await screen.findByText(/aucun template enregistré/i)).toBeInTheDocument();
  });

  it('lists templates with their account name and filter mode', async () => {
    listMock.mockResolvedValueOnce([
      {
        id: 10, fingerprint: 'abc', accountId: 1, label: 'BNP relevé mensuel',
        source: 'interactive', hasPageAnchor: true,
        pageAnchor: 'compte courant n° 12345', otherAnchors: [],
        createdAt: '2026-06-01T09:00:00Z', updatedAt: '2026-06-15T09:00:00Z',
      },
      {
        id: 11, fingerprint: 'def', accountId: 2, label: 'Livret A relevé annuel',
        source: 'heuristic', hasPageAnchor: false,
        pageAnchor: null, otherAnchors: [],
        createdAt: '2026-01-01T09:00:00Z', updatedAt: '2026-01-01T09:00:00Z',
      },
    ]);
    renderPanel();
    expect(await screen.findByText('BNP relevé mensuel')).toBeInTheDocument();
    expect(screen.getByText('Livret A relevé annuel')).toBeInTheDocument();
    expect(screen.getByText('Compte courant')).toBeInTheDocument();
    expect(screen.getByText('Livret A')).toBeInTheDocument();
    // Badge text is exactly "Par contenu" / "Par numéro (ancien)" — anchor
    // the regex to avoid colliding with the warning banner copy that also
    // mentions "par contenu" / "par numéros".
    expect(screen.getByText(/^par contenu$/i)).toBeInTheDocument();
    expect(screen.getByText(/^par numéro \(ancien\)$/i)).toBeInTheDocument();
  });

  it('surfaces a warning banner when at least one template still uses absolute-index filtering', async () => {
    listMock.mockResolvedValueOnce([
      {
        id: 11, fingerprint: 'def', accountId: 2, label: 'legacy',
        source: 'heuristic', hasPageAnchor: false,
        pageAnchor: null, otherAnchors: [],
        createdAt: '2026-01-01T09:00:00Z', updatedAt: '2026-01-01T09:00:00Z',
      },
    ]);
    renderPanel();
    expect(await screen.findByText(/utilise le filtrage par numéros de page absolus/i)).toBeInTheDocument();
  });

  it('deletes a template after confirming', async () => {
    listMock.mockResolvedValueOnce([
      {
        id: 10, fingerprint: 'abc', accountId: 1, label: 'BNP',
        source: 'interactive', hasPageAnchor: true,
        pageAnchor: 'compte courant n° 12345', otherAnchors: [],
        createdAt: '2026-06-01T09:00:00Z', updatedAt: '2026-06-15T09:00:00Z',
      },
    ]);
    // After delete, the query invalidates and refetches — return an empty list.
    listMock.mockResolvedValueOnce([]);
    deleteMock.mockResolvedValueOnce(undefined);

    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('BNP');
    await user.click(screen.getByRole('button', { name: /^supprimer$/i }));
    // ConfirmDialog opens with its own "Supprimer" button.
    const confirmBtn = await screen.findAllByRole('button', { name: /^supprimer$/i });
    // Two buttons now: the row one AND the confirm one. Click the last (the dialog's).
    await user.click(confirmBtn[confirmBtn.length - 1]!);
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith(10));
  });

  const bnpTemplate = {
    id: 10, fingerprint: 'abc', accountId: 1, label: 'BNP',
    source: 'interactive' as const, hasPageAnchor: true,
    pageAnchor: 'compte courant n° 12345', otherAnchors: [],
    createdAt: '2026-06-01T09:00:00Z', updatedAt: '2026-06-15T09:00:00Z',
  };

  it('renames a template inline when pressing Enter', async () => {
    listMock.mockResolvedValueOnce([bnpTemplate]);
    // After rename, the query invalidates and refetches with the new label.
    listMock.mockResolvedValueOnce([{ ...bnpTemplate, label: 'BNP 2026' }]);
    renameMock.mockResolvedValueOnce(undefined);

    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('BNP');
    await user.click(screen.getByRole('button', { name: /^renommer$/i }));
    const input = screen.getByRole('textbox', { name: /nouveau nom/i });
    expect(input).toHaveValue('BNP');
    await user.clear(input);
    await user.type(input, 'BNP 2026{Enter}');
    await waitFor(() => expect(renameMock).toHaveBeenCalledWith(10, 'BNP 2026'));
    expect(await screen.findByText('BNP 2026')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /nouveau nom/i })).not.toBeInTheDocument();
  });

  it('cancels an inline rename with Escape without calling the API', async () => {
    listMock.mockResolvedValueOnce([bnpTemplate]);

    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('BNP');
    await user.click(screen.getByRole('button', { name: /^renommer$/i }));
    const input = screen.getByRole('textbox', { name: /nouveau nom/i });
    await user.clear(input);
    await user.type(input, 'autre nom{Escape}');
    expect(renameMock).not.toHaveBeenCalled();
    expect(screen.getByText('BNP')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /nouveau nom/i })).not.toBeInTheDocument();
  });

  describe('Modify', () => {
    const tpl = {
      id: 10, fingerprint: 'abc', accountId: 1, label: 'BNP relevé mensuel',
      source: 'interactive' as const, hasPageAnchor: true,
      pageAnchor: null, otherAnchors: [],
      createdAt: '2026-06-01T09:00:00Z', updatedAt: '2026-06-15T09:00:00Z',
    };

    it('uploads the picked statement, opens the wizard, and refreshes on save', async () => {
      listMock.mockResolvedValue([tpl]);
      editMock.mockResolvedValueOnce({ draftId: 5, templateId: 10, templateLabel: 'BNP relevé mensuel' } as never);
      const user = userEvent.setup();
      renderPanel();
      await user.click(await screen.findByRole('button', { name: /^modifier$/i }));
      const file = new File(['%PDF-1.4'], 'releve.pdf', { type: 'application/pdf' });
      await user.upload(screen.getByTestId('template-edit-file'), file);
      await waitFor(() => expect(editMock).toHaveBeenCalledWith(10, file));
      expect(await screen.findByTestId('builder')).toHaveTextContent('editing BNP relevé mensuel');
      const listCalls = listMock.mock.calls.length;
      await user.click(screen.getByRole('button', { name: 'fake-save' }));
      expect(screen.queryByTestId('builder')).not.toBeInTheDocument();
      await waitFor(() => expect(listMock.mock.calls.length).toBeGreaterThan(listCalls));
    });

    it('shows the error when the statement cannot be opened', async () => {
      listMock.mockResolvedValue([tpl]);
      editMock.mockRejectedValueOnce(new Error('edit draft failed'));
      const user = userEvent.setup();
      renderPanel();
      await user.click(await screen.findByRole('button', { name: /^modifier$/i }));
      await user.upload(screen.getByTestId('template-edit-file'), new File(['x'], 'r.pdf', { type: 'application/pdf' }));
      expect(await screen.findByText(/edit draft failed/)).toBeInTheDocument();
      expect(screen.queryByTestId('builder')).not.toBeInTheDocument();
    });

    it('disables Modify for a template without an account', async () => {
      listMock.mockResolvedValue([{ ...tpl, accountId: null }]);
      renderPanel();
      expect(await screen.findByRole('button', { name: /^modifier$/i })).toBeDisabled();
    });
  });
});

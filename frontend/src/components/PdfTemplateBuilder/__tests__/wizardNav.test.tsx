import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { PdfTemplateBuilder } from '../index';
import type { PdfImportNeedsTemplate, TemplateZones } from '../../../api/pdf-templates';
import { pinLocale } from '../../../test/i18n';

pinLocale('pdf-template', 'imports');

vi.mock('../ZoneCanvas', () => ({
  ZoneCanvas: (props: ComponentProps<typeof ZoneCanvasType>) => (
    <button
      type="button"
      data-testid={`paint-${props.paintLabel ?? 'zone'}`}
      data-png={props.pngBase64}
      data-rect={props.rect ? 'drawn' : 'empty'}
      onClick={() => props.onChange({ x: 10, y: 10, w: 100, h: 20 })}
    >
      paint {props.paintLabel ?? 'zone'}
    </button>
  ),
}));

vi.mock('../../../api/pdf-templates', async () => {
  const actual = await vi.importActual<typeof import('../../../api/pdf-templates')>('../../../api/pdf-templates');
  return { ...actual, saveTemplateZones: vi.fn(), previewZones: vi.fn() };
});
import { saveTemplateZones } from '../../../api/pdf-templates';
import type { ComponentProps } from 'react';
import type { ZoneCanvas as ZoneCanvasType } from '../ZoneCanvas';
const saveMock = vi.mocked(saveTemplateZones);

const page = (i: number) => ({ pageIndex: i, pngBase64: `PNG${i}`, widthPt: 595, heightPt: 842 });
const base = (pages: ReturnType<typeof page>[]): PdfImportNeedsTemplate => ({
  kind: 'needs_template', draftId: 7, fingerprint: 'fp', pages, textItems: [],
  suggestedZones: null, reason: 'low_confidence', sourceKind: 'pdf', ocrStatus: 'not_needed', ocrTotal: 0,
});
const onePage = base([page(0)]);
const twoPages = base([page(0), page(1)]);

const next = () => screen.getByRole('button', { name: /suivant/i });
const prev = () => screen.getByRole('button', { name: /précédent/i });
const stepBtn = (re: RegExp) => screen.getByRole('button', { name: re });

function renderIt(nt: PdfImportNeedsTemplate, extra: Partial<ComponentProps<typeof PdfTemplateBuilder>> = {}) {
  const onClose = vi.fn();
  render(<PdfTemplateBuilder needsTemplate={nt} onClose={onClose} onImported={vi.fn()} {...extra} />);
  return onClose;
}

describe('PdfTemplateBuilder — navigation', () => {
  beforeEach(() => saveMock.mockReset());
  afterEach(() => cleanup());

  it('shows Cancel on step 1 and calls onClose', () => {
    const onClose = renderIt(onePage);
    expect(screen.queryByRole('button', { name: /précédent/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /annuler/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it('is a dialog named by its title, and Escape closes it', () => {
    const onClose = renderIt(onePage);
    expect(screen.getByRole('dialog', { name: /./ })).toHaveFocus();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Previous clears the rect of the step it lands on', () => {
    renderIt(onePage);
    fireEvent.click(next()); // table
    fireEvent.click(screen.getByTestId('paint-zone'));
    fireEvent.click(next()); // date
    fireEvent.click(screen.getByTestId('paint-Date')); // -> description
    expect(screen.getByRole('heading', { name: /Libellé/ })).toBeInTheDocument();
    fireEvent.click(prev()); // back on date, cleared
    expect(screen.getByRole('heading', { name: /colonne Date/ })).toBeInTheDocument();
    expect(screen.getByText(/pas encore tracé/i)).toBeInTheDocument();
    expect(next()).toBeDisabled();
    expect(screen.getByTestId('paint-Date')).toHaveAttribute('data-rect', 'empty');
  });

  it('stepper gates steps by completeness and clicking does not clear', () => {
    renderIt(onePage);
    expect(stepBtn(/Tableau/)).not.toBeDisabled();
    expect(stepBtn(/Date/)).toBeDisabled();
    fireEvent.click(next());
    fireEvent.click(screen.getByTestId('paint-zone'));
    expect(stepBtn(/Date/)).not.toBeDisabled();
    expect(stepBtn(/Tableau/)).toHaveAttribute('aria-current', 'step');
    fireEvent.click(stepBtn(/Date/));
    fireEvent.click(screen.getByTestId('paint-Date'));
    fireEvent.click(stepBtn(/Date/));
    expect(screen.getByTestId('paint-Date')).toHaveAttribute('data-rect', 'drawn');
  });

  it('single-page PDFs skip the pages step', () => {
    renderIt(onePage);
    expect(screen.queryByRole('button', { name: /Pages/ })).toBeNull();
    expect(screen.getByText(/Étape 1 sur 5/)).toBeInTheDocument();
  });
});

describe('PdfTemplateBuilder — pages step', () => {
  afterEach(() => cleanup());

  it('renders thumbnails; ignoring page 1 makes later canvases use page 2', () => {
    renderIt(twoPages);
    expect(screen.getByText(/Étape 1 sur 6/)).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /Page 1/ }));
    expect(screen.getByText('Ignorée')).toBeInTheDocument();
    fireEvent.click(next()); // header
    expect(screen.getByTestId('paint-zone')).toHaveAttribute('data-png', 'PNG1');
  });

  it('keeps Next disabled with zero pages selected', () => {
    renderIt(twoPages);
    fireEvent.click(screen.getByRole('button', { name: /Page 1/ }));
    fireEvent.click(screen.getByRole('button', { name: /Page 2/ }));
    expect(next()).toBeDisabled();
  });

  it('clears drawn rects when the first kept page changes', () => {
    renderIt(twoPages);
    fireEvent.click(next()); // header
    fireEvent.click(next()); // table
    fireEvent.click(screen.getByTestId('paint-zone'));
    expect(screen.getByTestId('paint-zone')).toHaveAttribute('data-rect', 'drawn');
    fireEvent.click(stepBtn(/Pages/));
    fireEvent.click(screen.getByRole('button', { name: /Page 1/ }));
    fireEvent.click(stepBtn(/Tableau/));
    expect(screen.getByTestId('paint-zone')).toHaveAttribute('data-rect', 'empty');
  });
});

describe('PdfTemplateBuilder — edit mode', () => {
  afterEach(() => cleanup());

  const zones: TemplateZones = {
    headerZone: { page: 0, x: 0, y: 0, w: 595, h: 100 },
    tableZone: { page: 0, x: 20, y: 200, w: 500, h: 400 },
    tableRepeatsPerPage: true,
    columns: [
      { xStart: 20, xEnd: 80, role: 'date' },
      { xStart: 90, xEnd: 300, role: 'description' },
      { xStart: 310, xEnd: 400, role: 'debit' },
      { xStart: 410, xEnd: 500, role: 'credit' },
    ],
    rowsStartY: 200,
  };

  it('prefills columns and saves through saveTemplateZones', async () => {
    saveMock.mockResolvedValue({ templateId: 5, rowCount: 3, skippedRows: [] });
    const onSaved = vi.fn();
    renderIt({ ...onePage, reason: 'template_edit', templateId: 5, templateLabel: 'BNP', suggestedZones: zones }, { onSaved });
    expect(screen.getByRole('heading', { name: /Modifier le template/i })).toBeInTheDocument();
    fireEvent.click(stepBtn(/Montant/)); // all earlier steps complete
    expect(screen.getByTestId('paint-Débit')).toHaveAttribute('data-rect', 'drawn');
    fireEvent.click(screen.getByRole('button', { name: /enregistrer le template/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveMock).toHaveBeenCalledTimes(1);
    const [tid, did, label, z] = saveMock.mock.calls[0]!;
    expect([tid, did, label]).toEqual([5, 7, 'BNP']);
    expect(z.columns[0]).toEqual({ xStart: 20, xEnd: 80, role: 'date' });
  });
});

describe('PdfTemplateBuilder page fit', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('publishes the scroll area height as --zone-canvas-max-h and tracks resizes', () => {
    let fire: () => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { fire = cb; }
      observe() {}
      disconnect = disconnect;
    });
    const { container, unmount } = render(
      <PdfTemplateBuilder needsTemplate={onePage} onClose={vi.fn()} onImported={vi.fn()} />,
    );
    const area = container.querySelector<HTMLElement>('.overflow-y-auto')!;
    // jsdom has no layout (height 0), so the 320px floor applies.
    expect(area.style.getPropertyValue('--zone-canvas-max-h')).toBe('320px');

    Object.defineProperty(area, 'clientHeight', { configurable: true, value: 900 });
    fire();
    expect(area.style.getPropertyValue('--zone-canvas-max-h')).toBe('900px');

    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type PageRect } from './ZoneCanvas.js';
import {
  submitZones,
  saveTemplateZones,
  previewZones,
  getDraft,
  type PdfImportNeedsTemplate,
  type PdfImportImported,
  type PreviewResult,
  type PdfTextItem,
} from '../../api/pdf-templates.js';
import { errorMessage } from '../../api/errorMessage';
import { type PreviewRow } from './PreviewTable';
import { stepsFor, type AmountMode, type Step } from './constants';
import {
  buildZones,
  buildReferenceRects,
  isReadyToSubmit,
  isAmountReady,
  zonesToRects,
  type Canvas,
  type ColumnLabels,
} from './lib';

export function usePdfTemplateBuilder(
  needsTemplate: PdfImportNeedsTemplate,
  onImported: (r: PdfImportImported) => void,
  onSaved?: () => void,
) {
  const { t } = useTranslation(['pdf-template', 'imports', 'common']);
  const steps = stepsFor(needsTemplate.pages.length);
  const [step, setStep] = useState<Step>(steps[0]!);

  // Edit mode: the template already exists, so every painted rect and setting
  // starts from its stored zones. Outside edit mode only the header/table get
  // a heuristic suggestion and the column rects start empty.
  const isEdit = needsTemplate.templateId != null;
  const prefill =
    isEdit && needsTemplate.suggestedZones ? zonesToRects(needsTemplate.suggestedZones) : null;

  const allPageIndices = needsTemplate.pages.map((p) => p.pageIndex);
  const [selectedPages, setSelectedPages] = useState<number[]>(
    prefill?.selectedPages ?? allPageIndices,
  );
  // Every painted zone lives on the first page the user keeps.
  const firstSelectedIndex = selectedPages.length > 0 ? Math.min(...selectedPages) : undefined;
  const firstPage =
    needsTemplate.pages.find((p) => p.pageIndex === firstSelectedIndex) ?? needsTemplate.pages[0]!;
  const defaultHeaderFor = (pg: { widthPt: number; heightPt: number }): PageRect => ({
    x: 0, y: 0, w: pg.widthPt, h: pg.heightPt * 0.15,
  });
  const initialHeaderRect: PageRect = needsTemplate.suggestedZones?.headerZone
    ? { ...needsTemplate.suggestedZones.headerZone }
    : defaultHeaderFor(firstPage);
  const [headerRect, setHeaderRect] = useState<PageRect>(initialHeaderRect);
  const [tableRect, setTableRect] = useState<PageRect | null>(
    needsTemplate.suggestedZones
      ? { ...needsTemplate.suggestedZones.tableZone }
      : null,
  );
  const [tableRepeats, setTableRepeats] = useState<boolean>(
    needsTemplate.suggestedZones?.tableRepeatsPerPage ?? true,
  );
  // "Pages after the first have a different layout": second table zone.
  const [nextPagesDifferent, setNextPagesDifferentRaw] = useState<boolean>(
    !!prefill?.nextPagesTableRect,
  );
  const [nextPagesTableRect, setNextPagesTableRect] = useState<PageRect | null>(
    prefill?.nextPagesTableRect ?? null,
  );
  function setNextPagesDifferent(v: boolean) {
    setNextPagesDifferentRaw(v);
    if (!v) setNextPagesTableRect(null);
  }
  // Which pages of the PDF belong to *this* import / account. Defaults to every
  // page; the user un-ticks pages that belong to a different account.
  // Optional manual override for the anchor derivation. When null / empty
  // the backend runs its usual heuristics; when set, these are sent verbatim.
  const [pickedAnchor, setPickedAnchor] = useState<string | null>(prefill?.pageAnchor ?? null);
  const [pickedOtherAnchors, setPickedOtherAnchors] = useState<string[]>(
    prefill?.otherAnchors ?? [],
  );
  const [dateCol, setDateCol] = useState<PageRect | null>(prefill?.dateCol ?? null);
  const [descCol, setDescCol] = useState<PageRect | null>(prefill?.descCol ?? null);
  // Two-column Débit / Crédit is the dominant layout for French bank PDFs
  // (BNP, LCL, Société Générale, Crédit Agricole, Banque Postale…). Default
  // to that so most users don't have to flip the radio.
  const [amountMode, setAmountMode] = useState<AmountMode>(prefill?.amountMode ?? 'pair');
  const [signedCol, setSignedCol] = useState<PageRect | null>(prefill?.signedCol ?? null);
  const [debitCol, setDebitCol] = useState<PageRect | null>(prefill?.debitCol ?? null);
  const [creditCol, setCreditCol] = useState<PageRect | null>(prefill?.creditCol ?? null);

  const [label, setLabel] = useState<string>(needsTemplate.templateLabel ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [previewRows, setPreviewRows] = useState<PreviewResult['rows'] | null>(null);
  const [previewSkipped, setPreviewSkipped] = useState<PreviewResult['skippedRows']>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // OCR path: this draft came from a scanned/photo statement, so its
  // text_items are populated asynchronously by a background job. Until that
  // job flips the draft to 'ready', we show a polling progress screen
  // instead of the zone-painting steps.
  const isOcrSource =
    needsTemplate.ocrStatus === 'pending' || needsTemplate.reason === 'no_text_layer';
  const [ocrReady, setOcrReady] = useState(needsTemplate.ocrStatus !== 'pending');
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [freshTextItems, setFreshTextItems] = useState<PdfTextItem[] | null>(null);
  const effectiveNeedsTemplate: PdfImportNeedsTemplate = freshTextItems
    ? { ...needsTemplate, textItems: freshTextItems }
    : needsTemplate;

  async function handleOcrReady() {
    setOcrReady(true);
    try {
      const draft = await getDraft(needsTemplate.draftId);
      setFreshTextItems(draft.textItems);
    } catch {
      setOcrError(t('ocrProgress.loadError'));
    }
  }

  // Rows the user hand-fixes in the editable preview table, on the OCR
  // path only. Reset whenever a fresh preview is fetched (or cleared).
  const [editableRows, setEditableRows] = useState<PreviewRow[]>([]);
  useEffect(() => {
    if (!isOcrSource) return;
    setEditableRows(
      previewRows
        ? previewRows.map((r) => ({ date: r.date, label: r.rawLabel, amount: r.amount, confidence: r.confidence }))
        : [],
    );
  }, [previewRows, isOcrSource]);
  // Guards against a stale in-flight preview response landing after the zones
  // have changed (and thus the reset effect below already ran). Every call
  // to handlePreview claims a new id; any setState it performs is only
  // applied if its id is still the current one when the response arrives.
  const previewReqIdRef = useRef<number>(0);

  // Whenever any painted zone or wizard-configuration input changes, wipe
  // the preview so the user never sees a stale table that no longer
  // reflects the current paint.
  useEffect(() => {
    previewReqIdRef.current += 1;
    setPreviewRows(null);
    setPreviewSkipped([]);
    setPreviewError(null);
  }, [
    tableRect, tableRepeats, dateCol, descCol, signedCol, debitCol, creditCol,
    amountMode, headerRect, selectedPages, pickedAnchor, pickedOtherAnchors,
    nextPagesDifferent, nextPagesTableRect,
  ]);

  // When the first kept page changes, the painted rects belong to a different
  // image: drop them and reset the header to that page's default.
  const firstPageIdxRef = useRef(firstPage.pageIndex);
  useEffect(() => {
    if (firstPageIdxRef.current === firstPage.pageIndex) return;
    firstPageIdxRef.current = firstPage.pageIndex;
    setHeaderRect(defaultHeaderFor(firstPage));
    setTableRect(null);
    setDateCol(null);
    setDescCol(null);
    setSignedCol(null); setDebitCol(null); setCreditCol(null);
    setNextPagesTableRect(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstPage.pageIndex]);

  const stepIdx = steps.indexOf(step);
  const totalSteps = steps.length;

  function goTo(s: Step) {
    setErr(null);
    setStep(s);
  }
  const next = () => goTo(steps[stepIdx + 1] ?? step);

  // Clears the rectangle(s) owned by a step. Secondary settings (pages,
  // anchors, label, amount mode) are left untouched.
  function clearStep(s: Step) {
    switch (s) {
      case 'pages': break;
      case 'header': setHeaderRect({ ...initialHeaderRect }); break;
      case 'table': setTableRect(null); break;
      case 'date': setDateCol(null); break;
      case 'description': setDescCol(null); break;
      case 'amount':
        setSignedCol(null); setDebitCol(null); setCreditCol(null);
        break;
    }
  }
  // "Previous" steps back AND clears the step it lands on so it can be
  // redrawn right away. Stepper clicks (goTo) never clear anything.
  const prev = () => {
    const target = steps[stepIdx - 1];
    if (!target) return;
    clearStep(target);
    goTo(target);
  };

  // Clears only what the current step owns; for the amount step that is the
  // columns of the active mode.
  function clearCurrentStep() {
    if (step === 'amount') {
      if (amountMode === 'signed') setSignedCol(null);
      else { setDebitCol(null); setCreditCol(null); }
    } else {
      clearStep(step);
    }
  }

  // Auto-advance from a paint-column step as soon as the user finishes
  // drawing a valid rectangle. Only fires on the column steps (date,
  // description) where painting is the sole action — the header/table steps
  // have secondary controls the user needs to interact with.
  const onDateChange = (r: PageRect) => {
    setDateCol(r);
    if (step === 'date') goTo('description');
  };
  const onDescChange = (r: PageRect) => {
    setDescCol(r);
    if (step === 'description') goTo('amount');
  };

  const isLast = step === 'amount';

  // The "different layout" table is drawn on the second selected page,
  // falling back to the PDF's second page.
  const nextPagesPageIndex: number | undefined =
    [...selectedPages].sort((a, b) => a - b)[1] ?? needsTemplate.pages[1]?.pageIndex;

  const amountState = { amountMode, signedCol, debitCol, creditCol };
  const rectState = { tableRect, dateCol, descCol, ...amountState };
  const canSubmit = isReadyToSubmit(rectState, label);

  const zonesInput = {
    headerRect,
    tableRect,
    tableRepeats,
    selectedPages,
    pickedAnchor,
    pickedOtherAnchors,
    dateCol,
    descCol,
    nextPagesDifferent,
    nextPagesTableRect,
    nextPagesPage: nextPagesPageIndex,
    firstPage: firstPage.pageIndex,
    ...amountState,
  };

  async function handlePreview() {
    const zones = buildZones(zonesInput);
    if (!zones) return;
    const myReqId = ++previewReqIdRef.current;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const r = await previewZones(needsTemplate.draftId, zones);
      if (myReqId !== previewReqIdRef.current) return;
      setPreviewRows(r.rows);
      setPreviewSkipped(r.skippedRows);
    } catch (e: unknown) {
      if (myReqId !== previewReqIdRef.current) return;
      setPreviewError(e ? errorMessage(e, t) : t('errors.previewFailed'));
      setPreviewRows(null);
      setPreviewSkipped([]);
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleSubmit(overrideRows?: Array<{ date: string; label: string; amount: string }>) {
    const zones = buildZones(zonesInput);
    if (!zones || !label.trim()) return;
    setSubmitting(true);
    setErr(null);
    try {
      const result = await submitZones(needsTemplate.draftId, label.trim(), zones, overrideRows);
      onImported(result);
    } catch (e: unknown) {
      setErr(e ? errorMessage(e, t) : t('errors.submitFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSave() {
    const zones = buildZones(zonesInput);
    if (!zones || !label.trim() || needsTemplate.templateId == null) return;
    setSubmitting(true);
    setErr(null);
    try {
      await saveTemplateZones(needsTemplate.templateId, needsTemplate.draftId, label.trim(), zones);
      onSaved?.();
    } catch (e: unknown) {
      setErr(e ? errorMessage(e, t) : t('errors.saveFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  // OCR path: send the user's hand-fixed rows verbatim instead of letting the
  // backend re-parse the zones (see override_rows on POST /api/imports/pdf/templates).
  function handleOcrImport() {
    return handleSubmit(editableRows.map((r) => ({ date: r.date, label: r.label, amount: r.amount })));
  }

  const columnLabels: ColumnLabels = {
    table: t('columns.table'),
    date: t('columns.date'),
    description: t('columns.description'),
    amount: t('columns.amount'),
    debit: t('columns.debit'),
    credit: t('columns.credit'),
  };
  const refsFor = (current: Canvas) =>
    buildReferenceRects(
      { tableRect, dateCol, descCol, amountMode, signedCol, debitCol, creditCol },
      columnLabels,
      current,
    );

  const isStepDone = (st: Step): boolean => {
    switch (st) {
      case 'pages': return selectedPages.length > 0;
      case 'header': return true;
      case 'table': return !!tableRect && (!nextPagesDifferent || nextPagesTableRect !== null);
      case 'date': return !!dateCol;
      case 'description': return !!descCol;
      case 'amount': return isAmountReady(amountState);
    }
  };
  // A step is reachable from the stepper once every earlier step is complete.
  const canGoTo = (st: Step): boolean =>
    steps.slice(0, steps.indexOf(st)).every(isStepDone);

  const nextDisabled = !isStepDone(step);

  const showsPreview = step === 'amount';

  return {
    firstPage, initialHeaderRect, effectiveNeedsTemplate,
    steps, step, stepIdx, totalSteps, isLast, isOcrSource, showsPreview,
    headerRect, setHeaderRect,
    tableRect, setTableRect, tableRepeats, setTableRepeats,
    selectedPages, setSelectedPages,
    pickedAnchor, setPickedAnchor, pickedOtherAnchors, setPickedOtherAnchors,
    dateCol, onDateChange, descCol, onDescChange,
    amountMode, setAmountMode,
    signedCol, setSignedCol, debitCol, setDebitCol, creditCol, setCreditCol,
    label, setLabel, err,
    canSubmit, nextDisabled,
    previewRows, previewSkipped, previewLoading, previewError,
    editableRows, setEditableRows,
    ocrReady, ocrError, setOcrError,
    submitting,
    refsFor,
    allPageIndices, isEdit, nextPagesDifferent, setNextPagesDifferent, nextPagesTableRect, setNextPagesTableRect,
    nextPagesPageIndex, isStepDone, canGoTo, goTo, clearCurrentStep,
    handleSave,
    prev, next, handleOcrReady, handlePreview, handleSubmit, handleOcrImport,
  };
}

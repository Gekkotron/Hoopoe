import type { PdfPageText, PdfTextItem } from './text-extract.js';
import type { TemplateZones } from './zones.js';
import type { ParsedTransaction } from '../ofx-parser.js';
import { tryParseFrenchDate, tryParseFrenchAmount } from '../french-numerics.js';
import { isBalanceLine, isFooterLine, mergeContinuationLabel, truncateLabel } from './label.js';
import { pageContainsAnchor, firstOtherAnchorY } from './page-anchor.js';

export interface ApplyResult {
  // Optional confidence carries through only when the row's cells came from
  // OCR (see PdfTextItem.confidence); undefined for text-layer PDFs.
  rows: Array<ParsedTransaction & { confidence?: number }>;
  skippedRows: Array<{ rowText: string; reason: string }>;
}

// Row confidence = the weakest cell in the row (min across its items), so a
// single misread word drags the whole row's severity down. Stays undefined
// when none of the row's items came from OCR (text-layer PDFs).
function rowConfidence(items: PdfTextItem[]): number | undefined {
  if (!items.some((i) => i.confidence !== undefined)) return undefined;
  return Math.min(...items.map((i) => i.confidence ?? 1));
}

const ROW_Y_TOLERANCE_PT = 2;

// OCR of a bordered table reads the vertical rules as stray "|", "[" or "]"
// tokens. They carry no content and would otherwise land in the date column.
const BORDER_GLYPH_RE = /^[|¦[\]]+$/;

// A two-line label vertically centred on its date row puts the first label
// line about half a line above the dates. Only a label-less date row claims
// a dateless line, and only when it sits at most this far above it.
const LABEL_LEAD_MAX_PT = 12;

// French statements always print cents. On an OCR'd row, an amount with no
// decimal separator is a misread ("-3,89 EUR" read as "389 EUR"); importing
// it would invent a wrong value, so the row is skipped and shown instead.
const HAS_CENTS_RE = /[.,]\d{1,2}(?!\d)/;

function clusterRows(items: PdfTextItem[]): Array<{ yTop: number; items: PdfTextItem[] }> {
  const sorted = [...items].sort((a, b) => a.yTop - b.yTop);
  const rows: Array<{ yTop: number; items: PdfTextItem[] }> = [];
  for (const it of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(it.yTop - last.yTop) <= ROW_Y_TOLERANCE_PT) last.items.push(it);
    else rows.push({ yTop: it.yTop, items: [it] });
  }
  return rows;
}

// xEnd is already the column boundary — no extra padding to avoid bleed into adjacent columns.
function valueIn(row: { items: PdfTextItem[] }, xStart: number, xEnd: number): string {
  return row.items
    .filter((i) => i.xLeft >= xStart - 1 && i.xLeft <= xEnd)
    .sort((a, b) => a.xLeft - b.xLeft)
    .map((i) => i.str)
    .join(' ')
    .trim();
}

export function applyTemplate(pages: PdfPageText[], zones: TemplateZones): ApplyResult {
  const dateCol = zones.columns.find((c) => c.role === 'date');
  const descCol = zones.columns.find((c) => c.role === 'description');
  const signedCol = zones.columns.find((c) => c.role === 'amountSigned');
  const debitCol = zones.columns.find((c) => c.role === 'debit');
  const creditCol = zones.columns.find((c) => c.role === 'credit');
  if (!dateCol || !descCol) throw new Error('template: missing date/description column');

  const rows: ParsedTransaction[] = [];
  const skipped: Array<{ rowText: string; reason: string }> = [];

  // Page selection precedence:
  //   1. `pageAnchor` (content-based) — scan every page, keep those carrying
  //      the anchor line. Resilient to statements with a different total
  //      page count than the template's sample.
  //   2. `selectedPages` (absolute indices) — legacy fallback for templates
  //      saved before pageAnchor existed. Also emits a heads-up when the
  //      imported PDF is larger than the sample so silent drops surface.
  //   3. `tableRepeatsPerPage`: true → all pages, false → only page 0.
  const allPageIndices = pages.map((_, i) => i);
  let pageSet: Set<number>;
  if (zones.pageAnchor && zones.pageAnchor.trim().length > 0) {
    pageSet = new Set(
      pages.filter((p) => pageContainsAnchor(p, zones.pageAnchor!)).map((p) => p.pageIndex),
    );
  } else if (zones.selectedPages && zones.selectedPages.length > 0) {
    pageSet = new Set(zones.selectedPages);
    const maxSelected = Math.max(...zones.selectedPages);
    if (pages.length > maxSelected + 1) {
      const excess = allPageIndices.filter((i) => i > maxSelected);
      const pretty = excess.map((i) => i + 1).join(', ');
      skipped.push({
        rowText: `Page(s) ${pretty} non traitée(s)`,
        reason:
          'Ce template a été créé sur un PDF plus court ; il utilise des numéros de page absolus. ' +
          'Recréez-le pour un filtrage par contenu (marqueur automatique).',
      });
    }
  } else if (zones.tableRepeatsPerPage) {
    pageSet = new Set(allPageIndices);
  } else {
    pageSet = new Set([0]);
  }
  if (pageSet.size === 0) return { rows, skippedRows: skipped };

  const firstPage = Math.min(...pageSet);
  const nextZone = zones.nextPagesTableZone ?? null;
  for (let p = 0; p < pages.length; p++) {
    if (!pageSet.has(p)) continue;
    const page = pages[p]!;
    // Mid-page account boundary: if this page carries our anchor AND also
    // carries a marker for another account further down, cut off row
    // processing at that marker's Y. Rows on this page above the marker
    // are ours; everything from there down belongs to a different account.
    // Guard against a bogus otherAnchor whose yTop sits at or above the
    // transaction table's start Y — that would shrink the row window to
    // zero. Fall back to "no cutoff" in that case, so a mis-derivation
    // never zero-rows the import.
    const rawCutoffY = zones.otherAnchors && zones.otherAnchors.length > 0
      ? firstOtherAnchorY(page, zones.otherAnchors)
      : null;
    const cutoffY = rawCutoffY !== null && rawCutoffY > zones.rowsStartY ? rawCutoffY : null;
    const yUpperBound = cutoffY !== null ? Math.min(cutoffY, page.heightPt) : page.heightPt;
    const useNextZone = nextZone !== null && p !== firstPage;
    const zoneX = useNextZone ? nextZone : zones.tableZone;
    const yLower = useNextZone ? nextZone.y : (p === firstPage ? zones.rowsStartY : 0);
    const yUpper = useNextZone ? Math.min(nextZone.y + nextZone.h, yUpperBound) : yUpperBound;
    const tableItems = page.items.filter((i) =>
      !BORDER_GLYPH_RE.test(i.str.trim()) &&
      i.xLeft >= zoneX.x - 1 &&
      i.xLeft <= zoneX.x + zoneX.w &&
      i.yTop >= yLower &&
      i.yTop <= yUpper,
    );
    const rowClusters = clusterRows(tableItems);
    // Continuation tracking lives within a single page — cross-page continuations
    // are rare enough to drop, and page-boundary header rows would otherwise
    // get mis-attached to the previous page's last transaction.
    let pageLastRow: ParsedTransaction | null = null;
    // A dateless description line is held here until the next row shows
    // whose it is: normally a wrapped continuation of the previous
    // transaction ("CARTE 4964" under "MAGASIN U"), but the first label line
    // of the next one when that row's own description cell is empty.
    let pendingLine: { text: string; yTop: number } | null = null;
    const flushPending = () => {
      if (pendingLine && pageLastRow) {
        pageLastRow.rawLabel = mergeContinuationLabel(pageLastRow.rawLabel, pendingLine.text);
      }
      pendingLine = null;
    };
    for (const r of rowClusters) {
      const dateRaw = valueIn(r, dateCol.xStart, dateCol.xEnd);
      let descText = valueIn(r, descCol.xStart, descCol.xEnd);

      // Statement balance markers ("Solde créditeur au …", "Nouveau solde …")
      // and footer disclaimers ("Sous réserve des extournes …") sit inside
      // the table zone with no date; skip them entirely so they don't get
      // mis-attached to the last real transaction.
      if (isBalanceLine(descText) || isFooterLine(descText)) { flushPending(); continue; }

      if (!dateRaw) {
        if (descText) {
          flushPending();
          pendingLine = { text: descText, yTop: r.yTop };
        } else if (r.items.length > 0) {
          // The row has text inside the table zone, but neither the date nor
          // the description column captured any of it — the columns don't
          // line up with the content (misdrawn/misaligned zones). Surface it
          // so the user gets feedback instead of a silently empty preview.
          const rowText = r.items.map((i) => i.str).join(' ');
          skipped.push({ rowText, reason: 'aucune colonne ne correspond au contenu de la ligne' });
        }
        // else: genuine separator/blank row (or an orphan continuation with
        // no preceding transaction) — skip silently.
        continue;
      }
      const lead: { text: string; yTop: number } | null = pendingLine;
      const claimed = lead !== null && !descText && r.yTop - lead.yTop <= LABEL_LEAD_MAX_PT;
      if (claimed) {
        descText = lead.text;
        pendingLine = null;
      } else {
        flushPending();
      }
      const rowText = [claimed ? descText : '', ...r.items.map((i) => i.str)].filter(Boolean).join(' ');
      const date = tryParseFrenchDate(dateRaw);
      if (!date) { skipped.push({ rowText, reason: `unparseable date "${dateRaw}"` }); continue; }

      const fromOcr = r.items.some((i) => i.confidence !== undefined);
      // Parses one amount cell, recording why the row is skipped on failure.
      const parseAmountCell = (raw: string, kind: 'amount' | 'debit' | 'credit'): string | null => {
        if (fromOcr && !HAS_CENTS_RE.test(raw)) {
          const label = { amount: 'montant', debit: 'débit', credit: 'crédit' }[kind];
          skipped.push({ rowText, reason: `${label} sans décimale "${raw}" (lecture OCR douteuse)` });
          return null;
        }
        const n = tryParseFrenchAmount(raw);
        if (!n) skipped.push({ rowText, reason: `unparseable ${kind} "${raw}"` });
        return n;
      };

      let amount: string | null;
      if (signedCol) {
        amount = parseAmountCell(valueIn(r, signedCol.xStart, signedCol.xEnd), 'amount');
        if (!amount) continue;
      } else if (debitCol && creditCol) {
        const d = valueIn(r, debitCol.xStart, debitCol.xEnd);
        const c = valueIn(r, creditCol.xStart, creditCol.xEnd);
        if (d) {
          const n = parseAmountCell(d, 'debit');
          if (!n) continue;
          amount = n.startsWith('-') ? n : `-${n}`;
        } else if (c) {
          const n = parseAmountCell(c, 'credit');
          if (!n) continue;
          amount = n;
        } else {
          continue;
        }
      } else {
        throw new Error('template: invalid amount column configuration');
      }

      const confidence = rowConfidence(r.items);
      const newRow: ParsedTransaction & { confidence?: number } = {
        date,
        amount,
        rawLabel: truncateLabel(descText),
        memo: null,
        fitid: null,
        ...(confidence !== undefined ? { confidence } : {}),
      };
      rows.push(newRow);
      pageLastRow = newRow;
    }
    flushPending();
  }
  return { rows, skippedRows: skipped };
}

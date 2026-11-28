import type { PdfPageText } from './text-extract.js';
import type { TemplateZones } from './zones.js';
import { deriveAccountAnchor, deriveOtherAccountAnchors } from './page-anchor.js';

// Stamps content-based page anchors onto `zones` (mutating it) so subsequent
// statements with a different page count still pick the right pages. Falls
// back to legacy `selectedPages` when the sample can't yield a unique marker
// (e.g. all pages selected, or no line unique to the selected set).
export function stampPageAnchors(pages: PdfPageText[], zones: TemplateZones): void {
  let allPagesWithoutAnchor = false;
  if (
    (!zones.pageAnchor || zones.pageAnchor.trim().length === 0) &&
    zones.selectedPages &&
    zones.selectedPages.length > 0
  ) {
    const selected = zones.selectedPages;
    const anchor = deriveAccountAnchor(pages, selected);
    if (anchor) zones.pageAnchor = anchor;
    else allPagesWithoutAnchor = pages.length > 0 && pages.every((p) => selected.includes(p.pageIndex));
  }

  // Also collect markers for OTHER accounts present on the sample. When a
  // page carrying our anchor holds one of these lines below the anchor,
  // applyTemplate cuts off row processing at that Y — fixes the mid-page
  // account boundary (e.g. Compte Courant ends, Livret A starts, on the
  // same physical page).
  if (
    (!zones.otherAnchors || zones.otherAnchors.length === 0) &&
    zones.selectedPages &&
    zones.selectedPages.length > 0
  ) {
    const others = deriveOtherAccountAnchors(
      pages,
      zones.selectedPages,
      zones.pageAnchor ?? null,
      zones.rowsStartY,
    );
    if (others.length > 0) zones.otherAnchors = others;
  }

  // No content marker, and the user kept every page: the template means
  // "the table runs on all pages". Saving absolute page numbers instead
  // would make a longer statement lose every page past the sample's.
  if (allPagesWithoutAnchor) {
    delete zones.selectedPages;
    zones.tableRepeatsPerPage = true;
  }
}

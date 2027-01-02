import { describe, it, expect } from 'vitest';
import i18n from '../../i18n';
import { pinLocale } from '../../test/i18n';
import { errorMessage } from '../errorMessage';
import { ApiError } from '../client';

// Preload the 'imports' namespace (where the backend-error translations
// live) for both locales, then pin the active language to French — matches
// the pattern used by every other test that exercises `t(...)`.
pinLocale('imports');

describe('errorMessage', () => {
  it('still translates multi_account_file when the body lists no accounts', () => {
    const err = new ApiError('rejected', 400, { code: 'multi_account_file' });
    expect(errorMessage(err, i18n.t)).toContain('plusieurs comptes ()');
  });

  it('translates multi_account_file and lists the accounts', () => {
    const err = new ApiError('this file contains 2 accounts', 400, { code: 'multi_account_file', accounts: ['111', '222'] });
    expect(errorMessage(err, i18n.t)).toBe(
      'Ce fichier contient plusieurs comptes (111, 222). Rien n\u2019a été importé : exportez un fichier par compte.',
    );
  });

  it('translates a coded ApiError (pdf_encrypted) into French', () => {
    const err = new ApiError('PDF is password-protected', 400, { code: 'pdf_encrypted', error: 'PDF is password-protected' });
    expect(errorMessage(err, i18n.t)).toBe('Le PDF est protégé par un mot de passe');
  });

  it('translates the PDF page-cap and page-size 413s into French', () => {
    const pages = new ApiError('PDF has 101 pages (max 100)', 413, { code: 'pdf_too_many_pages', error: 'PDF has 101 pages (max 100)' });
    expect(errorMessage(pages, i18n.t)).toBe('Le PDF dépasse 100 pages');
    const size = new ApiError('PDF page 1 would render at 30000 × 30000 px', 413, { code: 'pdf_page_too_large', error: 'PDF page 1 would render at 30000 × 30000 px' });
    expect(errorMessage(size, i18n.t)).toBe('Une page du PDF est trop grande pour être traitée');
  });

  it('translates needs_template + reason "template_stale" into its specific French variant', () => {
    const err = new ApiError('saved template no longer matches this PDF; re-train it via Hoopoe import', 422, {
      code: 'needs_template',
      reason: 'template_stale',
      error: 'saved template no longer matches this PDF; re-train it via Hoopoe import',
    });
    expect(errorMessage(err, i18n.t)).toBe(
      'Le modèle enregistré ne correspond plus à ce PDF ; ré-entraînez-le via l\'import de Hoopoe',
    );
  });

  it('falls back to err.message for an unknown code', () => {
    const err = new ApiError('some unmapped backend error', 400, { code: 'some_other_code', error: 'some unmapped backend error' });
    expect(errorMessage(err, i18n.t)).toBe('some unmapped backend error');
  });

  it('falls back to err.message for a plain (non-ApiError) Error', () => {
    const err = new Error('network exploded');
    expect(errorMessage(err, i18n.t)).toBe('network exploded');
  });

  it('falls back to a generic message for a non-Error value', () => {
    expect(errorMessage(null, i18n.t)).toBe('Erreur');
  });
});

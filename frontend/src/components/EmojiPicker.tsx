import { useEffect, useMemo, useState, type FormEvent, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useFloating, autoUpdate, offset, flip, shift,
  useClick, useDismiss, useRole, useInteractions, FloatingPortal, FloatingFocusManager,
} from '@floating-ui/react';
import { CATEGORY_EMOJI_SUGGESTIONS, normalizeEmoji } from '../lib/emoji';
import {
  EMOJI_GROUPS, loadEmojiCatalog, searchEmojiCatalog,
  type EmojiEntry, type EmojiGroupKey, type EmojiLanguage,
} from '../lib/emojiCatalog';

type Tab = 'quick' | EmojiGroupKey;
type CatalogState =
  | { lang: EmojiLanguage; status: 'ready'; entries: EmojiEntry[] }
  | { lang: EmojiLanguage; status: 'error' };

// Loads the full emoji list the first time a picker opens (then cached).
function useEmojiCatalog(open: boolean, lang: EmojiLanguage): EmojiEntry[] | 'loading' | 'error' {
  const [state, setState] = useState<CatalogState | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    loadEmojiCatalog(lang).then(
      (entries) => { if (alive) setState({ lang, status: 'ready', entries }); },
      () => { if (alive) setState({ lang, status: 'error' }); },
    );
    return () => { alive = false; };
  }, [open, lang]);
  if (!state || state.lang !== lang) return 'loading';
  return state.status === 'ready' ? state.entries : 'error';
}

// Emoji chooser for a category: a button showing the current emoji (or an
// empty dashed slot) that opens a popover with a search over every emoji
// (English and French names), tabs for the common picks and each emoji group,
// a field for any other emoji (OS emoji keyboard or paste), and a remove
// action.
export function EmojiPicker(props: {
  value: string | null;
  onChange: (emoji: string | null) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  id?: string;
}): JSX.Element {
  const { value, onChange, ariaLabel, size = 'md', id } = props;
  const { t, i18n } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('quick');
  const [query, setQuery] = useState('');
  const [custom, setCustom] = useState('');
  const [invalid, setInvalid] = useState(false);

  const setOpenAndReset = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setTab('quick');
      setQuery('');
      setCustom('');
      setInvalid(false);
    }
  };

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpenAndReset,
    placement: 'bottom-start',
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const click = useClick(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'dialog' });
  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss, role]);

  const choose = (emoji: string | null) => {
    onChange(emoji);
    setOpenAndReset(false);
  };

  // The form is portalled out of the DOM, but React synthetic events still
  // bubble through the React tree: without stopPropagation, submitting it
  // would also submit a form the picker is rendered in (the category create
  // form).
  const submitCustom = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Saved as the API stores it: U+FE0F added to an emoji that lost it (🛍).
    const emoji = normalizeEmoji(custom.trim());
    if (emoji) choose(emoji);
    else setInvalid(true);
  };

  const lang: EmojiLanguage = i18n.language?.startsWith('fr') ? 'fr' : 'en';
  const catalog = useEmojiCatalog(open, lang);
  const searching = query.trim() !== '';
  const shown = useMemo((): EmojiEntry[] | null => {
    if (typeof catalog === 'string') return null;
    if (searching) return searchEmojiCatalog(catalog, query);
    if (tab === 'quick') return null;
    return catalog.filter((e) => e.group === tab);
  }, [catalog, searching, query, tab]);

  const cell = (e: string, label: string) => (
    <button
      key={e}
      type="button"
      aria-label={label}
      title={label === e ? undefined : label}
      aria-pressed={e === value}
      onClick={() => choose(e)}
      className={
        'h-8 w-8 rounded-md text-lg leading-none hover:bg-ink-800 transition ' +
        (e === value ? 'bg-sage-900/40 ring-1 ring-sage-300/50' : '')
      }
    >
      {e}
    </button>
  );

  let body: JSX.Element;
  if (!searching && tab === 'quick') {
    body = <div className="grid grid-cols-8 gap-1">{CATEGORY_EMOJI_SUGGESTIONS.map((e) => cell(e, e))}</div>;
  } else if (catalog === 'loading') {
    body = <p className="py-6 text-center text-xs text-ink-500">{t('emojiPicker.loading')}</p>;
  } else if (catalog === 'error') {
    body = <p className="py-6 text-center text-xs text-clay-300">{t('emojiPicker.loadError')}</p>;
  } else if (shown && shown.length === 0) {
    body = <p className="py-6 text-center text-xs text-ink-500">{t('emojiPicker.noResults')}</p>;
  } else {
    body = <div className="grid grid-cols-8 gap-1">{shown?.map((e) => cell(e.emoji, e.label))}</div>;
  }

  const tabButton = (key: Tab, icon: string, label: string) => (
    <button
      key={key}
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={!searching && tab === key}
      onClick={() => { setTab(key); setQuery(''); }}
      className={
        'h-7 min-w-0 flex-1 rounded-md text-sm leading-none transition ' +
        (!searching && tab === key ? 'bg-ink-800 ring-1 ring-ink-600' : 'opacity-60 hover:opacity-100 hover:bg-ink-800')
      }
    >
      {icon}
    </button>
  );

  const box = size === 'sm' ? 'h-7 w-7 text-base' : 'h-9 w-9 text-lg';

  return (
    <>
      <button
        type="button"
        id={id}
        ref={refs.setReference}
        aria-label={ariaLabel}
        title={ariaLabel}
        className={
          `${box} shrink-0 inline-flex items-center justify-center rounded-md border transition leading-none ` +
          (value
            ? 'border-ink-800 bg-ink-900/80 hover:border-ink-600'
            : 'border-dashed border-ink-700 text-ink-600 hover:border-ink-500 hover:text-ink-400')
        }
        {...getReferenceProps()}
      >
        {value ?? <span aria-hidden className="text-xs">＋</span>}
      </button>
      {open && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false} initialFocus={-1}>
            <div
              ref={refs.setFloating}
              style={floatingStyles}
              aria-label={ariaLabel}
              className="z-50 w-80 max-w-[90vw] rounded-lg border border-ink-700 bg-ink-900 p-3 shadow-lg ring-1 ring-ink-950/50"
              {...getFloatingProps()}
            >
              <input
                type="search"
                className="input-sm w-full"
                value={query}
                aria-label={t('emojiPicker.search')}
                placeholder={t('emojiPicker.search')}
                onChange={(e) => setQuery(e.target.value)}
              />
              {/* The tabs share the row instead of a fixed width each, so the
                  row fits the popover at any width (narrow phones included). */}
              <div className="mt-2 flex gap-0.5">
                {tabButton('quick', '★', t('emojiPicker.quick'))}
                {EMOJI_GROUPS.map((g) => tabButton(g.key, g.icon, t(`emojiPicker.groups.${g.key}`)))}
              </div>
              <div className="mt-2 h-56 overflow-y-auto overscroll-contain">{body}</div>
              <form onSubmit={submitCustom} className="mt-3 flex items-center gap-2">
                <input
                  className="input-sm flex-1"
                  value={custom}
                  aria-label={t('emojiPicker.custom')}
                  placeholder={t('emojiPicker.customPlaceholder')}
                  aria-invalid={invalid}
                  onChange={(e) => {
                    setCustom(e.target.value);
                    setInvalid(false);
                  }}
                />
                <button type="submit" className="btn-secondary !py-1 !px-2 text-xs">{t('emojiPicker.apply')}</button>
              </form>
              {invalid && <p className="mt-1.5 text-[11px] text-clay-300">{t('emojiPicker.invalid')}</p>}
              {value && (
                <button
                  type="button"
                  onClick={() => choose(null)}
                  className="mt-3 text-[11px] text-ink-500 hover:text-clay-300 transition"
                >
                  {t('emojiPicker.remove')}
                </button>
              )}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}

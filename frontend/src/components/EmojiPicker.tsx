import { useState, type FormEvent, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useFloating, autoUpdate, offset, flip, shift,
  useClick, useDismiss, useRole, useInteractions, FloatingPortal, FloatingFocusManager,
} from '@floating-ui/react';
import { CATEGORY_EMOJI_SUGGESTIONS, isSingleEmoji } from '../lib/emoji';

// Small emoji chooser for a category: a button showing the current emoji (or
// an empty dashed slot) that opens a grid of common picks, a field for any
// other emoji (OS emoji keyboard or paste), and a remove action.
export function EmojiPicker(props: {
  value: string | null;
  onChange: (emoji: string | null) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  id?: string;
}): JSX.Element {
  const { value, onChange, ariaLabel, size = 'md', id } = props;
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const [invalid, setInvalid] = useState(false);

  const setOpenAndReset = (next: boolean) => {
    setOpen(next);
    if (!next) {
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
    const v = custom.trim();
    if (isSingleEmoji(v)) choose(v);
    else setInvalid(true);
  };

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
              className="z-50 w-72 max-w-[90vw] rounded-lg border border-ink-700 bg-ink-900 p-3 shadow-lg ring-1 ring-ink-950/50"
              {...getFloatingProps()}
            >
              <div className="grid grid-cols-8 gap-1">
                {CATEGORY_EMOJI_SUGGESTIONS.map((e) => (
                  <button
                    key={e}
                    type="button"
                    aria-label={e}
                    aria-pressed={e === value}
                    onClick={() => choose(e)}
                    className={
                      'h-8 w-8 rounded-md text-lg leading-none hover:bg-ink-800 transition ' +
                      (e === value ? 'bg-sage-900/40 ring-1 ring-sage-300/50' : '')
                    }
                  >
                    {e}
                  </button>
                ))}
              </div>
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

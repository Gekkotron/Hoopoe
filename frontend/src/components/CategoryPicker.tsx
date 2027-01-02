import { useCallback, useEffect, useId, useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useFloating, autoUpdate, offset, flip, shift, size,
  useDismiss, useInteractions, FloatingPortal,
} from '@floating-ui/react';
import type { Category } from '../api/types';
import { categoryLabel, filterCategoryTree, formatCategoryPath } from '../lib/categories';

// Searchable category picker: a button showing the current category that
// opens a list with a search box. Unfiltered, the list shows the hierarchy
// (subcategories indented under their parent). Typing filters on the start of
// words, accents ignored ("ma" finds Maison, not Animaux), and a matching
// subcategory shows its parent path. Keyboard: arrows, Enter, Escape, Tab.
//
// A transaction list renders one picker per row, so a closed picker does no
// tree work: the options are built only while the list is open.

type Option = { key: string; id: number | null; label: string; depth: 0 | 1; muted: boolean };

export function CategoryPicker(props: {
  categories: Category[];
  // null = no category; undefined = nothing chosen yet (shows the placeholder).
  value: number | null | undefined;
  onChange: (id: number | null) => void;
  // Label of the "no category" entry and of the button when value is null.
  noneLabel: string;
  allowNone?: boolean;
  placeholder?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  id?: string;
  ariaLabel?: string;
  className?: string;
}): JSX.Element {
  const {
    categories, value, onChange, noneLabel, allowNone = true, placeholder,
    disabled = false, size: sizeVariant = 'md', id, ariaLabel, className = '',
  } = props;
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Index of the highlighted option; null = the current value's option (set
  // on open, so the index comes from the options built for the open list).
  const [activeIndex, setActive] = useState<number | null>(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const listId = useId();

  // The button only needs the selected category and its parent: look them up
  // in the list rather than building a Map for every closed picker.
  const { selected, buttonText } = useMemo(() => {
    const find = (catId: number) => categories.find((c) => c.id === catId);
    const sel = value != null ? find(value) : undefined;
    const text =
      value === undefined ? (placeholder ?? noneLabel)
        : sel ? formatCategoryPath(sel, { get: find })
          : noneLabel;
    return { selected: sel, buttonText: text };
  }, [categories, value, placeholder, noneLabel]);

  const buildOptions = useCallback((q: string): Option[] => {
    const filtering = q.trim() !== '';
    const out: Option[] = [];
    if (allowNone && !filtering) out.push({ key: 'none', id: null, label: noneLabel, depth: 0, muted: true });
    const tree = filterCategoryTree(categories, q);
    const byId = filtering ? new Map(categories.map((c) => [c.id, c])) : undefined;
    for (const e of tree) {
      out.push({
        key: String(e.category.id),
        id: e.category.id,
        // Filtered results lose their tree context, so show the full path.
        label: byId ? formatCategoryPath(e.category, byId) : categoryLabel(e.category),
        depth: byId ? 0 : e.depth,
        muted: false,
      });
    }
    return out;
  }, [categories, allowNone, noneLabel]);

  const options = useMemo<Option[]>(() => (open ? buildOptions(query) : []), [open, query, buildOptions]);
  const active = activeIndex ?? Math.max(options.findIndex((o) => o.id === (value ?? null)), 0);

  const { refs, floatingStyles, context, isPositioned } = useFloating({
    open,
    onOpenChange: (next) => {
      setOpen(next);
      if (!next) setQuery('');
    },
    placement: 'bottom-start',
    middleware: [
      offset(4),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ rects, availableHeight, elements }) {
          Object.assign(elements.floating.style, {
            minWidth: `${Math.max(rects.reference.width, 240)}px`,
            maxHeight: `${Math.max(Math.min(availableHeight, 360), 160)}px`,
          });
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  });
  // Escape is handled on the search box so focus can go back to the button.
  const dismiss = useDismiss(context, { escapeKey: false });
  const { getReferenceProps, getFloatingProps } = useInteractions([dismiss]);

  const openList = () => {
    if (disabled) return;
    // The list always opens unfiltered, on the current value.
    setActive(null);
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setQuery('');
    buttonRef.current?.focus();
  };

  const pick = (o: Option) => {
    onChange(o.id);
    close();
  };

  // The list mounts in a portal that Floating UI positions only after the
  // first render: until then it sits at the top of the page. Focusing it (or
  // scrolling an option into view) at that moment made the browser scroll the
  // whole page up to it, away from the row being edited (T-790). So focus
  // without scrolling, and scroll the list itself, never its ancestors.
  // A stable callback ref: the search box mounts with the portal, a render
  // after `open` flips, and is focused once when it does.
  const focusSearch = useCallback((node: HTMLInputElement | null) => {
    node?.focus({ preventScroll: true });
  }, []);

  // Keep the active option in view while moving with the arrows, and show the
  // current value on open. Waits for the list to be positioned and sized.
  useEffect(() => {
    const list = listRef.current;
    if (!open || !isPositioned || !list) return;
    const el = list.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!el) return;
    const l = list.getBoundingClientRect();
    const o = el.getBoundingClientRect();
    if (o.top < l.top) list.scrollTop -= l.top - o.top;
    else if (o.bottom > l.bottom) list.scrollTop += o.bottom - l.bottom;
  }, [active, open, isPositioned]);

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(Math.min(active + 1, options.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(Math.max(active - 1, 0));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(options.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = options[active];
      if (o) pick(o);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      // The list sits in a portal at the end of <body>. Put focus back on the
      // button and let the key through: the browser's Tab then moves on from
      // the button, to the next field (or the previous one with Shift).
      close();
    }
  };

  const activeOption = options[active];

  return (
    <>
      <button
        type="button"
        id={id}
        ref={(node) => {
          buttonRef.current = node;
          refs.setReference(node);
        }}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={buttonText}
        className={
          `${sizeVariant === 'sm' ? 'input-sm' : 'input'} flex items-center justify-between gap-2 text-left ` +
          `disabled:opacity-50 disabled:cursor-not-allowed ${className}`
        }
        {...getReferenceProps({
          onClick: () => (open ? close() : openList()),
          onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              openList();
            }
          },
        })}
      >
        <span className={`truncate ${value === undefined || !selected ? 'text-ink-400' : ''}`}>{buttonText}</span>
        <svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3 shrink-0 text-ink-500" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M3 4.5 6 7.5 9 4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            className="z-50 flex flex-col rounded-lg border border-ink-700 bg-ink-900 shadow-lg ring-1 ring-ink-950/50 overflow-hidden"
            {...getFloatingProps()}
          >
            <div className="p-2 border-b border-ink-800">
              <input
                ref={focusSearch}
                role="combobox"
                aria-expanded
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={activeOption ? `${listId}-${activeOption.key}` : undefined}
                aria-label={t('categoryPicker.search')}
                placeholder={t('categoryPicker.search')}
                className="input-sm"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onSearchKeyDown}
              />
            </div>
            {options.length === 0 ? (
              <div className="px-3 py-3 text-xs text-ink-500">{t('categoryPicker.noResults')}</div>
            ) : (
              <ul ref={listRef} id={listId} role="listbox" aria-label={ariaLabel} className="overflow-y-auto py-1 min-h-0">
                {options.map((o, i) => {
                  const isSelected = o.id === (value ?? null) && value !== undefined;
                  return (
                    <li
                      key={o.key}
                      id={`${listId}-${o.key}`}
                      role="option"
                      aria-selected={isSelected}
                      data-index={i}
                      data-depth={o.depth}
                      onMouseEnter={() => setActive(i)}
                      // Keep focus in the search box so the list stays open.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(o)}
                      className={
                        `cursor-pointer whitespace-nowrap py-1.5 pr-3 text-xs ` +
                        (o.depth === 1 ? 'pl-7 ' : 'pl-3 ') +
                        (i === active ? 'bg-ink-800 ' : '') +
                        (isSelected ? 'text-sage-200 font-medium ' : o.muted ? 'text-ink-500 ' : 'text-ink-100 ')
                      }
                    >
                      {o.label}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}

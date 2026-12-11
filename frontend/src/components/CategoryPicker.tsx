import { useEffect, useId, useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react';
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
// subcategory shows its parent path. Keyboard: arrows, Enter, Escape.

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
  const [active, setActive] = useState(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const listId = useId();

  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const selected = value != null ? byId.get(value) : undefined;
  const buttonText =
    value === undefined ? (placeholder ?? noneLabel)
      : selected ? formatCategoryPath(selected, byId)
        : noneLabel;

  const options = useMemo<Option[]>(() => {
    const filtering = query.trim() !== '';
    const out: Option[] = [];
    if (allowNone && !filtering) out.push({ key: 'none', id: null, label: noneLabel, depth: 0, muted: true });
    for (const e of filterCategoryTree(categories, query)) {
      out.push({
        key: String(e.category.id),
        id: e.category.id,
        // Filtered results lose their tree context, so show the full path.
        label: filtering ? formatCategoryPath(e.category, byId) : categoryLabel(e.category),
        depth: filtering ? 0 : e.depth,
        muted: false,
      });
    }
    return out;
  }, [categories, byId, query, allowNone, noneLabel]);

  const { refs, floatingStyles, context } = useFloating({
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
    const current = options.findIndex((o) => o.id === (value ?? null));
    setActive(current >= 0 ? current : 0);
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

  // Keep the active option in view while moving with the arrows.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, options.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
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
      setOpen(false);
      setQuery('');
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
                autoFocus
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

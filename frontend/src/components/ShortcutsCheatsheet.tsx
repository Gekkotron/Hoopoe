import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SectionRule } from './SectionRule';
import { Ctx } from './useShortcuts';
import { Modal, ModalTitle } from './Modal';

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

// Global `?` opens a modal listing every shortcut the app binds. Inert while
// the user is typing in a form control; ignored when combined with a modifier
// so native browser shortcuts (Cmd+?, Ctrl+?) stay untouched.
export function ShortcutsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== '?') return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Ctx.Provider value={{ open: () => setOpen(true) }}>
      {children}
      {open && <Sheet onClose={() => setOpen(false)} />}
    </Ctx.Provider>
  );
}

interface Row {
  keys: string[];
  labelKey: string;
}

const TX_ROWS: Row[] = [
  { keys: ['j'], labelKey: 'shortcuts.items.nextRow' },
  { keys: ['k'], labelKey: 'shortcuts.items.prevRow' },
  { keys: ['e'], labelKey: 'shortcuts.items.edit' },
  { keys: ['d'], labelKey: 'shortcuts.items.delete' },
  { keys: ['/'], labelKey: 'shortcuts.items.focusSearch' },
];

const GLOBAL_ROWS: Row[] = [
  { keys: ['?'], labelKey: 'shortcuts.items.openSheet' },
  { keys: ['Esc'], labelKey: 'shortcuts.items.closeDialog' },
];

function Sheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('common');

  return (
    <Modal onClose={onClose}>
      <div className="surface w-full max-w-md p-6">
        <ModalTitle className="display text-xl text-ink-50 mb-5 leading-snug">{t('shortcuts.title')}</ModalTitle>

        <Group title={t('shortcuts.groups.transactions')} rows={TX_ROWS} t={t} />
        <div className="h-4" />
        <Group title={t('shortcuts.groups.global')} rows={GLOBAL_ROWS} t={t} />

        <div className="mt-6 text-[11px] text-ink-500">{t('shortcuts.footerHint')}</div>

        <div className="flex justify-end mt-5">
          <button className="btn-ghost" onClick={onClose} autoFocus>
            {t('close')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Group({
  title,
  rows,
  t,
}: {
  title: string;
  rows: Row[];
  t: (k: string) => string;
}) {
  return (
    <div>
      <SectionRule className="mb-2">{title}</SectionRule>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li
            key={r.keys.join('+') + r.labelKey}
            className="flex items-center justify-between text-sm"
          >
            <span className="text-ink-200">{t(r.labelKey)}</span>
            <span className="flex items-center gap-1">
              {r.keys.map((k) => (
                <kbd
                  key={k}
                  className="inline-flex items-center justify-center min-w-[1.6rem] h-6 px-1.5 rounded-md border border-ink-700 bg-ink-900 text-[11px] font-mono text-ink-100"
                >
                  {k}
                </kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

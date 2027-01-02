// Open <Modal>s, bottom to top. Only the top one owns the keyboard, so a
// confirmation opened over a form gets Escape and Tab to itself. One shared
// window listener dispatches to it: with one listener per dialog, closing the
// top one mid-event would hand the same Escape to the dialog below.

export interface ModalEntry {
  el: HTMLElement;
  // Stays above dialogs that open later (the lock screen).
  alwaysOnTop: boolean;
  // Where focus goes on close: the opener, then the opener of the dialog the
  // opener was in, and so on. The first one still usable wins.
  openers: HTMLElement[];
  // Undefined when the dialog can't be dismissed.
  close: () => (() => void) | undefined;
}

const stack: ModalEntry[] = [];

const top = (): ModalEntry | undefined => stack[stack.length - 1];

const FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], [tabindex]';

// jsdom has no checkVisibility; there, everything counts as visible.
const isVisible = (el: HTMLElement): boolean => el.checkVisibility?.({ visibilityProperty: true }) ?? true;

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled') && isVisible(el),
  );
}

function trapTab(e: KeyboardEvent, { el }: ModalEntry): void {
  // Hidden by CSS (a mobile-only sheet after a rotation): nothing to trap in.
  if (!isVisible(el)) return;
  const items = focusableIn(el);
  const active = document.activeElement;
  const first = items[0] ?? el;
  const last = items[items.length - 1] ?? el;
  const outside = active === el || !el.contains(active);
  if (outside || active === (e.shiftKey ? first : last)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

function onKeyDown(e: KeyboardEvent): void {
  const entry = top();
  // A widget inside (an open picker, a drag) already used the key.
  if (!entry || e.defaultPrevented) return;
  if (e.key === 'Tab') trapTab(e, entry);
  if (e.key === 'Escape') {
    const close = entry.close();
    if (!close) return;
    e.preventDefault();
    close();
  }
}

// Read while the dialog renders: once it is mounted, an autofocused field
// inside it has already taken the focus.
export function currentOpeners(): HTMLElement[] {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return [];
  const owner = stack.find((m) => m.el.contains(active));
  return [active, ...(owner?.openers ?? [])];
}

export function pushModal(entry: ModalEntry): void {
  if (stack.length === 0) window.addEventListener('keydown', onKeyDown);
  const lockedAt = entry.alwaysOnTop ? -1 : stack.findIndex((m) => m.alwaysOnTop);
  stack.splice(lockedAt === -1 ? stack.length : lockedAt, 0, entry);
  const owner = top()!;
  if (!owner.el.contains(document.activeElement)) {
    const target = owner === entry ? owner.el : (focusableIn(owner.el)[0] ?? owner.el);
    target.focus({ preventScroll: true });
  }
}

export function removeModal(entry: ModalEntry): void {
  const wasTop = top() === entry;
  stack.splice(stack.indexOf(entry), 1);
  if (stack.length === 0) window.removeEventListener('keydown', onKeyDown);
  if (!wasTop) return;
  const active = document.activeElement;
  // Something else took the focus on purpose: leave it there.
  if (active && active !== document.body && !entry.el.contains(active)) return;
  const below = top();
  const usable = (el: HTMLElement): boolean => {
    if (!el.isConnected || el.matches(':disabled')) return false;
    if (below) return below.el.contains(el);
    // Not in a dialog that is closing along with this one.
    return el.closest('[aria-modal="true"]') === null;
  };
  (entry.openers.find(usable) ?? below?.el)?.focus({ preventScroll: true });
}

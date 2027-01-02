import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { currentOpeners, pushModal, removeModal, type ModalEntry } from './modalStack';

const TitleId = createContext<string | undefined>(undefined);

interface ModalProps {
  // Called on Escape and on a backdrop click. Leave it out for a dialog the
  // user must go through (lock screen, one-time recovery codes).
  onClose?: () => void;
  closeOnBackdrop?: boolean;
  // Stays above, and keeps the keyboard from, dialogs that open later.
  alwaysOnTop?: boolean;
  // Classes of the full-screen backdrop, which also places the panel.
  className?: string;
  children: ReactNode;
}

// The one modal dialog of the app: traps Tab, gives focus back to the opener,
// closes on Escape, and takes its accessible name from the <ModalTitle>
// inside it. Render it only while open. Focus starts on the `autoFocus`
// field if there is one, else on the dialog itself.
export function Modal({
  onClose,
  closeOnBackdrop = true,
  alwaysOnTop = false,
  className = 'fixed inset-0 z-50 flex items-center justify-center px-4 bg-ink-950/70 backdrop-blur-xs',
  children,
}: ModalProps): JSX.Element {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [openers] = useState(currentOpeners);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    const entry: ModalEntry = { el: ref.current!, alwaysOnTop, openers, close: () => onCloseRef.current };
    pushModal(entry);
    return () => removeModal(entry);
  }, [alwaysOnTop, openers]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={`outline-hidden focus-visible:ring-0 ${className}`}
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose?.();
      }}
    >
      <TitleId.Provider value={titleId}>{children}</TitleId.Provider>
    </div>
  );
}

// Names the surrounding <Modal>. Exactly one must be rendered at a time.
export function ModalTitle({
  as: Tag = 'h2',
  className,
  children,
}: {
  as?: 'h1' | 'h2' | 'div' | 'span';
  className?: string;
  children: ReactNode;
}): JSX.Element {
  return <Tag id={useContext(TitleId)} className={className}>{children}</Tag>;
}

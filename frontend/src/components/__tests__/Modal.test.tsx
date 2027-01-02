import { useState, type ReactNode } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Modal, ModalTitle } from '../Modal';

// A page with one opener button and a dialog it opens.
function Page({ children, onClose }: { children?: ReactNode; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      <button>behind</button>
      {open && (
        <Modal onClose={() => { onClose?.(); setOpen(false); }}>
          <ModalTitle>Settings</ModalTitle>
          {children ?? (
            <>
              <button>first</button>
              <button disabled>off</button>
              <button>last</button>
              <button disabled>off too</button>
            </>
          )}
        </Modal>
      )}
    </>
  );
}

const button = (name: string) => screen.getByRole('button', { name });

describe('Modal', () => {
  it('is a modal dialog named by its title', () => {
    render(<Modal onClose={vi.fn()}><ModalTitle>Merge accounts</ModalTitle></Modal>);
    const dialog = screen.getByRole('dialog', { name: 'Merge accounts' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', screen.getByText('Merge accounts').id);
  });

  it('takes focus on open and gives it back to the opener on close', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('open'));
    expect(screen.getByRole('dialog')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button('open')).toHaveFocus();
  });

  it('leaves focus on an autofocused field, and still restores the opener', async () => {
    const user = userEvent.setup();
    render(<Page><input aria-label="name" autoFocus /></Page>);
    await user.click(button('open'));
    expect(screen.getByLabelText('name')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(button('open')).toHaveFocus();
  });

  it('cycles Tab inside the dialog in both directions, skipping disabled controls', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('open'));
    await user.tab({ shift: true });
    expect(button('last')).toHaveFocus();
    await user.tab();
    expect(button('first')).toHaveFocus();
    await user.tab({ shift: true });
    expect(button('last')).toHaveFocus();
  });

  it('brings Tab back inside when focus was lost to the page', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('open'));
    button('behind').focus();
    await user.tab();
    expect(button('first')).toHaveFocus();
  });

  it('keeps focus on the dialog when it holds nothing focusable', async () => {
    const user = userEvent.setup();
    render(<Page><p>text</p></Page>);
    await user.click(button('open'));
    await user.tab();
    expect(screen.getByRole('dialog')).toHaveFocus();
  });

  it('closes on a backdrop click but not on a click inside', async () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} />);
    await userEvent.click(button('open'));
    await userEvent.click(button('first'));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ignores backdrop clicks with closeOnBackdrop={false}, Escape still closes', async () => {
    const onClose = vi.fn();
    render(<Modal onClose={onClose} closeOnBackdrop={false}><ModalTitle>t</ModalTitle></Modal>);
    await userEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves Escape alone when something inside already handled it', () => {
    const onClose = vi.fn();
    render(
      <Modal onClose={onClose}>
        <ModalTitle>t</ModalTitle>
        <input aria-label="picker" onKeyDown={(e) => e.preventDefault()} />
      </Modal>,
    );
    fireEvent.keyDown(screen.getByLabelText('picker'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('only the top dialog answers Escape, and focus returns to the one below', async () => {
    const user = userEvent.setup();
    function Nested() {
      const [inner, setInner] = useState(false);
      return (
        <>
          <button onClick={() => setInner(true)}>delete</button>
          {inner && (
            <Modal onClose={() => setInner(false)}>
              <ModalTitle>Sure?</ModalTitle>
              <button>yes</button>
            </Modal>
          )}
        </>
      );
    }
    render(<Page><Nested /></Page>);
    await user.click(button('open'));
    await user.click(button('delete'));
    await user.tab();
    await user.tab();
    expect(button('yes')).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Sure?' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(button('delete')).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button('open')).toHaveFocus();
  });

  it('a click inside a nested dialog, or on its backdrop, does not close the outer one', async () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Modal onClose={outer}>
        <ModalTitle>outer</ModalTitle>
        <Modal onClose={inner}><ModalTitle>inner</ModalTitle></Modal>
      </Modal>,
    );
    await userEvent.click(screen.getByText('inner'));
    await userEvent.click(screen.getByRole('dialog', { name: 'inner' }));
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it('restores the first opener when one dialog replaces another', async () => {
    const user = userEvent.setup();
    function Swap() {
      const [step, setStep] = useState(0);
      return (
        <>
          <button onClick={() => setStep(1)}>open</button>
          {step === 1 && (
            <Modal key="a" onClose={() => setStep(0)}>
              <ModalTitle>a</ModalTitle>
              <button onClick={() => setStep(2)}>next</button>
            </Modal>
          )}
          {step === 2 && <Modal key="b" onClose={() => setStep(0)}><ModalTitle>b</ModalTitle></Modal>}
        </>
      );
    }
    render(<Swap />);
    await user.click(button('open'));
    await user.click(button('next'));
    expect(screen.getByRole('dialog', { name: 'b' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(button('open')).toHaveFocus();
  });

  it('restores the page opener when a dialog and the confirmation over it close together', async () => {
    const user = userEvent.setup();
    function Both() {
      const [state, setState] = useState<'none' | 'outer' | 'both'>('none');
      return (
        <>
          <button onClick={() => setState('outer')}>open</button>
          {state !== 'none' && (
            <Modal onClose={() => setState('none')}>
              <ModalTitle>outer</ModalTitle>
              <button onClick={() => setState('both')}>delete</button>
              {state === 'both' && (
                <Modal onClose={() => setState('outer')}>
                  <ModalTitle>inner</ModalTitle>
                  <button onClick={() => setState('none')}>yes</button>
                </Modal>
              )}
            </Modal>
          )}
        </>
      );
    }
    render(<Both />);
    await user.click(button('open'));
    await user.click(button('delete'));
    await user.click(button('yes'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button('open')).toHaveFocus();
  });

  it('without onClose, neither Escape nor the backdrop does anything', async () => {
    render(<Modal><ModalTitle>Locked</ModalTitle></Modal>);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('dialog'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('an alwaysOnTop dialog keeps focus and keys when another opens beneath it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const lock = (
      <Modal key="lock" alwaysOnTop>
        <ModalTitle>Locked</ModalTitle>
        <input aria-label="password" autoFocus />
      </Modal>
    );
    const { rerender } = render(<>{lock}</>);
    rerender(
      <>
        {lock}
        <Modal key="late" onClose={onClose}>
          <ModalTitle>Late</ModalTitle>
          <button autoFocus>ok</button>
        </Modal>
      </>,
    );
    expect(screen.getByLabelText('password')).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText('password')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });
});

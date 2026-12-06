import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmDialog } from '../ConfirmDialog';

function renderDialog(over: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConfirmDialog
      open
      title="Delete account?"
      confirmLabel="Delete"
      cancelLabel="Keep"
      destructive
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...over}
    />,
  );
  return { onConfirm, onCancel };
}

describe('ConfirmDialog keyboard', () => {
  it('Enter on a focused Cancel button cancels instead of confirming', async () => {
    const user = userEvent.setup();
    const { onConfirm, onCancel } = renderDialog();
    screen.getByRole('button', { name: 'Keep' }).focus();

    await user.keyboard('{Enter}');

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Enter on the auto-focused confirm button confirms once', async () => {
    const user = userEvent.setup();
    const { onConfirm, onCancel } = renderDialog();
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus();

    await user.keyboard('{Enter}');

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('Enter with nothing in the dialog focused does not confirm', async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderDialog();
    (document.activeElement as HTMLElement).blur();

    await user.keyboard('{Enter}');

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Escape cancels', async () => {
    const user = userEvent.setup();
    const { onConfirm, onCancel } = renderDialog();

    await user.keyboard('{Escape}');

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Enter while busy does not confirm', async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderDialog({ busy: true });

    await user.keyboard('{Enter}');

    expect(onConfirm).not.toHaveBeenCalled();
  });
});

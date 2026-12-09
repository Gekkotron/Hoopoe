import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LoginTotpStep } from '../LoginTotpStep';
import { ApiError } from '../../api/client';
import { pinLocale } from '../../test/i18n';

pinLocale('settings');

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../api/client';
const apiMock = vi.mocked(api);

function renderStep() {
  const onAuthed = vi.fn();
  const onSessionExpired = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <LoginTotpStep onAuthed={onAuthed} onSessionExpired={onSessionExpired} />
    </QueryClientProvider>,
  );
  return { onAuthed, onSessionExpired };
}

const codeInput = () => screen.getByLabelText('Code à 6 chiffres');
const submitButton = () => screen.getByRole('button', { name: 'Vérifier' });

beforeEach(() => {
  apiMock.mockReset();
});

describe('LoginTotpStep', () => {
  it('keeps only digits, caps the code at 6 and enables submit at 6', async () => {
    renderStep();
    const user = userEvent.setup();
    expect(submitButton()).toBeDisabled();

    await user.type(codeInput(), '12a3-45');
    expect(codeInput()).toHaveValue('12345');
    expect(submitButton()).toBeDisabled();

    await user.type(codeInput(), '678');
    expect(codeInput()).toHaveValue('123456');
    expect(submitButton()).toBeEnabled();
  });

  it('verifies the code and hands the user to onAuthed', async () => {
    const user = { id: 7, username: 'alice' };
    apiMock.mockResolvedValueOnce({ user });
    const { onAuthed, onSessionExpired } = renderStep();

    await userEvent.type(codeInput(), '123456');
    await userEvent.click(submitButton());

    await waitFor(() => expect(onAuthed).toHaveBeenCalled());
    expect(onAuthed.mock.calls[0]![0]).toEqual({ user });
    expect(apiMock).toHaveBeenCalledWith('/api/auth/2fa/verify', {
      method: 'POST',
      json: { code: '123456' },
    });
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('shows "invalid code" on a 401 invalid code and stays on the step', async () => {
    apiMock.mockRejectedValueOnce(new ApiError('nope', 401, { error: 'invalid code' }));
    const { onAuthed, onSessionExpired } = renderStep();

    await userEvent.type(codeInput(), '000000');
    await userEvent.click(submitButton());

    expect(await screen.findByText('Code invalide.')).toBeInTheDocument();
    expect(onAuthed).not.toHaveBeenCalled();
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('treats any other 401 as an expired half-auth session', async () => {
    apiMock.mockRejectedValueOnce(new ApiError('nope', 401, { error: 'no pending login' }));
    const { onSessionExpired } = renderStep();

    await userEvent.type(codeInput(), '000000');
    await userEvent.click(submitButton());

    await waitFor(() =>
      expect(onSessionExpired).toHaveBeenCalledWith('Session expirée. Veuillez vous reconnecter.'),
    );
    expect(screen.queryByText('Code invalide.')).not.toBeInTheDocument();
  });

  it('shows the rate-limit message on a 429', async () => {
    apiMock.mockRejectedValueOnce(new ApiError('slow down', 429, null));
    renderStep();

    await userEvent.type(codeInput(), '000000');
    await userEvent.click(submitButton());

    expect(
      await screen.findByText('Trop de tentatives. Patientez quelques minutes avant de réessayer.'),
    ).toBeInTheDocument();
  });

  it('falls back to "invalid code" on a non-API failure', async () => {
    apiMock.mockRejectedValueOnce(new TypeError('network down'));
    renderStep();

    await userEvent.type(codeInput(), '000000');
    await userEvent.click(submitButton());

    expect(await screen.findByText('Code invalide.')).toBeInTheDocument();
  });

  it('switches to a free-text recovery code and back, clearing the field and the error', async () => {
    apiMock.mockRejectedValueOnce(new ApiError('nope', 401, { error: 'invalid code' }));
    renderStep();
    const user = userEvent.setup();

    await user.type(codeInput(), '000000');
    await user.click(submitButton());
    expect(await screen.findByText('Code invalide.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Utiliser un code de récupération' }));
    const recovery = screen.getByLabelText('Code de récupération');
    expect(recovery).toHaveValue('');
    expect(screen.queryByText('Code invalide.')).not.toBeInTheDocument();

    await user.type(recovery, 'abcd-efgh');
    expect(recovery).toHaveValue('abcd-efgh');

    apiMock.mockResolvedValueOnce({ user: { id: 1, username: 'a' } });
    await user.click(submitButton());
    await waitFor(() =>
      expect(apiMock).toHaveBeenLastCalledWith('/api/auth/2fa/verify', {
        method: 'POST',
        json: { code: 'abcd-efgh' },
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Utiliser un code TOTP' }));
    expect(codeInput()).toHaveValue('');
  });

  it('logs out and returns to step 1 from the escape-hatch link', async () => {
    apiMock.mockResolvedValueOnce({ ok: true });
    const { onSessionExpired } = renderStep();

    await userEvent.click(
      screen.getByRole('button', { name: 'Se déconnecter et revenir en arrière' }),
    );

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledWith(''));
    expect(apiMock).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
  });

  it('still returns to step 1 when the logout request fails', async () => {
    apiMock.mockRejectedValueOnce(new Error('offline'));
    const { onSessionExpired } = renderStep();

    await userEvent.click(
      screen.getByRole('button', { name: 'Se déconnecter et revenir en arrière' }),
    );

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledWith(''));
  });
});

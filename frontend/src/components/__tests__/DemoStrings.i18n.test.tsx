import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import i18n from '../../i18n';
import { pinLocale } from '../../test/i18n';
import { DemoUnavailableState } from '../StateBlocks';
import { DemoUnavailableModal } from '../DemoUnavailableModal';
import { showDemoUnavailable } from '../demoUnavailable';

pinLocale('common');

describe('DemoUnavailableState', () => {
  it('renders French by default', () => {
    render(<DemoUnavailableState />);
    expect(screen.getByText('Démo')).toBeInTheDocument();
    expect(screen.getByText('Non disponible dans la démo')).toBeInTheDocument();
    expect(screen.getByText(/Cette section a besoin du back-end Hoopoe/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Comment installer' })).toBeInTheDocument();
  });

  it('renders English with no French', async () => {
    await i18n.changeLanguage('en');
    const { container } = render(<DemoUnavailableState />);
    expect(screen.getByText('Demo')).toBeInTheDocument();
    expect(screen.getByText('Not available in the demo')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'How to install' })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Démo|Non disponible|Comment installer|back-end Hoopoe pour/);
  });
});

describe('DemoUnavailableModal', () => {
  it('renders English with the feature name and no French', async () => {
    await i18n.changeLanguage('en');
    render(<DemoUnavailableModal />);
    act(() => showDemoUnavailable('Bank sync'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Not available in the demo');
    expect(dialog.textContent).toContain('Bank sync is not available in the demo.');
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'How to install' })).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/Non disponible|Fermer|Installez|démo/);
  });

  it('renders the generic English sentence without a feature', async () => {
    await i18n.changeLanguage('en');
    render(<DemoUnavailableModal />);
    act(() => showDemoUnavailable());
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('This feature is not available in the demo.');
  });

  it('keeps the French copy', async () => {
    render(<DemoUnavailableModal />);
    act(() => showDemoUnavailable('La synchro'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain("La synchro n'est pas disponible dans la démo.");
    expect(screen.getByRole('button', { name: 'Fermer' })).toBeInTheDocument();
  });
});

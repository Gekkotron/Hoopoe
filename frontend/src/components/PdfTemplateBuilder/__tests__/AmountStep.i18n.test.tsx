import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import i18n from '../../../i18n';
import { pinLocale } from '../../../test/i18n';
import { AmountStep } from '../AmountStep';

pinLocale('pdf-template');

function renderStep(mode: 'signed' | 'pair') {
  const noop = vi.fn();
  return render(
    <AmountStep
      page={{ pngBase64: '', widthPt: 100, heightPt: 100 } as never}
      amountMode={mode} onAmountModeChange={noop}
      signedCol={null} onSignedChange={noop} debitCol={null} onDebitChange={noop}
      creditCol={null} onCreditChange={noop} refsFor={() => []}
      label="" onLabelChange={noop} err={null}
    />,
  );
}

describe('AmountStep i18n', () => {
  it('renders English with no French', async () => {
    await i18n.changeLanguage('en');
    const { container } = renderStep('pair');
    expect(screen.getByText(/One column/)).toBeInTheDocument();
    expect(container.textContent).toContain('Draw the Debit column');
    expect(screen.getByPlaceholderText(/e\.g\./)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Une colonne|Tracez|Nom du template/);
  });
  it('renders French', () => {
    const { container } = renderStep('pair');
    expect(container.textContent).toContain('Tracez la colonne Débit');
  });
});

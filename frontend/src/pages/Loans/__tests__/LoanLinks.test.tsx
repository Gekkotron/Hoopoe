import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildSchedule } from '../../../../../backend/src/domain/loans/engine/index';
import { LoanDrawer } from '../LoanDrawer';
import { pinLocale } from '../../../test/i18n';
import type { Loan, LoanDetail, LoanLinks } from '../../../api/loans';
import type { Account } from '../../../api/types';

vi.mock('../../../api/loans', async (orig) => ({
  ...(await orig<typeof import('../../../api/loans')>()),
  getLoan: vi.fn(),
  getLoanLinks: vi.fn(),
  suggestLoanLinks: vi.fn(),
  associateLoanLinks: vi.fn(),
  loanLinkCandidates: vi.fn(),
  linkLoanTransaction: vi.fn(),
  unlinkLoanTransaction: vi.fn(),
}));
vi.mock('../../../lib/useReferenceData', async (orig) => ({
  ...(await orig<typeof import('../../../lib/useReferenceData')>()),
  useAccounts: () => ({ data: [{ id: 1, name: 'Courant' }, { id: 2, name: 'Livret' }] as Account[] }),
}));
import {
  associateLoanLinks,
  getLoan,
  getLoanLinks,
  linkLoanTransaction,
  loanLinkCandidates,
  suggestLoanLinks,
  unlinkLoanTransaction,
} from '../../../api/loans';

pinLocale('loans', 'common');

// 12 000 € at 0 % over 2026: 1 000 € on the 5th. Seen on 2026-03-20, so
// January → March are past instalments.
const loan: Loan = {
  id: 4, name: 'Auto', kind: 'auto', isSimulation: false, sourceLoanId: null, currency: 'EUR',
  principal: '12000.00', startDate: '2026-01-05', annualRate: '0', insuranceRate: '0',
  insuranceBasis: 'initial', fees: '0', periods: [], finalPeriod: { solve: 'payment', endDate: '2026-12' },
  earlyRepayments: [], createdAt: '', updatedAt: '',
};

function detail(l: Loan = loan): LoanDetail {
  const res = buildSchedule(l, '2026-03-20');
  if (!res.ok) throw new Error('fixture invalid');
  return { loan: l, schedule: res.schedule, summary: res.summary, warnings: res.warnings };
}

const janTx = { id: 70, accountId: 1, date: '2026-01-06', amount: '-1000.00', label: 'PRET AUTO 01' };
const linked: LoanLinks = {
  match: { accountId: 1, keyword: 'pret auto' },
  links: [{ instalmentDate: '2026-01-05', source: 'auto', transaction: janTx }],
};

function renderDrawer() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <LoanDrawer id={4} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getLoan).mockResolvedValue(detail());
  vi.mocked(getLoanLinks).mockResolvedValue(linked);
});

describe('LoanDrawer — linked transactions', () => {
  it('shows the rule, the matched count and a Transaction column', async () => {
    renderDrawer();
    expect(await screen.findByText('Échéances passées rattachées : 1 sur 3')).toBeInTheDocument();
    expect(screen.getByText(/Courant dont le libellé contient « pret auto »/)).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Opération' })).toBeInTheDocument();
    expect(screen.getByTitle('PRET AUTO 01')).toBeInTheDocument();
    // February and March are past and unlinked; April onwards is future.
    expect(screen.getAllByRole('button', { name: 'Rattacher…' })).toHaveLength(2);
  });

  it('does not count a link left on a date the edited terms no longer have', async () => {
    vi.mocked(getLoanLinks).mockResolvedValue({
      ...linked,
      links: [...linked.links, { instalmentDate: '2026-02-20', source: 'manual', transaction: { ...janTx, id: 71 } }],
    });
    renderDrawer();
    expect(await screen.findByText('Échéances passées rattachées : 1 sur 3')).toBeInTheDocument();
  });

  it('leaves out a past instalment with nothing to pay', async () => {
    // A total deferral without insurance: no debit can ever match February.
    const d = detail();
    d.schedule = d.schedule.map((r) => (r.date === '2026-02-05' ? { ...r, payment: '0.00', insurance: '0.00' } : r));
    vi.mocked(getLoan).mockResolvedValue(d);
    renderDrawer();
    expect(await screen.findByText('Échéances passées rattachées : 1 sur 2')).toBeInTheDocument();
    // Only March can still be linked by hand.
    expect(screen.getAllByRole('button', { name: 'Rattacher…' })).toHaveLength(1);
  });

  it('shows an unlink error and reloads the links', async () => {
    vi.mocked(unlinkLoanTransaction).mockRejectedValue(new Error('not found'));
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: /Détacher l'opération du/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Impossible de détacher l'opération : not found");
    await waitFor(() => expect(getLoanLinks).toHaveBeenCalledTimes(2));
  });

  it('clears the unlink error once an instalment is linked by hand', async () => {
    // The link was already removed elsewhere: the unlink 404s and the reload finds no link.
    vi.mocked(unlinkLoanTransaction).mockRejectedValue(new Error('not found'));
    vi.mocked(getLoanLinks).mockResolvedValueOnce(linked).mockResolvedValue({ ...linked, links: [] });
    vi.mocked(loanLinkCandidates).mockResolvedValue({ candidates: [janTx] });
    vi.mocked(linkLoanTransaction).mockResolvedValue({
      link: { instalmentDate: '2026-01-05', source: 'manual', transaction: janTx },
    });
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: /Détacher l'opération du/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Impossible de détacher l'opération");
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Rattacher…' })).toHaveLength(3));
    await userEvent.click(screen.getAllByRole('button', { name: 'Rattacher…' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: /Opération de l'échéance du/ });
    await userEvent.click(await within(dialog).findByRole('button', { name: /PRET AUTO 01/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Opération de l'échéance du/ })).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('clears the unlink error once debits are associated', async () => {
    vi.mocked(unlinkLoanTransaction).mockRejectedValue(new Error('not found'));
    vi.mocked(suggestLoanLinks).mockResolvedValue({
      suggestions: [{ instalmentDate: '2026-01-05', expected: '1000.00', transaction: janTx }],
    });
    vi.mocked(associateLoanLinks).mockResolvedValue(linked);
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: /Détacher l'opération du/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Impossible de détacher l'opération");
    await userEvent.click(screen.getByRole('button', { name: 'Rattacher les opérations' }));
    const dialog = screen.getByRole('dialog', { name: 'Rattacher les prélèvements du prêt' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Chercher' }));
    await within(dialog).findByRole('checkbox', { name: /PRET AUTO 01/ });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rattacher (1)' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rattacher les prélèvements du prêt' })).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('still shows an unlink error that fails after another instalment is linked', async () => {
    // January's unlink is still pending while February is linked by hand.
    let failUnlink!: (e: Error) => void;
    vi.mocked(unlinkLoanTransaction).mockReturnValue(new Promise((_, reject) => { failUnlink = reject; }));
    const febTx = { id: 77, accountId: 1, date: '2026-02-07', amount: '-1000.00', label: 'VIR BANQUE' };
    vi.mocked(loanLinkCandidates).mockResolvedValue({ candidates: [febTx] });
    vi.mocked(linkLoanTransaction).mockResolvedValue({
      link: { instalmentDate: '2026-02-05', source: 'manual', transaction: febTx },
    });
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: /Détacher l'opération du/ }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Rattacher…' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: /Opération de l'échéance du/ });
    await userEvent.click(await within(dialog).findByRole('button', { name: /VIR BANQUE/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Opération de l'échéance du/ })).toBeNull());
    failUnlink(new Error('server down'));
    expect(await screen.findByRole('alert')).toHaveTextContent("Impossible de détacher l'opération : server down");
  });

  it('unlinks an instalment', async () => {
    vi.mocked(unlinkLoanTransaction).mockResolvedValue({ ok: true });
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: /Détacher l'opération du/ }));
    expect(unlinkLoanTransaction).toHaveBeenCalledWith(4, 70);
  });

  it('links one instalment by hand from its candidates', async () => {
    vi.mocked(loanLinkCandidates).mockResolvedValue({
      candidates: [{ id: 77, accountId: 1, date: '2026-02-07', amount: '-1000.00', label: 'VIR BANQUE' }],
    });
    vi.mocked(linkLoanTransaction).mockResolvedValue({
      link: { instalmentDate: '2026-02-05', source: 'manual', transaction: { id: 77, accountId: 1, date: '2026-02-07', amount: '-1000.00', label: 'VIR BANQUE' } },
    });
    renderDrawer();
    await userEvent.click((await screen.findAllByRole('button', { name: 'Rattacher…' }))[0]!);
    expect(loanLinkCandidates).toHaveBeenCalledWith(4, '2026-02-05');
    const dialog = await screen.findByRole('dialog', { name: /Opération de l'échéance du/ });
    await userEvent.click(await within(dialog).findByRole('button', { name: /VIR BANQUE/ }));
    expect(linkLoanTransaction).toHaveBeenCalledWith(4, '2026-02-05', 77);
  });

  it('associates the suggested debits by account and keyword', async () => {
    vi.mocked(getLoanLinks).mockResolvedValue({ match: null, links: [] });
    vi.mocked(suggestLoanLinks).mockResolvedValue({
      suggestions: [{ instalmentDate: '2026-01-05', expected: '1000.00', transaction: janTx }],
    });
    vi.mocked(associateLoanLinks).mockResolvedValue(linked);
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: 'Rattacher les opérations' }));
    const dialog = screen.getByRole('dialog', { name: 'Rattacher les prélèvements du prêt' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Compte débité'), '1');
    await userEvent.type(within(dialog).getByLabelText('Le libellé contient'), 'pret auto');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Chercher' }));
    expect(suggestLoanLinks).toHaveBeenCalledWith(4, { accountId: 1, keyword: 'pret auto' });
    const box = await within(dialog).findByRole('checkbox', { name: /PRET AUTO 01/ });
    expect(box).toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rattacher (1)' }));
    expect(associateLoanLinks).toHaveBeenCalledWith(4, {
      accountId: 1, keyword: 'pret auto', links: [{ instalmentDate: '2026-01-05', transactionId: 70 }],
    });
  });

  it('saves only the rule when every suggestion is unticked, and says when nothing is found', async () => {
    vi.mocked(getLoanLinks).mockResolvedValue({ match: { accountId: 2, keyword: 'livret' }, links: [] });
    vi.mocked(suggestLoanLinks)
      .mockResolvedValueOnce({ suggestions: [] })
      .mockResolvedValueOnce({ suggestions: [{ instalmentDate: '2026-01-05', expected: '1000.00', transaction: janTx }] });
    vi.mocked(associateLoanLinks).mockResolvedValue({ match: { accountId: 2, keyword: 'livret' }, links: [] });
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: 'Rattacher les opérations' }));
    const dialog = screen.getByRole('dialog', { name: 'Rattacher les prélèvements du prêt' });
    expect(within(dialog).getByLabelText('Le libellé contient')).toHaveValue('livret');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Chercher' }));
    expect(await within(dialog).findByText('Aucun prélèvement trouvé pour les échéances non rattachées.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Chercher' }));
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /PRET AUTO 01/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer la règle' }));
    expect(associateLoanLinks).toHaveBeenCalledWith(4, { accountId: 2, keyword: 'livret', links: [] });
  });

  it('shows a search error and closes on cancel', async () => {
    vi.mocked(suggestLoanLinks).mockRejectedValue(new Error('boom'));
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: 'Rattacher les opérations' }));
    const dialog = screen.getByRole('dialog', { name: 'Rattacher les prélèvements du prêt' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Chercher' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('boom');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog', { name: 'Rattacher les prélèvements du prêt' })).toBeNull();
  });

  it('says when an instalment has no candidate, and closes the picker on cancel', async () => {
    vi.mocked(loanLinkCandidates).mockResolvedValue({ candidates: [] });
    renderDrawer();
    await userEvent.click((await screen.findAllByRole('button', { name: 'Rattacher…' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: /Opération de l'échéance du/ });
    expect(await within(dialog).findByText('Aucun débit à ± 15 jours de cette échéance.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog', { name: /Opération de l'échéance du/ })).toBeNull();
  });

  it('shows a link error in the picker', async () => {
    vi.mocked(loanLinkCandidates).mockResolvedValue({
      candidates: [{ id: 77, accountId: 1, date: '2026-02-07', amount: '-1000.00', label: 'VIR BANQUE' }],
    });
    vi.mocked(linkLoanTransaction).mockRejectedValue(new Error('already linked'));
    renderDrawer();
    await userEvent.click((await screen.findAllByRole('button', { name: 'Rattacher…' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: /Opération de l'échéance du/ });
    await userEvent.click(await within(dialog).findByRole('button', { name: /VIR BANQUE/ }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('already linked');
  });

  it('a simulation has no transactions section', async () => {
    vi.mocked(getLoan).mockResolvedValue(detail({ ...loan, isSimulation: true }));
    renderDrawer();
    expect(await screen.findByRole('heading', { name: 'Auto' })).toBeInTheDocument();
    expect(screen.queryByText('Opérations bancaires')).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Opération' })).toBeNull();
    expect(getLoanLinks).not.toHaveBeenCalled();
  });
});

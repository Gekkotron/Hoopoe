import type { Account } from '../../api/types';
import { lockedAmount } from '../Accounts/valuation-lib';

// An account belongs on the Placements chart iff it shows a "Placé" or
// "Bloqué" line on its card: investment-type accounts (Placé) and any
// account with locked funds (Bloqué). Plain unlocked savings — e.g. a
// Livret A — carry neither label and are excluded.
export const isPlacementAccount = (a: Account, today: string): boolean =>
  a.type === 'investment' || Math.abs(lockedAmount(a, today)) >= 0.005;

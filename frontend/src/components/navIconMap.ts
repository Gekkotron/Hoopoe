import {
  IconDashboard,
  IconTransactions,
  IconBudgets,
  IconRules,
  IconAccounts,
  IconImports,
  IconRecurrent,
  IconGoals,
  IconLoans,
} from './NavIcons';

export const navIcons = {
  dashboard: IconDashboard,
  transactions: IconTransactions,
  budgets: IconBudgets,
  rules: IconRules,
  accounts: IconAccounts,
  imports: IconImports,
  recurrent: IconRecurrent,
  goals: IconGoals,
  loans: IconLoans,
} as const;
export type NavIconName = keyof typeof navIcons;

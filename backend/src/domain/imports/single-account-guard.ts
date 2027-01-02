// An import writes every row into the one account picked for it, so a file
// that holds several accounts is rejected whole rather than silently merged.

const MAX_LISTED = 10;

export class MultiAccountFileError extends Error {
  readonly code = 'multi_account_file';

  constructor(readonly accounts: string[]) {
    const listed = accounts.slice(0, MAX_LISTED).join(', ') + (accounts.length > MAX_LISTED ? ', …' : '');
    super(`this file contains ${accounts.length} accounts (${listed}); nothing was imported, export one file per account`);
    this.name = 'MultiAccountFileError';
  }
}

export interface FileAccount {
  // What makes two blocks the same account.
  key: string;
  // How the account is named to the user.
  label: string;
}

export function assertSingleAccount(found: Iterable<FileAccount | null>): void {
  const byKey = new Map<string, string>();
  for (const a of found) {
    if (!a) continue;
    const key = a.key.replace(/\s+/g, '').toUpperCase();
    if (key && !byKey.has(key)) byKey.set(key, a.label.trim());
  }
  if (byKey.size > 1) throw new MultiAccountFileError([...byKey.values()]);
}

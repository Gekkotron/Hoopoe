import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import {
  accounts,
  accountFilenamePatterns,
  accountValuations,
  balanceCheckpoints,
  categories,
  categoryBudgets,
  fileImports,
  loanTransactions,
  loans,
  ruleSplits,
  rules,
  savingsGoalEvents,
  savingsGoals,
  transactions,
  transactionSplits,
} from '../../db/schema.js';
import { trimDecimal } from '../loans/record.js';
import { VERSION, fileImportKey } from '../../http/routes/backup/schema.js';
import { buildV5Sections, loadV5Rows } from './dump-v5.js';

// Emits a portable JSON dump using natural keys (account / category names).
// Multi-user safe: only the calling user's data is included. Shared by the
// manual export route and the scheduled remote-backup runner.
//
// Transfer rules are intentionally NOT emitted — they've been superseded by
// the `is_internal_transfer` flag on categories, and every restore of an
// old dump still re-inserts them via the optional schema field, so historic
// backups keep round-tripping cleanly.
export async function buildDump(uid: number) {
  {
    const [
      accs, cats, patterns, rls, txs, fimps, checkpoints, splits, budgets,
      goals, goalEvents, ruleSplitRows, valuations, loanRows, loanLinkRows, v5Rows,
    ] = await Promise.all([
      db.select().from(accounts).where(eq(accounts.userId, uid)),
      db.select().from(categories).where(eq(categories.userId, uid)),
      db.select().from(accountFilenamePatterns).where(eq(accountFilenamePatterns.userId, uid)),
      db.select().from(rules).where(eq(rules.userId, uid)),
      db.select().from(transactions).where(eq(transactions.userId, uid)),
      db.select().from(fileImports).where(eq(fileImports.userId, uid)),
      db.select().from(balanceCheckpoints).where(eq(balanceCheckpoints.userId, uid)),
      db
        .select()
        .from(transactionSplits)
        .innerJoin(transactions, eq(transactionSplits.transactionId, transactions.id))
        .where(eq(transactions.userId, uid))
        .then((rows) => rows.map((r) => r.transaction_splits)),
      db.select().from(categoryBudgets).where(eq(categoryBudgets.userId, uid)),
      db.select().from(savingsGoals).where(eq(savingsGoals.userId, uid)),
      db.select().from(savingsGoalEvents).where(eq(savingsGoalEvents.userId, uid)),
      db
        .select()
        .from(ruleSplits)
        .innerJoin(rules, eq(ruleSplits.ruleId, rules.id))
        .where(eq(rules.userId, uid))
        .then((rows) => rows.map((r) => r.rule_splits)),
      db.select().from(accountValuations).where(eq(accountValuations.userId, uid)),
      db.select().from(loans).where(eq(loans.userId, uid)),
      db
        .select()
        .from(loanTransactions)
        .innerJoin(loans, eq(loanTransactions.loanId, loans.id))
        .where(eq(loans.userId, uid))
        .then((rows) => rows.map((r) => r.loan_transactions)),
      loadV5Rows(uid),
    ]);
    const ruleSplitsByRule = new Map<number, Array<typeof ruleSplitRows[number]>>();
    for (const rs of ruleSplitRows) {
      const arr = ruleSplitsByRule.get(rs.ruleId) ?? [];
      arr.push(rs);
      ruleSplitsByRule.set(rs.ruleId, arr);
    }

    const accountById = new Map(accs.map((a) => [a.id, a]));
    const categoryById = new Map(cats.map((c) => [c.id, c]));
    const fileImportById = new Map(fimps.map((f) => [f.id, f]));

    // Disambiguates same-name sub-categories under different parents in the
    // downstream refs below (rules/transactions/splits/budgets).
    function categoryParentName(catId: number | null): string | null {
      if (catId == null) return null;
      const c = categoryById.get(catId);
      if (!c || c.parentId == null) return null;
      return categoryById.get(c.parentId)?.name ?? null;
    }
    const splitsByTx = new Map<number, Array<typeof splits[number]>>();
    for (const s of splits) {
      const arr = splitsByTx.get(s.transactionId) ?? [];
      arr.push(s);
      splitsByTx.set(s.transactionId, arr);
    }

    const v5 = buildV5Sections(v5Rows, { accs, txs, categoryById, accountById, categoryParentName });

    const dump = {
      version: VERSION,
      exportedAt: new Date().toISOString(),
      instance: 'hoopoe',
      counts: {
        accounts: accs.length,
        categories: cats.length,
        rules: rls.length,
        transactions: txs.length,
        accountFilenamePatterns: patterns.length,
        fileImports: fimps.length,
        balanceCheckpoints: checkpoints.length,
        budgets: budgets.length,
        ...v5.counts,
      },
      accounts: accs.map((a) => ({
        name: a.name,
        type: a.type,
        currency: a.currency,
        openingBalance: a.openingBalance,
        openingDate: a.openingDate,
        displayOrder: a.displayOrder,
        lockYears: a.lockYears,
      })),
      categories: cats.map((c) => ({
        name: c.name,
        kind: c.kind,
        color: c.color,
        parent: c.parentId ? categoryById.get(c.parentId)?.name ?? null : null,
        isDefault: c.isDefault,
        isInternalTransfer: c.isInternalTransfer,
        emoji: c.emoji,
      })),
      accountFilenamePatterns: patterns.map((p) => ({
        pattern: p.pattern,
        account: accountById.get(p.accountId)?.name ?? null,
        priority: p.priority,
      })),
      rules: rls.map((r) => {
        const rsRows = (ruleSplitsByRule.get(r.id) ?? []).slice().sort(
          (a, b) => a.position - b.position || a.id - b.id,
        );
        const splitsPayload = rsRows.length > 0
          ? rsRows.map((s) => ({
              category: s.categoryId != null ? categoryById.get(s.categoryId)?.name ?? null : null,
              categoryParent: categoryParentName(s.categoryId),
              percent: s.percent,
            }))
          : undefined;
        return {
          keyword: r.keyword,
          category: categoryById.get(r.categoryId)?.name ?? null,
          categoryParent: categoryParentName(r.categoryId),
          signConstraint: r.signConstraint,
          matchMode: r.matchMode,
          priority: r.priority,
          enabled: r.enabled,
          ...(splitsPayload ? { splits: splitsPayload } : {}),
        };
      }),
      transactions: txs.map((t) => {
        const src = t.sourceFileId ? fileImportById.get(t.sourceFileId) : undefined;
        const rows = splitsByTx.get(t.id) ?? [];
        return {
          account: accountById.get(t.accountId)?.name ?? null,
          date: t.date,
          amount: t.amount,
          rawLabel: t.rawLabel,
          normalizedLabel: t.normalizedLabel,
          memo: t.memo,
          notes: t.notes,
          fitid: t.fitid,
          dedupKey: t.dedupKey,
          category: t.categoryId ? categoryById.get(t.categoryId)?.name ?? null : null,
          categoryParent: categoryParentName(t.categoryId),
          categorySource: t.categorySource,
          transferGroupId: t.transferGroupId,
          sourceFileKey: src ? fileImportKey(src.filename, src.importedAt.toISOString()) : null,
          notDuplicate: t.notDuplicate,
          lockYears: t.lockYears,
          splits: rows.length === 0 ? undefined : rows.map((s) => ({
            category: s.categoryId ? categoryById.get(s.categoryId)?.name ?? null : null,
            categoryParent: categoryParentName(s.categoryId),
            amount: s.amount,
            memo: s.memo,
          })),
        };
      }),
      fileImports: fimps.map((f) => ({
        account: accountById.get(f.accountId)?.name ?? null,
        filename: f.filename,
        format: f.format,
        importedAt: f.importedAt.toISOString(),
        totalLines: f.totalLines,
        insertedCount: f.insertedCount,
        dedupSkipped: f.dedupSkipped,
        statedBalance: f.statedBalance,
        statedBalanceDate: f.statedBalanceDate,
      })),
      balanceCheckpoints: checkpoints.map((c) => ({
        account: accountById.get(c.accountId)?.name ?? null,
        checkpointDate: c.checkpointDate,
        expectedAmount: c.expectedAmount,
        note: c.note,
      })),
      budgets: budgets.map((b) => ({
        category: categoryById.get(b.categoryId)?.name ?? null,
        categoryParent: categoryParentName(b.categoryId),
        monthlyLimit: b.monthlyLimit,
        currency: b.currency,
        period: b.period,
        account: b.accountId != null ? (accountById.get(b.accountId)?.name ?? null) : null,
      })),
      savingsGoals: goals.map((g) => ({
        account: accountById.get(g.accountId)?.name ?? '',
        name: g.name,
        targetAmount: g.targetAmount,
        targetDate: g.targetDate,
        color: g.color,
        closedAt: g.closedAt ? g.closedAt.toISOString() : null,
      })),
      savingsGoalEvents: (() => {
        const goalById = new Map(goals.map((g) => [g.id, g]));
        return goalEvents.map((e) => {
          const g = goalById.get(e.goalId);
          return {
            account: g ? (accountById.get(g.accountId)?.name ?? '') : '',
            goal: g?.name ?? '',
            amount: e.amount,
            eventDate: e.eventDate,
            note: e.note,
          };
        });
      })(),
      accountValuations: valuations.map((v) => ({
        account: accountById.get(v.accountId)?.name ?? '',
        date: v.date,
        value: v.value,
        source: v.source,
      })),
      loans: (() => {
        const nameById = new Map(loanRows.map((l) => [l.id, l.name]));
        // Links point at their transaction by its index in `transactions`
        // above, like recurring series do.
        const txIndexById = new Map(txs.map((t, i) => [t.id, i]));
        const linksByLoan = new Map<number, Array<{ instalmentDate: string; tx: number; source: 'auto' | 'manual' }>>();
        for (const link of loanLinkRows) {
          const idx = txIndexById.get(link.transactionId);
          if (idx === undefined) continue;
          const arr = linksByLoan.get(link.loanId) ?? [];
          arr.push({ instalmentDate: link.instalmentDate, tx: idx, source: link.source === 'manual' ? 'manual' : 'auto' });
          linksByLoan.set(link.loanId, arr);
        }
        return loanRows.map((l) => ({
          name: l.name,
          kind: l.kind,
          isSimulation: l.isSimulation,
          sourceLoan: l.sourceLoanId !== null ? (nameById.get(l.sourceLoanId) ?? null) : null,
          currency: l.currency,
          principal: l.principal,
          startDate: l.startDate,
          annualRate: trimDecimal(l.annualRate),
          insuranceRate: trimDecimal(l.insuranceRate),
          insuranceBasis: l.insuranceBasis,
          insuranceAmount: l.insuranceMonthlyAmount,
          fees: l.fees,
          periods: l.periods,
          finalPeriod: l.finalPeriod,
          earlyRepayments: l.earlyRepayments,
          match: l.matchAccountId !== null && l.matchKeyword
            ? { account: accountById.get(l.matchAccountId)?.name ?? '', keyword: l.matchKeyword }
            : null,
          transactions: (linksByLoan.get(l.id) ?? []).sort((a, b) => a.instalmentDate.localeCompare(b.instalmentDate)),
          createdAt: l.createdAt.toISOString(),
          updatedAt: l.updatedAt.toISOString(),
        }));
      })(),
      ...v5.sections,
    };

    return dump;
  }
}

// Local-time stamp so multiple backups on the same second still stay distinct
// (rapid manual triggers, close-spaced schedules, tests). Shape:
//   hoopoe-backup-YYYY-MM-DD-HHMMSSmmm.enc.json
// where mmm is milliseconds. isBackupFilename below accepts both this newer
// 9-digit form and the historical 6-digit (seconds-only) form so pre-upgrade
// backups already sitting in destination folders keep listing correctly.
export function backupFilename(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  const stamp =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${pad3(now.getMilliseconds())}`;
  return `hoopoe-backup-${stamp}.enc.json`;
}

// Retention pruning filters on this before deleting ANYTHING — a foreign
// file sitting in the destination directory must never match. Accepts the
// 6-digit legacy stamp AND the 9-digit stamp so an upgrade doesn't strand
// older files outside the pruner's view; also accepts the pre-Hoopoe
// `athena-backup-` prefix so existing backups keep rotating cleanly after
// the rename.
export function isBackupFilename(name: string): boolean {
  return /^(athena|hoopoe)-backup-\d{4}-\d{2}-\d{2}-\d{6,9}\.enc\.json$/.test(name);
}

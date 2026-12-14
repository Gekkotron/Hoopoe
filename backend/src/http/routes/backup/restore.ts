import type { FastifyInstance } from 'fastify';
import { db } from '../../../db/client.js';
import { userId } from '../../plugins/auth.js';
import { wipeUserData } from './wipe.js';
import { restoreParkedDrafts, snapshotCarryOver } from './carry-over.js';
import { restoreLoans } from './restore-loans.js';
import {
  restoreEnvelopes,
  restoreFxRates,
  restorePdfTemplates,
  restoreRecurringSeries,
  restoreUserSettings,
} from './restore-v5.js';
import { BackupBody } from './schema.js';
import { decryptEnvelope, isEncryptedEnvelope } from './crypto.js';
import { flushSnapshots } from '../../../db/snapshotScheduler.js';
import { unlinkAttachmentFiles } from '../../../domain/attachments/orphans.js';
import {
  restoreAccounts,
  restoreBalanceCheckpoints,
  restoreBudgets,
  restoreCategoryTree,
  restoreFilenamePatterns,
  relinkBankAccounts,
  restoreRules,
} from './restore-steps.js';
import {
  restoreAccountValuations,
  restoreFileImports,
  restoreSavingsGoalsAndEvents,
  restoreTransactions,
} from './restore-transactions.js';

// REPLACE semantics, scoped to the calling user only. Wipes only the caller's
// rows (via WHERE user_id = $uid) and reinserts every row from the dump with
// that user_id stamped. Other users' data is untouched.
export function registerRestoreRoute(app: FastifyInstance): void {
  app.post('/api/backup/import', {
    bodyLimit: 50 * 1024 * 1024,
  }, async (req, reply) => {
    const uid = userId(req);
    // Encrypted (enc1) files arrive as the envelope plus a sibling
    // `passphrase` field. Decrypt-and-reparse happens BEFORE the wipe
    // transaction below, so a wrong passphrase can never destroy data.
    let payload: unknown = req.body;
    if (isEncryptedEnvelope(payload)) {
      const pass = (req.body as Record<string, unknown>).passphrase;
      if (typeof pass !== 'string' || pass.length < 8) {
        return reply.code(400).send({ error: 'passphrase required for an encrypted backup' });
      }
      try {
        payload = JSON.parse(decryptEnvelope(payload, pass));
      } catch {
        // Wrong passphrase, tampered file, or non-JSON plaintext — GCM
        // can't distinguish and neither should the client-facing error.
        return reply.code(400).send({ error: 'wrong passphrase or corrupted backup file' });
      }
    }
    const parsed = BackupBody.safeParse(payload);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid backup format',
        issues: parsed.error.issues,
      });
    }
    const dump = parsed.data;

    let orphanedAttachments: string[] = [];
    const result = await db.transaction(async (tx) => {
      // TRUNCATE when solo, per-user DELETEs otherwise — see wipe.ts for the
      // PGlite busy-wait rationale.
      // Nothing the dump does not carry is lost. Areas hanging off the
      // accounts/categories being replaced are read before the wipe and put
      // back below when the dump lacks them; user-only areas are only wiped
      // when the dump carries them (see carry-over.ts).
      const carry = await snapshotCarryOver(tx, uid, dump);
      const snapshot = await wipeUserData(tx, uid, {
        userSettings: dump.userSettings !== undefined,
        fxRates: dump.fxRates !== undefined,
        envelopeMonthHolds: dump.envelopeMonthHolds !== undefined,
      });
      orphanedAttachments = snapshot.attachmentPaths;

      const accountIdByName = await restoreAccounts(tx, uid, dump.accounts);
      const unlinkedBankAccounts = await relinkBankAccounts(tx, snapshot.bankLinks, accountIdByName);
      const cats = await restoreCategoryTree(tx, uid, dump.categories);
      await restoreFilenamePatterns(tx, uid, dump.accountFilenamePatterns, accountIdByName);
      const rulesResult = await restoreRules(tx, uid, dump.rules, cats);
      // transferRules were removed as a feature — any values present in an
      // older dump are silently dropped on restore.
      const checkpointsInserted = await restoreBalanceCheckpoints(tx, uid, dump.balanceCheckpoints ?? [], accountIdByName);
      const budgetsInserted = await restoreBudgets(tx, uid, dump.budgets ?? [], accountIdByName, cats, req.log);
      const { map: fileImportIdByKey, count: fileImportsInserted } =
        await restoreFileImports(tx, uid, dump.fileImports ?? [], accountIdByName);
      const txIdByDumpIndex = new Map<number, number>();
      const txCount = await restoreTransactions(
        tx, uid, dump.transactions, accountIdByName, cats, fileImportIdByKey, txIdByDumpIndex,
      );
      const goals = await restoreSavingsGoalsAndEvents(
        tx,
        uid,
        dump.savingsGoals ?? [],
        dump.savingsGoalEvents ?? [],
        accountIdByName,
      );
      const valuationsInserted = await restoreAccountValuations(
        tx,
        uid,
        dump.accountValuations ?? [],
        accountIdByName,
      );
      const loansInserted = await restoreLoans(tx, uid, dump.loans ?? [], accountIdByName, txIdByDumpIndex);
      const envelopes = await restoreEnvelopes(
        tx,
        uid,
        dump.envelopeAssignments ?? carry.envelopeAssignments ?? [],
        dump.envelopeCategorySettings ?? carry.envelopeCategorySettings ?? [],
        dump.envelopeMonthHolds ?? [],
        cats,
      );
      const series = await restoreRecurringSeries(
        tx, uid, dump.recurringSeries ?? carry.recurringSeries ?? [], cats, txIdByDumpIndex,
      );
      const templates = await restorePdfTemplates(
        tx, uid, dump.pdfStatementTemplates ?? carry.pdfStatementTemplates ?? [], accountIdByName,
      );
      const drafts = await restoreParkedDrafts(tx, uid, carry.pdfImportDrafts, accountIdByName);
      const fxInserted = await restoreFxRates(tx, uid, dump.fxRates ?? []);
      if (dump.userSettings) {
        await restoreUserSettings(tx, uid, dump.userSettings, snapshot, accountIdByName);
      }

      return {
        imported: {
          accounts: accountIdByName.size,
          categories: cats.categoryIdByPath.size,
          accountFilenamePatterns: dump.accountFilenamePatterns.length,
          rules: rulesResult.inserted,
          balanceCheckpoints: checkpointsInserted,
          budgets: budgetsInserted,
          transactions: txCount,
          fileImports: fileImportsInserted,
          savingsGoals: goals.goalsInserted,
          savingsGoalEvents: goals.eventsInserted,
          accountValuations: valuationsInserted,
          loans: loansInserted,
          envelopeAssignments: envelopes.assignmentsInserted,
          envelopeCategorySettings: envelopes.settingsInserted,
          envelopeMonthHolds: envelopes.holdsInserted,
          recurringSeries: series.inserted,
          pdfStatementTemplates: templates.inserted,
          pdfImportDrafts: drafts.inserted,
          fxRates: fxInserted,
          userSettings: dump.userSettings ? 1 : 0,
        },
        skipped: {
          rules: rulesResult.skippedSplits,
          savingsGoals: goals.goalsSkipped,
          savingsGoalEvents: goals.eventsSkipped,
          envelopeAssignments: envelopes.assignmentsSkipped,
          envelopeCategorySettings: envelopes.settingsSkipped,
          recurringSeries: series.skipped,
          recurringSeriesTransactions: series.linksSkipped,
          pdfStatementTemplates: templates.skipped,
          pdfImportDrafts: drafts.skipped,
        },
        unlinkedBankAccounts,
      };
    });

    // A restore replaces the entire dataset in one transaction — the
    // debounced onResponse hook (buildServer.ts) would still cover it on its
    // own 10s-60s schedule, but a restore is exactly the kind of
    // all-or-nothing event the spec wants captured immediately rather than
    // left exposed to that window. Fire-and-forget: flushSnapshots() is a
    // cheap no-op when snapshots aren't active, and the reply shouldn't wait
    // on the encrypt+write pipeline.
    void flushSnapshots();

    // The dump carries no attachments (they travel in their own archive), so
    // the wipe dropped every attachment row: remove the files now that the
    // restore has committed.
    await unlinkAttachmentFiles(orphanedAttachments, req.log);

    return reply.code(200).send(result);
  });
}

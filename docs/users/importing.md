---
title: Importing
sidebar_position: 3
---

# Importing

Importing is the core of Hoopoe. This page covers every format Hoopoe
accepts, the PDF template wizard (the piece most people find magical),
multi-account statement handling, deduplication, and what to do when
something doesn't import cleanly.

## Supported formats

| Format | How Hoopoe reads it |
|--------|---------------------|
| **OFX / QFX** | Bank-standard exchange format. Hoopoe parses SGML-style OFX in Latin-1 (Windows-1252) or UTF-8 — encoding is detected from the OFX header. Import is one drop-and-done step. |
| **CSV (French banks)** | Auto-detected separator (`;` or `,`), French date format `JJ/MM/AAAA`, French decimal comma. Header names are matched accent- and case-insensitively. Hoopoe expects a date column, a label column, and either a `Montant` column or a `Débit` + `Crédit` pair. |
| **Excel (`.xlsx`)** | Open XML spreadsheets. Same header-detection rules as CSV (date / label / `Montant` or `Débit`+`Crédit`). Real Excel date cells, Excel serial dates, and string dates are all recognised. The header row doesn't have to be the first row — the first 20 rows are scanned. Legacy binary `.xls` isn't supported; re-save as `.xlsx` in Excel or LibreOffice. |
| **CAMT.053 / CAMT.052** | ISO 20022 SEPA XML statements. Widely emitted by EU banks alongside PDF. One drop-and-done step. |
| **MT940 / `.sta` / `.swift`** | SWIFT pre-ISO 20022 bank-statement format. UTF-8 or Windows-1252, 2-digit years treated as 19xx when ≥ 80 else 20xx, bank reference from `:61:` used as the dedup fingerprint when present. |
| **QIF** | Quicken Interchange Format — exported by Quicken, GnuCash, Moneydance, and most legacy accounting apps. Bank, credit-card, cash, and asset/liability sections are supported. Investment sections aren't. Dates default to `MM/DD/YYYY` and flip to `DD/MM/YYYY` when a day > 12 forces disambiguation. |
| **BAI2** | US cash-management format (`.bai`, `.bai2`). Record types `01`/`02`/`03`/`16`/`88` are parsed; type codes `100–399` are credits and `400–699` are debits. The date comes from the `02` group header; amounts are read in cents. |
| **PDF** | Bank statements as PDF. First statement from a new bank walks through the template wizard (below). Later statements in the same format import automatically. |

You can drop a **single file**, **several files at once**, or **a
whole folder**. Files are processed sequentially and each one gets its
own one-line summary: inserted / skipped / needs-template / errored.

Prefer no files at all? [Bank sync](./bank-sync.md) can pull
transactions directly from your bank through the same import pipeline.

## Before you import

Create the destination account first (*Accounts → Add*). The
opening balance and opening date are mandatory — every reported balance
is computed as `opening_balance + SUM(amount WHERE date >= opening_date)`.

Optionally, add **filename patterns** on the same account tab. Hoopoe
matches the pattern against the file you drop and picks the target
account automatically, so you don't have to select one every time.

## OFX and CSV

Both are one-step. Drop the file on the Imports page; Hoopoe parses
it, runs categorization rules, and inserts new transactions. The
response reports inserted vs deduped counts.

**Encoding note (OFX):** French banks typically emit OFX in
Windows-1252. Hoopoe detects the encoding from the OFX header and
re-encodes to UTF-8 for the database. If your OFX file has garbled
accents in the label after import, that's a bug — please open an issue
with a redacted sample.

## The PDF template wizard

PDFs don't have a machine-readable transaction format the way OFX
does. Hoopoe solves this by asking you to **paint the transaction
zones once per bank format**, then reusing that template for every
future statement in the same format.

### First-time flow

1. Drop a PDF from a new bank on the Imports page.
2. Hoopoe opens the template wizard: your PDF on the left, three
   tools on the right — **Amount**, **Date**, **Label**.
3. Draw a rectangle over one occurrence of each of the three fields.
   You're teaching Hoopoe "amounts live in this column, dates in this
   column, labels in this column."
4. Hoopoe replays the template on the whole PDF and shows you the
   transactions it found. If they look right, save the template and
   import. If not, adjust the rectangles.

The template is stored per bank / statement format. The next statement
in the same format skips the wizard entirely.

### Multi-account PDF statements

Some banks emit a single PDF that contains multiple accounts (joint
statements, family bundles). Hoopoe handles this with **content-based
page filtering**:

- The template stores an "account anchor" — a text pattern that
  appears on pages belonging to your account.
- On import, Hoopoe keeps only the pages that match the anchor and
  filters out the rest.
- If pages are ambiguous, a **"mine / other account"** selector lets
  you assign them manually.

### Auto-recovery: when a template stops matching

Banks occasionally reword statement headers. If a saved template
stops finding transactions on a fresh statement, Hoopoe
**auto-recovers** by re-training the template against the new
statement — so you don't lose the wizard investment when your bank
ships a minor layout change.

## One account per file

Every transaction of a file goes into the one account you import it into.
An OFX / QFX, MT940, BAI2, CAMT or QIF file that holds **several accounts**
is therefore rejected: nothing is imported, and the message lists the
accounts found. Export one file per account from your bank and import each
into its own account. In the watch folder such an OFX / QFX file is renamed
`.failed`, with the reason in `.error.txt`.

Several statements of the **same** account in one file (one per day, for
example) import normally. A BAI2 or CAMT account that appears in two
currencies counts as two accounts. PDF statements work differently, see
[Multi-account PDF statements](#multi-account-pdf-statements).

## Deduplication

Every import checks new transactions against what's already in the
database. Duplicates are detected on a content signature (date,
amount, account, normalised label) and silently skipped.

The per-file summary shows a **"read but deduped"** count so you can
tell "the file had nothing new" from "the file was empty or broken."

Every import also writes an **audit row** — file name, hash, and
count of inserted / skipped / errored — so re-importing the same file
twice is safe and traceable. A "0 inserted" outcome on a re-import
means the dedup keys matched, not that something went wrong.

## Internal transfers

If you have two accounts and move money between them, both legs land
in your imports as ordinary expenses / incomes. To keep them from
inflating your income/expense totals, mark the category you assign
to those movements (for example "Épargne" or "Virement interne") as
an **internal transfer** in **Rules → Categories**. Transactions
sitting in such a category are excluded from monthly averages and
donut totals. The `transfer_group_id` column on transactions is kept
for historical grouping, but Hoopoe no longer auto-links mirror legs
during import.

## The watch folder (automatic imports)

If you'd rather skip the upload form entirely, set the
`WATCH_IMPORTS_DIR` environment variable on the backend (see
[Configuration](../reference/configuration.md)). Hoopoe then polls that
directory every 60 seconds and imports any statement dropped into a
subfolder named after the destination account — for example
`watch/Compte courant/mai-2026.pdf`. The folder-name match is case-
and accent-insensitive, and nothing is ever guessed: files at the root
or in a folder matching no account (or more than one) are left
untouched with a warning in the backend log.

Folders only match the accounts of one user. On a single-user install
that's you; with several users, set `WATCH_IMPORTS_USER` to the username
whose accounts the folders map to. Until it is set, a multi-user install
imports nothing from the watch folder, so a statement never lands in
someone else's account because their account has the same name.

Every file runs through the exact same pipeline as an upload —
deduplication, rules, transfer and recurring detection — and shows up
in the Imports list normally. The outcome is recorded by renaming the
file in place, so you can audit results from any file manager:
`.imported` on success (re-dropping the same statement is a safe
no-op thanks to dedup), `.failed` plus a sibling `.error.txt` with the
reason, or `.needs-template` for a PDF whose layout has no trained
template yet — train one once via the wizard, then re-drop the file.
A failure that isn't the file's fault (the database restarting, the
share briefly unreachable) renames nothing: the file stays as is and is
retried on the next poll.

Typical setup: export the folder from your NAS or share it over SMB,
mount it into the backend container, and save each month's statements
into the right account subfolder from any device in the house.

## Troubleshooting

**"The template wizard says it can't find transactions."**
Your rectangles are probably too tight. Amounts and dates need a
little horizontal padding; labels usually need a wider box.

**"pdfjs fragmented the text weirdly."**
Some PDFs render text in overlapping fragments. Hoopoe's parser
handles the common cases; if you hit an edge case, please open an
issue with a redacted sample statement.

**"My template used to work and stopped."**
Re-run the import — the auto-recovery re-train usually catches this.
If it doesn't, delete the template (*Settings → Templates*) and paint a
new one.

**"A transaction I want was deduped."**
Deduplication uses date + amount + account + normalised label. Two
legitimately different transactions with the same values on the same
day (rare but possible — think "two identical coffee purchases") can
collide. Add the second one manually.

**"0 inserted on a re-import — did it fail?"**
No. That's the dedup working. Compare the "read" count to the
"deduped" count in the summary: if they match, everything in the file
was already in the database.

## Where to go next

- **[Categorization](categorization.md)** — once transactions are in,
  categorize them.
- **[Attachments](attachments.md)** — attach the source receipt or PDF
  to any transaction so its paper trail stays with the row.
- **[Accounts & data](accounts-and-data.md)** — balance checkpoints
  cross-check your imports against your bank statements.
- **[Troubleshooting](troubleshooting.md)** — more failure modes.

← [Back to user docs](README.md)

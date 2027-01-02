import { describe, it, expect } from 'vitest';
import { parseOfx } from '../../src/domain/imports/ofx-parser.js';
import { parseMt940 } from '../../src/domain/imports/mt940-parser.js';
import { parseBai2 } from '../../src/domain/imports/bai2-parser.js';
import { parseCamt } from '../../src/domain/imports/camt-parser.js';
import { parseQif } from '../../src/domain/imports/qif-parser.js';
import { MultiAccountFileError } from '../../src/domain/imports/single-account-guard.js';
import { bai2File, camtFile, mt940File, ofxFile, qifFile } from '../helpers/multi-account-fixtures.js';

// A file holding several distinct accounts is rejected (T-185): its rows
// would otherwise all land in the one account picked at import.

function accountsOf(parse: () => unknown): string[] {
  try {
    parse();
  } catch (err) {
    if (err instanceof MultiAccountFileError) return err.accounts;
    throw err;
  }
  throw new Error('expected a MultiAccountFileError');
}

describe.each([
  ['OFX', parseOfx, ofxFile],
  ['MT940', parseMt940, mt940File],
  ['BAI2', parseBai2, bai2File],
  ['CAMT', parseCamt, camtFile],
  ['QIF', parseQif, qifFile],
] as const)('%s files and accounts', (_name, parse, file) => {
  it('rejects two distinct accounts and names them', () => {
    const found = accountsOf(() => parse(file(['11111111', '22222222'])));
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('11111111');
    expect(found[1]).toContain('22222222');
  });

  it('keeps importing several statements of the same account', () => {
    expect(parse(file(['11111111', '11111111']))).toHaveLength(2);
  });
});

describe('account identity details', () => {
  it('OFX: the counterparty account of a transfer is not a second account', () => {
    const file = ofxFile(['11111111']).toString('utf-8')
      .replace('<TRNAMT>', '<BANKACCTTO><ACCTID>99999999</BANKACCTTO><TRNAMT>');
    expect(parseOfx(Buffer.from(file))).toHaveLength(1);
  });

  it('OFX: a credit card and a bank account in one file are two accounts', () => {
    const card = '<CCSTMTRS><CCACCTFROM><ACCTID>4970XXXX</CCACCTFROM></CCSTMTRS>';
    const file = Buffer.concat([ofxFile(['11111111']), Buffer.from(card)]);
    expect(accountsOf(() => parseOfx(file))).toHaveLength(2);
  });

  it('CAMT: a non-IBAN account id counts', () => {
    const file = camtFile(['11111111', '22222222']).toString('utf-8')
      .replace(/<IBAN>(\d+)<\/IBAN>/g, '<Othr><Id>$1</Id></Othr>');
    expect(accountsOf(() => parseCamt(Buffer.from(file)))).toEqual(['11111111 EUR', '22222222 EUR']);
  });

  it('BAI2: one account number in two currencies is two accounts', () => {
    const file = bai2File(['11111111', '11111111']).toString('utf-8').replace('03,11111111,USD', '03,11111111,CAD');
    expect(accountsOf(() => parseBai2(Buffer.from(file)))).toHaveLength(2);
  });

  it('BAI2: a blank 03 currency inherits the group currency', () => {
    const file = bai2File(['11111111', '11111111']).toString('utf-8').replace('03,11111111,USD', '03,11111111,');
    expect(parseBai2(Buffer.from(file))).toHaveLength(2);
  });

  it('MT940: spacing differences in :25: are the same account', () => {
    expect(parseMt940(mt940File(['FR76 1111', 'FR761111']))).toHaveLength(2);
  });

  it('QIF: the account list of a full export does not count on its own', () => {
    const file = [
      '!Option:AutoSwitch', '!Account', 'NCompte A', 'TBank', '^', 'NCompte B', 'TBank', '^',
      '!Clear:AutoSwitch', '!Account', 'NCompte A', 'TBank', '^',
      '!Type:Bank', 'D06/15/2026', 'T-1.00', 'PX', '^',
    ].join('\n');
    expect(parseQif(Buffer.from(file))).toHaveLength(1);
  });

  it('the message lists the accounts and says what to do', () => {
    expect(() => parseMt940(mt940File(['11111111', '22222222']))).toThrow(
      'this file contains 2 accounts (11111111, 22222222); nothing was imported, export one file per account',
    );
  });
});

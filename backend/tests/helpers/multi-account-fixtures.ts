// Synthetic statements with one block per account id given. Repeating an id
// yields several statements of the same account. No real bank data.

const buf = (lines: string[]): Buffer => Buffer.from(lines.join('\n') + '\n', 'utf-8');
const day = (i: number): string => String(15 + i);

export function ofxFile(ids: string[]): Buffer {
  return buf([
    '<OFX><BANKMSGSRSV1>',
    ...ids.map((id, i) =>
      `<STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>30004\n<ACCTID>${id}\n<ACCTTYPE>CHECKING\n</BANKACCTFROM>` +
      `<BANKTRANLIST><STMTTRN><DTPOSTED>202606${day(i)}\n<TRNAMT>-1.00\n<FITID>F${i}\n<NAME>SHOP\n</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS>`),
    '</BANKMSGSRSV1></OFX>',
  ]);
}

export function mt940File(ids: string[]): Buffer {
  return buf(ids.flatMap((id, i) => [
    ':20:REF', `:25:${id}`, ':28C:1/1', ':60F:C260615EUR1000,00',
    `:61:2606${day(i)}D1,00NTRFNONREF`, ':86:SHOP', ':62F:C260616EUR999,00', '-',
  ]));
}

export function bai2File(ids: string[]): Buffer {
  return buf([
    '01,SENDERID,RECEIVERID,260615,0800,000001,80,1,2/',
    '02,RECEIVERID,SENDERID,1,260615,0800,USD,2/',
    ...ids.flatMap((id) => [`03,${id},USD,010,100000,,/`, '16,475,100,Z,,,SHOP/', '49,100000,3/']),
    '98,100000,1,5/',
    '99,100000,1,7/',
  ]);
}

export function camtFile(ids: string[]): Buffer {
  const stmts = ids.map((id, i) =>
    `<Stmt><Acct><Id><IBAN>${id}</IBAN></Id><Ccy>EUR</Ccy></Acct>` +
    `<Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-06-${day(i)}</Dt></BookgDt>` +
    `<NtryDtls><TxDtls><RltdPties><CdtrAcct><Id><IBAN>DE00OTHER${i}</IBAN></Id></CdtrAcct></RltdPties></TxDtls></NtryDtls></Ntry></Stmt>`);
  return buf([
    '<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>',
    ...stmts,
    '</BkToCstmrStmt></Document>',
  ]);
}

export function qifFile(ids: string[]): Buffer {
  return buf(ids.flatMap((id, i) => [
    '!Account', `N${id}`, 'TBank', '^',
    '!Type:Bank', `D06/${day(i)}/2026`, 'T-1.00', 'PSHOP', '^',
  ]));
}

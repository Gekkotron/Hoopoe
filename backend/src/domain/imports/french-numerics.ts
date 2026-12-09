export function parseFrenchDate(s: string): string {
  const m = s.trim().match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/);
  if (!m) throw new Error(`invalid French date: ${JSON.stringify(s)}`);
  const [, d, mo, yRaw] = m;
  const day = Number(d), month = Number(mo);
  if (month < 1 || month > 12) throw new Error(`invalid French date: ${JSON.stringify(s)}`);
  if (day < 1 || day > 31) throw new Error(`invalid French date: ${JSON.stringify(s)}`);
  let y = yRaw!;
  if (y.length === 2) y = (Number(y) >= 70 ? '19' : '20') + y;
  // Day <= 31 alone lets "31/02/2026" through; check the real month length.
  if (day > new Date(Date.UTC(Number(y), month, 0)).getUTCDate()) {
    throw new Error(`invalid French date: ${JSON.stringify(s)}`);
  }
  return `${y}-${mo!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
}

export function tryParseFrenchDate(s: string): string | null {
  try { return parseFrenchDate(s); } catch { return null; }
}

// ISO currency codes printed next to an amount on bank statements
// ("-12,34 EUR"). Whole-word only, so "12,5 EURO" still fails loudly.
const CURRENCY_CODE_RE = /\b(?:EUR|USD|GBP|CHF|CAD)\b/gi;

function stripCurrency(s: string): string {
  return s.replace(CURRENCY_CODE_RE, '').replace(/[€$\s ]/g, '').trim();
}

// French-first amount parser for semicolon CSVs and PDF statements. The
// decimal separator is decided per value, so a dot-decimal amount ("950.00")
// is never re-scaled by treating its dot as a thousands separator.
//
// Rules, after stripping currency symbols/codes and spaces:
//   - comma is the last separator → comma is the decimal point, and any dots
//     before it are thousands groups ("1.234,56" → 1234.56; "12,5" → 12.50).
//   - dot is the last separator and a comma precedes it → dot is the decimal
//     point, commas are thousands groups ("1,234.56" → 1234.56).
//   - dot only, exactly one, followed by 1 or 2 digits → decimal point
//     ("950.00" → 950.00; "950.5" → 950.50).
//   - dot only otherwise → thousands separator. This settles the ambiguous
//     "1.234" the French way: 1234.00, never 1.234.
// Thousands groups must be exactly three digits; anything else ("1.2345",
// "12.34,5", a date like "01.02.2026") is rejected rather than guessed.
export function parseFrenchAmount(s: string): string {
  if (!s || !s.trim()) return '';
  const v = stripCurrency(s);
  const invalid = () => new Error(`invalid amount: ${JSON.stringify(s)}`);

  const lastDot = v.lastIndexOf('.');
  const lastComma = v.lastIndexOf(',');
  let decimal: '.' | ',' | null = null;
  if (lastComma > lastDot) {
    decimal = ',';
  } else if (lastDot > lastComma) {
    if (lastComma !== -1 || /^-?\d+\.\d{1,2}$/.test(v)) decimal = '.';
  }

  let int = v;
  let frac = '';
  if (decimal) {
    const i = v.lastIndexOf(decimal);
    int = v.slice(0, i);
    frac = v.slice(i + 1);
    if (!/^\d+$/.test(frac)) throw invalid();
  }

  const thousands = decimal === '.' ? ',' : '.';
  if (int.includes(thousands)) {
    const grouped = thousands === '.' ? /^-?\d{1,3}(\.\d{3})+$/ : /^-?\d{1,3}(,\d{3})+$/;
    if (!grouped.test(int)) throw invalid();
    int = int.split(thousands).join('');
  }
  if (!/^-?\d+$/.test(int)) throw invalid();

  return Number(frac ? `${int}.${frac}` : int).toFixed(2);
}

export function tryParseFrenchAmount(s: string): string | null {
  try {
    const r = parseFrenchAmount(s);
    return r === '' ? null : r;
  } catch { return null; }
}

// Detect the decimal separator per value, so a mixed-locale CSV file
// doesn't corrupt period-decimal amounts. Unlike parseFrenchAmount, a lone
// comma followed by three digits ("1,234") is read as thousands here.
//
// Rules:
//   - both `.` and `,`: the last one is the decimal separator
//     ("1,234.56" → 1234.56;  "1.234,56" → 1234.56).
//   - only `.` or only `,`: if there's exactly one and it's followed by
//     1 or 2 digits, treat as decimal separator; otherwise thousands.
//   - neither: pure integer.
export function parseAmountAuto(s: string): string {
  if (!s || !s.trim()) return '';
  let v = stripCurrency(s);

  const hasDot = v.includes('.');
  const hasComma = v.includes(',');

  if (hasDot && hasComma) {
    if (v.lastIndexOf('.') > v.lastIndexOf(',')) {
      v = v.replace(/,/g, '');           // US: 1,234.56
    } else {
      v = v.replace(/\./g, '').replace(',', '.');  // FR: 1.234,56
    }
  } else if (hasDot) {
    const parts = v.split('.');
    if (parts.length === 2 && /^\d{1,2}$/.test(parts[1]!)) {
      // "950.00" — decimal point, leave untouched.
    } else if (parts.slice(1).every((p) => /^\d{3}$/.test(p))) {
      v = v.replace(/\./g, '');  // e.g. 12.345.678 → 12345678
    } else {
      throw new Error(`invalid amount: ${JSON.stringify(s)}`);
    }
  } else if (hasComma) {
    const parts = v.split(',');
    if (parts.length === 2 && /^\d{1,2}$/.test(parts[1]!)) {
      v = v.replace(',', '.');           // FR: 950,00
    } else if (parts.slice(1).every((p) => /^\d{3}$/.test(p))) {
      v = v.replace(/,/g, '');
    } else {
      throw new Error(`invalid amount: ${JSON.stringify(s)}`);
    }
  }

  if (!/^-?\d+(\.\d+)?$/.test(v)) {
    throw new Error(`invalid amount: ${JSON.stringify(s)}`);
  }
  return Number(v).toFixed(2);
}

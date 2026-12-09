// Exact decimal-string <-> integer fixed-point conversion for money maths.
// Postgres hands NUMERIC columns back as strings; going through Number()
// first loses the exact value (Number('1.15') * 100 === 114.99999999999999),
// so these helpers read the digits straight into a BigInt instead. Rounding
// is half away from zero, the same as Postgres round() on NUMERIC and the
// loan engine's roundHalfAway.

const DECIMAL_RE = /^([+-])?(\d*)(?:\.(\d*))?$/;

// a / b rounded half away from zero. b must be positive.
export function divRoundHalfAway(a: bigint, b: bigint): bigint {
  const q = a / b; // truncates toward zero
  const r = a % b; // same sign as a
  const twice = (r < 0n ? -r : r) * 2n;
  if (twice < b) return q;
  return a < 0n ? q - 1n : q + 1n;
}

// Parse a plain decimal string ("-1234.56", "0.1", "7") into an integer
// count of 10^-scale units. Extra decimals are rounded half away from zero.
// Throws on anything that isn't a plain decimal (exponents, NaN, empty).
export function parseFixed(s: string, scale: number): bigint {
  const m = DECIMAL_RE.exec(s.trim());
  const intPart = m?.[2] ?? '';
  const fracPart = m?.[3] ?? '';
  if (!m || (intPart === '' && fracPart === '')) {
    throw new Error(`not a decimal number: ${JSON.stringify(s)}`);
  }
  const negative = m[1] === '-';
  let units: bigint;
  if (fracPart.length <= scale) {
    units = BigInt((intPart || '0') + fracPart.padEnd(scale, '0'));
  } else {
    const digits = BigInt((intPart || '0') + fracPart);
    units = divRoundHalfAway(digits, 10n ** BigInt(fracPart.length - scale));
  }
  return negative ? -units : units;
}

export function toCents(s: string): bigint {
  return parseFixed(s, 2);
}

export function formatCents(cents: bigint): string {
  const sign = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

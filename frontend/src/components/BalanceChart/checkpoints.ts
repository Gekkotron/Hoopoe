import type { SeriesPoint } from './series';

export interface Checkpoint {
  date: string;
  expectedAmount: number;
  note?: string;
}

export interface CheckpointMark extends Checkpoint {
  actual: number;
  delta: number;
  drift: boolean;
  cx: number;
}

const CHECKPOINT_TOLERANCE = 0.01;

// Shared drift predicate — the Trend chart's diamonds and the Transactions
// table's bookmark both use it, so the two surfaces can never disagree on
// what counts as a diverged checkpoint.
export function isCheckpointDrifted(expected: number, actual: number): boolean {
  return Math.abs(expected - actual) >= CHECKPOINT_TOLERANCE;
}

// Attach each in-range checkpoint to its "actual" cumulative on that date.
// Banks aren't consistent about which balance they print on statement day D:
// some show start-of-day (before D's transactions), some show end-of-day
// (after). We compare the expected amount against BOTH and keep whichever
// matches better — so a checkpoint that lines up with either edge of the
// day does not falsely register drift. The diamond's X is a direct query
// of the caller-provided time-based scale, so the marker sits at the exact
// calendar X regardless of how densely surrounding buckets are spaced.
export function buildCheckpointMarks(
  data: SeriesPoint[],
  checkpoints: Checkpoint[] | undefined,
  xScale: (date: string) => number,
): CheckpointMark[] {
  if (!checkpoints?.length || data.length === 0) return [];
  const firstDate = data[0]!.date;
  const lastDate = data[data.length - 1]!.date;
  return checkpoints
    .filter(
      (c) =>
        c.date >= firstDate &&
        c.date <= lastDate &&
        Number.isFinite(c.expectedAmount),
    )
    .map((c) => {
      // Binary search for the latest bucket with bucket.date <= c.date
      // (end-of-day balance). Start-of-day = balance at the previous bucket
      // when the matched bucket is exactly c.date; otherwise the two are
      // equal (no transaction landed on that day).
      let lo = 0;
      let hi = data.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1;
        if (data[mid]!.date <= c.date) lo = mid;
        else hi = mid - 1;
      }
      const endOfDay = data[lo]!.value;
      const startOfDay =
        data[lo]!.date === c.date && lo > 0 ? data[lo - 1]!.value : endOfDay;
      const deltaEnd = c.expectedAmount - endOfDay;
      const deltaStart = c.expectedAmount - startOfDay;
      const useStart = Math.abs(deltaStart) < Math.abs(deltaEnd);
      const actual = useStart ? startOfDay : endOfDay;
      const delta = useStart ? deltaStart : deltaEnd;
      const drift = isCheckpointDrifted(c.expectedAmount, actual);
      const cx = xScale(c.date);
      return { ...c, actual, delta, drift, cx };
    });
}

// How close (in viewBox units, out of 1000) the pointer must be to a diamond.
const PROXIMITY_VB = 10;

// The checkpoint under a viewBox X, if any. Takes the pointer's own X rather
// than the snapped bucket's: on a time-based axis, a bucket close in date to a
// checkpoint can still be far in pixels when the surrounding data is sparse.
export function nearestMark(marks: CheckpointMark[], vbX: number): CheckpointMark | null {
  let closest: CheckpointMark | null = null;
  let closestDist = Infinity;
  for (const m of marks) {
    const d = Math.abs(m.cx - vbX);
    if (d < closestDist && d <= PROXIMITY_VB) {
      closest = m;
      closestDist = d;
    }
  }
  return closest;
}

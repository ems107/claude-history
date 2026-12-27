import type { ToolDiff } from '@claude-history/shared';
import { fileOfDiff } from './toolDiff.ts';

/**
 * One change, as something to look for in the file as it is NOW.
 *
 * Its line numbers are those of the moment it was made, and every later change
 * above it moved them — so the lines it wrote are what is looked for, and the
 * number only says which of several places to believe.
 */
export interface ChangeSpot {
  /** What it wrote, in runs of consecutive lines. */
  runs: string[][];
  /** The line it was on when it was made. */
  near: number;
}

const bare = (line: string) => line.replace(/\r$/, '');

export function spotOf(diff: ToolDiff | undefined, path: string): ChangeSpot | null {
  const hunks = (diff && fileOfDiff(diff, path))?.hunks ?? [];
  // A file it created is all of it: there is no place in it to go to.
  if (!diff || diff.newFileLines !== null || hunks.length === 0) return null;
  const runs: string[][] = [];
  let near = 0;
  for (const h of hunks) {
    let line = h.newStart;
    let run: string[] = [];
    for (const raw of [...h.lines, ' ']) {
      if (raw[0] === '+') {
        run.push(bare(raw.slice(1)));
        near ||= line;
      } else {
        if (run.some((l) => l.trim())) runs.push(run);
        run = [];
        // A change that only took lines away is where they were.
        if (raw[0] === '-') near ||= line;
      }
      if (raw[0] !== '-' && raw[0] !== '\\') line++;
    }
  }
  return near ? { runs, near } : null;
}

/** Where a run of lines is in the file: the nearest one to where it was. */
function find(lines: string[], run: string[], near: number): number | null {
  let best: number | null = null;
  for (let i = 0; i + run.length <= lines.length; i++) {
    if (lines[i] !== run[0] || !run.every((l, k) => lines[i + k] === l)) continue;
    if (best === null || Math.abs(i + 1 - near) < Math.abs(best - near)) best = i + 1;
  }
  return best;
}

/**
 * The lines of the file a change is in, or only roughly where when what it wrote
 * has been written over since. `exact` is what decides whether they are marked:
 * a band over lines the change never touched would be the panel saying something
 * false, and a scroll to about there is still better than the top of the file.
 */
export function locateSpot(text: string, spot: ChangeSpot): { line: number; endLine: number; exact: boolean } {
  const lines = text.split('\n').map(bare);
  for (const run of spot.runs) {
    const at = find(lines, run, spot.near);
    if (at !== null) return { line: at, endLine: at + run.length - 1, exact: true };
  }
  const line = Math.min(spot.near, lines.length);
  return { line, endLine: line, exact: false };
}

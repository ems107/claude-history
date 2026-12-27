import type { ToolDiff } from '@claude-history/shared';
import { fileOfDiff } from './toolDiff.ts';

/** Lines a change wrote one after another, and the line the first of them was on. */
interface Run {
  lines: string[];
  near: number;
}

/**
 * One change, as something to look for in the file as it is NOW.
 *
 * Its line numbers are those of the moment it was made, and every later change
 * above it moved them — so the lines it wrote are what is looked for, and the
 * number only says which of several places to believe.
 */
export interface ChangeSpot {
  runs: Run[];
  /** Where it was when it was made, for a change that cannot be found any more. */
  near: number;
}

const bare = (line: string) => line.replace(/\r$/, '');

/**
 * Blank lines are left out of both sides. They say nothing about where a change
 * is, and Claude Code leaves them out of what a Bash command changed, so lines
 * that follow one another there may have had one between them.
 */
export function spotOf(diff: ToolDiff | undefined, path: string): ChangeSpot | null {
  const file = diff ? fileOfDiff(diff, path) : null;
  const hunks = file?.hunks ?? [];
  // A file it created is all of it: there is no place in it to go to. A Write says
  // so by its line count, and a Bash command on the file.
  if (!diff || diff.newFileLines !== null || file?.created || hunks.length === 0) return null;
  const runs: Run[] = [];
  let near = 0;
  for (const h of hunks) {
    let line = h.newStart;
    let run: Run | null = null;
    for (const raw of h.lines) {
      if (raw[0] === '+') {
        near ||= line;
        const text = bare(raw.slice(1));
        if (text.trim()) {
          if (!run) runs.push((run = { lines: [], near: line }));
          run.lines.push(text);
        }
      } else {
        run = null;
        // A change that only took lines away is where they were.
        if (raw[0] === '-') near ||= line;
      }
      if (raw[0] !== '-' && raw[0] !== '\\') line++;
    }
  }
  return near ? { runs, near } : null;
}

/** Letters and digits enough in one line for it to be a line and not a `}` or a `return null;`. */
const TELLING = 16;

/** The file's lines with something in them, and where each one is. */
interface Written {
  text: string;
  n: number;
}

/**
 * Where a run is: the nearest of the places it occurs in to where it was. A run
 * with nothing telling in it has to be the only one there is, or the place is a
 * guess — and the nearest closing brace is nobody's change.
 */
function find(file: Written[], run: Run): { line: number; endLine: number } | null {
  const telling =
    run.lines.length > 2 || run.lines.some((l) => l.replace(/[^\p{L}\p{N}]/gu, '').length >= TELLING);
  let best: { line: number; endLine: number } | null = null;
  let places = 0;
  for (let i = 0; i + run.lines.length <= file.length; i++) {
    if (!run.lines.every((l, k) => file[i + k].text === l)) continue;
    places++;
    const at = { line: file[i].n, endLine: file[i + run.lines.length - 1].n };
    if (!best || Math.abs(at.line - run.near) < Math.abs(best.line - run.near)) best = at;
  }
  return telling || places === 1 ? best : null;
}

/**
 * The lines of the file a change is in, or only roughly where when what it wrote
 * has been written over since. `exact` is what decides whether they are marked:
 * a band over lines the change never touched would be the panel saying something
 * false, and a scroll to about there is still better than the top of the file.
 */
export function locateSpot(text: string, spot: ChangeSpot): { line: number; endLine: number; exact: boolean } {
  const lines = text.split('\n');
  const file = lines.map((l, i): Written => ({ text: bare(l), n: i + 1 })).filter((l) => l.text.trim());
  for (const run of spot.runs) {
    const at = find(file, run);
    if (at) return { ...at, exact: true };
  }
  const line = Math.min(spot.near, lines.length);
  return { line, endLine: line, exact: false };
}

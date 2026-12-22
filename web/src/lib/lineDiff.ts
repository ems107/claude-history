import type { ToolDiffFile } from '@claude-history/shared';
import { sequenceDiff } from './sequenceDiff.ts';

/** Unchanged lines kept around a change, as every diff here is drawn. */
const CONTEXT = 3;
/** Two files of 2,000 different lines each is past reading anyway. */
const MAX_CELLS = 4_000_000;

/**
 * Two texts nobody recorded a diff between, compared line by line, in the shape
 * a tool's recorded diff has — so the one renderer draws both.
 */
export function lineDiff(path: string, before: string, after: string): ToolDiffFile {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;

  const file: ToolDiffFile = { path, created: false, deleted: false, hunks: [], tooLarge: false };
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  if ((midA.length + 1) * (midB.length + 1) > MAX_CELLS) return { ...file, tooLarge: true };

  // Enough of the shared ends to give the first and the last change their context.
  const start = Math.max(0, head - CONTEXT);
  const lines = [
    ...a.slice(start, head).map((text) => ` ${text}`),
    ...sequenceDiff(midA, midB).map(({ kind, text }) => kind + text),
    ...a.slice(a.length - tail, a.length - tail + CONTEXT).map((text) => ` ${text}`),
  ];
  /** How many of those lines the side that lacks `sign` has. */
  const count = (from: number, to: number, sign: '+' | '-'): number =>
    lines.slice(from, to).filter((line) => line[0] !== sign).length;

  const changes = lines.flatMap((line, i) => (line[0] === ' ' ? [] : [i]));
  for (let first = 0, last = 0; first < changes.length; first = last + 1) {
    // Two changes whose contexts would touch are one hunk.
    for (last = first; changes[last + 1] - changes[last] <= CONTEXT * 2 + 1; ) last++;
    const from = Math.max(0, changes[first] - CONTEXT);
    const to = Math.min(lines.length, changes[last] + CONTEXT + 1);
    file.hunks.push({
      oldStart: start + 1 + count(0, from, '+'),
      oldLines: count(from, to, '+'),
      newStart: start + 1 + count(0, from, '-'),
      newLines: count(from, to, '-'),
      lines: lines.slice(from, to),
    });
  }
  return file;
}

import type { ToolDiffFile, ToolDiffHunk } from '@claude-history/shared';

/** Unchanged lines kept around a change, as every diff here is drawn. */
const CONTEXT = 3;
/** The table is quadratic. Two files of 2,000 different lines each is past reading anyway. */
const MAX_CELLS = 4_000_000;

type Op = { kind: ' ' | '-' | '+'; text: string };

/** The lines both share, in order, and what each side has between them. */
function compare(a: string[], b: string[]): Op[] {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const out: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ kind: ' ', text: a[i++] });
      j++;
    } else if (j >= b.length || (i < a.length && table[(i + 1) * width + j] >= table[i * width + j + 1])) {
      out.push({ kind: '-', text: a[i++] });
    } else {
      out.push({ kind: '+', text: b[j++] });
    }
  }
  return out;
}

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

  const same = (text: string): Op => ({ kind: ' ', text });
  // Enough of the shared ends to give the first and the last change their context.
  const lead = Math.min(head, CONTEXT);
  const ops: Op[] = [
    ...a.slice(head - lead, head).map(same),
    ...compare(midA, midB),
    ...a.slice(a.length - tail, a.length - tail + CONTEXT).map(same),
  ];

  let oldNo = head - lead + 1;
  let newNo = head - lead + 1;
  let hunk: ToolDiffHunk | null = null;
  /** Unchanged lines since the last change: past twice the context they part two hunks. */
  let quiet: string[] = [];
  const close = (): void => {
    if (!hunk) return;
    for (const text of quiet.slice(0, CONTEXT)) {
      hunk.lines.push(` ${text}`);
      hunk.oldLines++;
      hunk.newLines++;
    }
    file.hunks.push(hunk);
    hunk = null;
  };
  for (const op of ops) {
    if (op.kind === ' ') {
      quiet.push(op.text);
      oldNo++;
      newNo++;
      if (hunk && quiet.length > CONTEXT * 2) close();
      continue;
    }
    if (!hunk) {
      const before = quiet.slice(-CONTEXT);
      hunk = {
        oldStart: oldNo - before.length,
        oldLines: 0,
        newStart: newNo - before.length,
        newLines: 0,
        lines: [],
      };
      quiet = before;
    }
    for (const text of quiet) {
      hunk.lines.push(` ${text}`);
      hunk.oldLines++;
      hunk.newLines++;
    }
    quiet = [];
    hunk.lines.push(op.kind + op.text);
    if (op.kind === '-') {
      hunk.oldLines++;
      oldNo++;
    } else {
      hunk.newLines++;
      newNo++;
    }
  }
  close();
  return file;
}

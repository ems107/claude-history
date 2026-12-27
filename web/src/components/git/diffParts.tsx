import type { GitDiffLineKind, GitHunk } from '@claude-history/shared';
import { useMemo } from 'react';
import { pairedRuns, wordDiff, type WordSpan } from '../../lib/gitWordDiff.ts';

/** What a row of a diff looks like, whichever of the two hunks draws it. */
export const TONE: Record<GitDiffLineKind, string> = {
  ctx: 'text-[var(--text)]/70',
  add: 'bg-emerald-500/5 text-emerald-200/90',
  del: 'bg-red-500/5 text-red-200/90',
  conflict: 'bg-amber-500/10 text-amber-300',
  meta: 'text-[var(--text-dim)] italic',
};

export const SIGN: Record<GitDiffLineKind, string> = {
  ctx: ' ',
  add: '+',
  del: '−',
  conflict: '!',
  meta: '\\',
};

/** The mark inside a changed line. Spans, not the Highlight API: this DOM is ours and it is stable. */
export const MARK: Partial<Record<GitDiffLineKind, string>> = {
  add: 'rounded-[2px] bg-emerald-500/25',
  del: 'rounded-[2px] bg-red-500/25',
};

/**
 * How one row of a diff is named, inside one file.
 *
 * Exported because a second feature now names rows too: the Revision panel
 * marks the ones a remark was left on, and a second spelling of this string
 * would be a mark that silently lands on nothing.
 */
export const diffLineKey = (hunkIndex: number, lineIndex: number): string => `${hunkIndex}:${lineIndex}`;

/** The words that changed inside each line that pairs up with another as one edit. */
export function useWordMarks(hunk: GitHunk): Map<number, WordSpan[]> {
  return useMemo(() => {
    const pairs = pairedRuns(hunk.lines.map((l) => l.kind));
    const out = new Map<number, WordSpan[]>();
    for (const [delIndex, addIndex] of pairs) {
      const result = wordDiff(hunk.lines[delIndex].text, hunk.lines[addIndex].text);
      if (!result) continue;
      out.set(delIndex, result.del);
      out.set(addIndex, result.add);
    }
    return out;
  }, [hunk]);
}

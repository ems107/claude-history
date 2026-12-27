import type { GitDiffLineKind, GitFileDiff, GitHunk } from '@claude-history/shared';
import type { CSSProperties } from 'react';
import { hangOf, leadOf, lineIndent } from '../../lib/codeRows.ts';
import type { WordSpan } from '../../lib/gitWordDiff.ts';
import { diffLineKey, MARK, SIGN, TONE, useWordMarks } from './diffParts.tsx';

/** How a column that is only read draws a diff: broken to its width, or in one piece. */
export interface Reading {
  wrap: boolean;
}

/**
 * The row's own tint, worked out over the background: a gutter that stays put has
 * the code passing under it.
 */
const GUTTER: Record<GitDiffLineKind, string> = {
  ctx: 'bg-[var(--bg)]',
  meta: 'bg-[var(--bg)]',
  add: 'bg-[color-mix(in_srgb,var(--color-emerald-500)_5%,var(--bg))]',
  del: 'bg-[color-mix(in_srgb,var(--color-red-500)_5%,var(--bg))]',
  conflict: 'bg-[color-mix(in_srgb,var(--color-amber-500)_10%,var(--bg))]',
};

/** Less than this is not worth taking off, and a block at the margin has none. */
const MIN_DEDENT = 4;

/**
 * The columns every line of a diff starts with. On a phone they are a third of
 * the width in a method of a class of a namespace, and they say nothing: the
 * shape of the code is in what each line has beyond them.
 */
export function sharedIndent(file: GitFileDiff): number {
  let least = Infinity;
  for (const h of file.hunks) {
    for (const l of h.lines) {
      if (l.kind !== 'meta' && l.text.trim()) least = Math.min(least, leadOf(l.text).columns);
    }
  }
  return Number.isFinite(least) && least >= MIN_DEDENT ? least : 0;
}

/** The same spans without their first `n` characters. */
function dropLead(spans: WordSpan[], n: number): WordSpan[] {
  let left = n;
  return spans.flatMap((s) => {
    const cut = Math.min(left, s.text.length);
    left -= cut;
    return cut === s.text.length ? [] : [{ ...s, text: s.text.slice(cut) }];
  });
}

function Words({ kind, text, spans }: { kind: GitDiffLineKind; text: string; spans: WordSpan[] | undefined }) {
  if (!spans) return <>{text}</>;
  return (
    <>
      {spans.map((s, i) => (
        <span key={i} className={s.hit ? MARK[kind] : undefined}>
          {s.text}
        </span>
      ))}
    </>
  );
}

/**
 * A hunk in a column whose only job is to be read: what changed in a file, and
 * one file of a branch review.
 *
 * `Hunk` is the working one — it stages, it discards, it picks lines — and its
 * two gutters and its `@@` are what git needs said. Here there is one number per
 * line, the one it has on the side it exists on; what was skipped is said in
 * words; and nothing scrolls on its own. The COLUMN scrolls, both ways, so there
 * is one bar for it and it is always in reach, where a bar per change was at the
 * foot of each of them, off the screen.
 *
 * It keeps `Hunk`'s `data-hunk-index` and `data-line-index`: a remark is traced
 * back to its lines through them.
 */
export function ReadingHunk({
  hunk,
  index,
  wrap,
  dedent,
  marked,
}: {
  hunk: GitHunk;
  index: number;
  wrap: boolean;
  /** Columns to leave out of what every line starts with. Drawn only: the text keeps them. */
  dedent: number;
  marked?: ReadonlySet<string>;
}) {
  const marks = useWordMarks(hunk);
  const digits = String(Math.max(hunk.oldStart + hunk.oldLines, hunk.newStart + hunk.newLines)).length;
  return (
    <div data-hunk-start>
      {hunk.gapBefore > 0 && (
        <div data-hunk-index={index} className="bg-[var(--bg-raised)] py-0.5 text-[11px] text-[var(--text-dim)] select-none">
          <span className="sticky left-0 inline-block px-3">
            ⋮ {hunk.gapBefore.toLocaleString()} unchanged line{hunk.gapBefore === 1 ? '' : 's'}
          </span>
        </div>
      )}
      {hunk.lines.map((line, i) => {
        const spans = marks.get(i);
        const { lead, columns } = leadOf(line.text);
        const rest = line.text.slice(lead.length);
        const indent = wrap ? lineIndent(Math.max(0, columns - dedent), hangOf(rest)) : null;
        return (
          <div
            key={i}
            data-hunk-index={index}
            data-line-index={i}
            className={`flex font-mono text-xs leading-[18px] ${TONE[line.kind]} ${
              marked?.has(diffLineKey(index, i)) ? 'border-l-2 border-amber-400' : ''
            }`}
          >
            <span className={`sticky left-0 z-[1] flex shrink-0 select-none ${GUTTER[line.kind]}`}>
              <span className="pl-2 text-right tabular-nums opacity-50" style={{ minWidth: `calc(${String(digits)}ch + 0.5rem)` }}>
                {line.newNo ?? line.oldNo ?? ''}
              </span>
              <span className="w-5 text-center opacity-60">{SIGN[line.kind]}</span>
            </span>
            <span
              data-wrap={wrap || undefined}
              style={(indent as CSSProperties | null) ?? undefined}
              className={`code-line ${wrap ? 'min-w-0 flex-1' : ''}`}
            >

              {lead && <b className={spans?.[0]?.hit ? MARK[line.kind] : undefined}>{lead}</b>}
              {/* A blank line is one in a copy too, which it is not with nothing in it. */}
              <Words kind={line.kind} text={line.text ? rest : '\n'} spans={spans && dropLead(spans, lead.length)} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

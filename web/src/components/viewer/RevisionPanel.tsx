import type { RevisionCommentRecord } from '@claude-history/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import { placeLabel, placeOf } from '../../lib/filePlaces.ts';
import { useRemembered } from '../../lib/remembered.ts';
import { revisionFeedback, revisionKeyOf } from '../../lib/revision.ts';
import { CommentBasket } from './CommentBasket.tsx';
import { FileRow, PanelTabs, Tally } from './fileRows.tsx';

const NO_COMMENTS: RevisionCommentRecord[] = [];

/**
 * Reviewing what this session's branch introduced.
 *
 * The rail half: which two branches, which files changed, and everything you
 * have said about them. One file's diff opens in the column beside the
 * conversation, which is where the reading and the commenting happen — the
 * same split the Files panel makes, tabs included, and on purpose.
 *
 * ## Why there is a Refresh button and no watcher
 *
 * Because a branch moves while it is being reviewed, and the two honest
 * answers to that are "ask again when you open it" and "ask again when you say
 * so". Both are here: the queries do not serve a cached answer on mount, and
 * the button re-asks everything. What is NOT here is a `.git` watcher pulling
 * the diff out from under somebody mid-sentence — and the remarks are
 * unaffected either way, because each one already carries its own copy of what
 * it was about.
 */
export function RevisionPanel({
  sessionId,
  base,
  onBase,
  openPath,
  hrefFor,
  onOpenFile,
}: {
  sessionId: string;
  /** The branch being compared against, or null until one has been chosen. */
  base: string | null;
  onBase: (base: string | null) => void;
  /** Which file the column is showing, so the list can say which. */
  openPath: string | null;
  hrefFor: (path: string) => string;
  onOpenFile: (path: string) => void;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useRemembered<'files' | 'comments'>(`revision:${sessionId}`, 'files');
  const [error, setError] = useState<string | null>(null);

  // Never a cached answer on mount: what is on screen when this opens has to
  // be what the repository says now, not what it said the last time it was
  // looked at.
  const info = useQuery({
    queryKey: ['revisionInfo', sessionId],
    queryFn: () => api.revisionInfo(sessionId),
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const diff = useQuery({
    queryKey: ['revisionDiff', sessionId, base],
    queryFn: () => api.revisionDiff(sessionId, base ?? ''),
    enabled: !!base,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const reviews = useQuery({
    queryKey: ['revisionReviews', sessionId],
    queryFn: () => api.revisionReviews(sessionId),
    staleTime: 30_000,
  });

  /**
   * The suggestion is adopted ONCE, and never taken back off the reader: it is
   * where the dropdown opens, not what it is pinned to.
   *
   * **The flag is what makes that true.** Without it the effect re-fired every
   * time `base` went back to null — which is exactly what choosing the
   * dropdown's own *choose a branch…* does, so that option snapped straight
   * back to the guess and the panel read as arguing with you. Measured: pick
   * the empty option, and a moment later the select says `feature/base` again.
   *
   * It lives in a ref rather than in the adopted value itself because `base`
   * belongs to the page: closing the panel and opening it again keeps the
   * comparison, and should not re-suggest over a choice already made.
   */
  const adopted = useRef(false);
  useEffect(() => {
    if (adopted.current || base !== null || !info.data?.suggestedBase) return;
    adopted.current = true;
    onBase(info.data.suggestedBase);
  }, [base, info.data?.suggestedBase, onBase]);

  const current = info.data?.currentBranch ?? null;
  const comparisonKey = current && base ? revisionKeyOf(current, base) : null;
  const review = comparisonKey ? (reviews.data?.find((r) => r.comparisonKey === comparisonKey) ?? null) : null;
  const comments = review?.comments ?? NO_COMMENTS;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['revisionReviews', sessionId] });
  const failed = (err: unknown) => setError(err instanceof Error ? err.message : String(err));
  const ok = () => {
    setError(null);
    return refresh();
  };
  const write = useMutation({
    mutationFn: (comment: Parameters<typeof api.saveRevisionComment>[2]) =>
      api.saveRevisionComment(sessionId, comparisonKey ?? '', comment),
    onSuccess: ok,
    onError: failed,
  });
  const drop = useMutation({
    mutationFn: (commentId: string) => api.removeRevisionComment(sessionId, comparisonKey ?? '', commentId),
    onSuccess: ok,
    onError: failed,
  });
  const clear = useMutation({
    mutationFn: () => api.clearRevisionReview(sessionId, comparisonKey ?? ''),
    onSuccess: ok,
    onError: failed,
  });
  const markCopied = useMutation({
    mutationFn: () => api.markRevisionReviewCopied(sessionId, comparisonKey ?? ''),
    onSuccess: ok,
    onError: failed,
  });

  /** How many remarks each file carries, for its row. */
  const remarks = useMemo(() => {
    const out = new Map<string, number>();
    for (const c of comments) out.set(c.path, (out.get(c.path) ?? 0) + 1);
    return out;
  }, [comments]);

  if (info.isPending) return <div className="px-4 py-3 text-sm text-[var(--text-dim)]">Reading the repository…</div>;
  if (info.isError) return <div className="px-4 py-3 text-sm text-red-400">{String(info.error)}</div>;
  if (!info.data?.isRepo) {
    return (
      <div className="px-4 py-3 text-sm text-[var(--text-dim)]">
        The folder this session ran in is not a git repository, so there is no branch to review.
      </div>
    );
  }
  if (info.data.detached || !current) {
    return (
      <div className="px-4 py-3 text-sm text-[var(--text-dim)]">
        This repository is on a detached HEAD — there is no branch to review, and nothing to file remarks under.
      </div>
    );
  }

  const files = diff.data?.ok ? diff.data.files : null;

  return (
    <>
      <div className="border-b border-[var(--border)] px-3 py-2">
      <div className="mb-1 text-[10px] font-semibold tracking-wider text-[var(--text-dim)] uppercase">
        what <span className="font-mono normal-case">{current}</span> introduced
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-[var(--text-dim)]">against</span>
        <select
          value={base ?? ''}
          onChange={(e) => onBase(e.target.value || null)}
          className="min-h-11 min-w-0 flex-1 rounded border border-[var(--border)] bg-[var(--bg)] px-2 text-xs text-[var(--text)] outline-none focus:border-[var(--accent-dim)] md:min-h-0 md:py-1"
        >
          <option value="">choose a branch…</option>
          {info.data.branches.map((b) => (
            <option key={b.ref} value={b.ref}>
              {b.ref}
            </option>
          ))}
        </select>
        <button
          type="button"
          title="Read the branches and the diff again"
          onClick={() => {
            setError(null);
            void queryClient.invalidateQueries({ queryKey: ['revisionInfo', sessionId] });
            void queryClient.invalidateQueries({ queryKey: ['revisionDiff', sessionId] });
          }}
          disabled={info.isFetching || diff.isFetching}
          className="min-h-11 shrink-0 rounded border border-[var(--border)] px-2 text-[11px] text-[var(--text-dim)] disabled:opacity-40 md:min-h-0 md:py-1 md:hover:bg-[var(--bg-hover)] md:hover:text-[var(--text)]"
        >
          ↻
        </button>
      </div>
      {/* Said out loud, because the two are different promises: one is where
          you left off, the other is a guess about where the branch came from —
          and a guess that is wrong is a dropdown somebody has to notice. */}
      {info.data.suggestedBase && base === info.data.suggestedBase && (
        <div className="mb-2 text-[10px] text-[var(--text-dim)]">
          {info.data.resumed
            ? 'carrying on the review you already started on this branch'
            : 'a guess at where this branch was cut from — change it if it is wrong'}
        </div>
      )}
      {info.data.branches.length === 0 && (
        <div className="mb-2 text-[11px] text-amber-400/80">
          This repository has no other branch to compare against.
        </div>
      )}

      </div>
      <PanelTabs
        value={tab}
        onChange={(next) => setTab(() => next)}
        options={[
          { key: 'files', label: files ? `${String(files.length)}${diff.data?.truncated ? '+' : ''} files` : 'Files' },
          { key: 'comments', label: 'Comments', count: comments.length },
        ]}
      />
      {tab === 'files' ? (
        <div className="px-2 py-2">
          {!base ? (
            <p className="px-2 py-1 text-xs text-[var(--text-dim)]">Choose a branch to compare against.</p>
          ) : diff.isPending ? (
            <p className="px-2 py-1 text-xs text-[var(--text-dim)]">Reading the diff…</p>
          ) : diff.isError ? (
            <p className="px-2 py-1 text-xs text-red-400">{String(diff.error)}</p>
          ) : !files ? (
            <p className="px-2 py-1 text-xs text-amber-400/90">{diff.data?.error}</p>
          ) : files.length === 0 ? (
            <p className="px-2 py-1 text-xs text-[var(--text-dim)]">
              Nothing — this branch has introduced no changes since it diverged.
            </p>
          ) : (
            <>
              {files.map((f) => {
                const place = placeOf(f.path, '');
                const on = remarks.get(f.path) ?? 0;
                return (
                  <FileRow
                    key={f.path}
                    name={place.name}
                    title={f.path}
                    dir={placeLabel(place)}
                    facts={[on > 0 && <span className="text-amber-300/80">{on === 1 ? '1 comment' : `${String(on)} comments`}</span>]}
                    right={<Tally tally={{ additions: f.additions, deletions: f.deletions, counted: !f.binary }} />}
                    active={openPath === f.path}
                    open={{ href: hrefFor(f.path), run: () => onOpenFile(f.path) }}
                  />
                );
              })}
              {diff.data?.truncated && (
                <p className="px-2 py-1 text-[11px] text-amber-400/80">More files changed than are listed here.</p>
              )}
            </>
          )}
        </div>
      ) : comments.length === 0 ? (
        <p className="px-4 py-3 text-xs leading-5 text-[var(--text-dim)]">
          {error && <span className="mb-2 block text-red-400">{error}</span>}
          No comments on this comparison. Open one of its files and select part of the diff.
        </p>
      ) : (
        <CommentBasket
          comments={comments}
          copiedAt={review?.copiedAt ?? null}
          refOf={(c, i) => (
            <div className="text-[11px] text-[var(--text-dim)]">
              Comment {i + 1} on{' '}
              {c.line === null
                ? 'a fragment'
                : c.endLine !== null && c.endLine !== c.line
                  ? `lines ${String(c.line)}-${String(c.endLine)}`
                  : `line ${String(c.line)}`}
              {c.side === 'old' ? ' of the old file' : ''}
            </div>
          )}
          headOf={(path) => {
            const place = placeOf(path, '');
            return (
              <FileRow
                name={place.name}
                title={`Open ${path}`}
                dir={placeLabel(place)}
                active={openPath === path}
                open={{ href: hrefFor(path), run: () => onOpenFile(path) }}
              />
            );
          }}
          textToCopy={() => revisionFeedback(current, base ?? '', comments)}
          onSave={(c, text) => {
            if (base) write.mutate({ ...c, currentBranch: current, baseBranch: base, text });
          }}
          onRemove={(id) => drop.mutate(id)}
          onClear={() => clear.mutate()}
          onCopied={() => markCopied.mutateAsync()}
          error={error}
          onError={failed}
          note="Each comment carries its own piece of the diff, so it still says what it is about after the branch moves."
        />
      )}
    </>
  );
}

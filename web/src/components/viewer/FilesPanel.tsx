import type { FileCommentRecord, FileTreeResponse } from '@claude-history/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api/client.ts';
import { commentsForFiles } from '../../lib/fileComments.ts';
import { type FileRef, normalisePath } from '../../lib/fileRefs.ts';
import { placeLabel, placeOf } from '../../lib/filePlaces.ts';
import { useRemembered } from '../../lib/remembered.ts';
import { CommentBasket } from './CommentBasket.tsx';
import { FileCommentRef } from './FileCommentRef.tsx';
import { FileRow, PanelTabs } from './fileRows.tsx';
import { FileTree } from './FileTree.tsx';

const NO_COMMENTS: FileCommentRecord[] = [];

/**
 * The project this session ran in, and everything you have said about it.
 *
 * The tree is the way in and the basket is the point: remarks made anywhere —
 * from this tree, from a path chip in the conversation, from a plan's file link
 * — land in one place, grouped by file, and leave as one paste. The viewer
 * itself only adds them and paints them, so the list of what you have said
 * exists exactly once.
 *
 * **Two tabs, because each of them wants the whole panel.** One above the other,
 * the tree had to live in a box of its own with a scroller in it so as not to
 * push the basket off the end — twelve rows of a project, over an empty panel.
 */
export function FilesPanel({
  sessionId,
  root,
  openPath,
}: {
  sessionId: string;
  root: FileTreeResponse | null;
  /** The one in the column, as `normalisePath` spells it. */
  openPath: string | null;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useRemembered<'project' | 'comments'>(`files:${sessionId}`, 'project');
  const review = useQuery({
    queryKey: ['fileReview', sessionId],
    queryFn: () => api.fileReview(sessionId),
    staleTime: 30_000,
  });
  const comments = review.data?.comments ?? NO_COMMENTS;

  /**
   * Every write says what went wrong, for the plan panel's reason: a remark is
   * somebody's writing, and losing one has to be LOUD.
   */
  const [error, setError] = useState<string | null>(null);
  const failed = (err: unknown) => setError(err instanceof Error ? err.message : String(err));
  const settled = {
    onSuccess: () => {
      setError(null);
      return queryClient.invalidateQueries({ queryKey: ['fileReview', sessionId] });
    },
    onError: failed,
  };
  const write = useMutation({
    mutationFn: (comment: Parameters<typeof api.saveFileComment>[1]) => api.saveFileComment(sessionId, comment),
    ...settled,
  });
  const drop = useMutation({ mutationFn: (id: string) => api.removeFileComment(sessionId, id), ...settled });
  const clear = useMutation({ mutationFn: () => api.clearFileReview(sessionId), ...settled });
  const markCopied = useMutation({ mutationFn: () => api.markFileReviewCopied(sessionId), ...settled });

  /** A remark keeps its path relative to the project, and the column wants a whole one. */
  const refOf = (path: string, line: number): FileRef => ({
    path: /^(?:[a-z]:)?[\\/]/i.test(path) || !root ? path : `${root.path}/${path}`,
    kind: 'absolute',
    line,
  });

  return (
    <>
      <PanelTabs
        value={tab}
        onChange={(next) => setTab(() => next)}
        options={[
          { key: 'project', label: 'Project' },
          { key: 'comments', label: 'Comments', count: comments.length },
        ]}
      />
      {tab === 'project' ? (
        <div className="px-2 py-2">
          {root && !root.exists ? (
            <div className="px-2 py-1 text-xs text-[var(--text-dim)]">
              {/* Two ordinary states, and the panel cannot tell them apart from
                  here: a folder that has been moved or deleted, and a session
                  whose transcript never recorded a cwd — that one's path is the
                  encoded directory name, which is not a path anywhere. */}
              This folder is not there any more, or this session never recorded which one it ran in.
              <div className="mt-1 font-mono text-[11px] break-all">{root.path}</div>
            </div>
          ) : (
            <>
              {root && (
                <p className="truncate-start truncate px-2 pb-1 text-[11px] text-[var(--text-dim)]" title={root.path}>
                  {root.path}
                </p>
              )}
              <FileTree sessionId={sessionId} openPath={openPath} />
            </>
          )}
        </div>
      ) : comments.length === 0 ? (
        <p className="px-4 py-3 text-xs leading-5 text-[var(--text-dim)]">
          {error && <span className="mb-2 block text-red-400">{error}</span>}
          No comments yet. Open a file and select a passage of it: the button that appears files a remark here. The same
          works for any file opened from the conversation.
        </p>
      ) : (
        <CommentBasket
          comments={comments}
          copiedAt={review.data?.copiedAt ?? null}
          refOf={(c, i) => <FileCommentRef index={i + 1} quote={c.quote} line={c.line} endLine={c.endLine} />}
          headOf={(path, first) => {
            const ref = refOf(path, first.line);
            const place = placeOf(path, '');
            return (
              <FileRow
                name={place.name}
                title={`Open ${path}`}
                dir={placeLabel(place)}
                active={normalisePath(ref.path) === openPath}
                open={ref}
              />
            );
          }}
          textToCopy={() => commentsForFiles(comments)}
          onSave={(c, text) => write.mutate({ ...c, text })}
          onRemove={(id) => drop.mutate(id)}
          onClear={() => clear.mutate()}
          onCopied={() => markCopied.mutateAsync()}
          error={error}
          onError={failed}
          note="Paste it into the terminal running this project."
        />
      )}
    </>
  );
}

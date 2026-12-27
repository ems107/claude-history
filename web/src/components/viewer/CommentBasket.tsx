import { type ReactNode, useState } from 'react';
import { copyPlain } from '../../lib/clipboard.ts';
import { formatDateTime } from '../../lib/format.ts';
import { actionClass } from '../controlClass.ts';

const icon =
  'grid shrink-0 cursor-pointer place-items-center rounded text-[var(--text-dim)] size-6 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] max-md:size-10 max-md:text-base';

/**
 * Everything somebody has said about files, and the one way out: a paste.
 *
 * Two panels hold one of these — remarks on files of the project, and remarks on
 * a branch's diff — and what differs between them is what a remark points at.
 * So that is what they pass in (`refOf`, `headOf`), and the editing, the copying
 * and the way each can fail are here once.
 *
 * It only copies because there is nothing to send. A plan's remarks ride a
 * refusal, which is a real channel with Claude at the far end; these answer no
 * question and belong to no dialog, so they go to the clipboard and from there
 * into whichever terminal is running the project.
 */
export function CommentBasket<C extends { id: string; path: string; text: string }>({
  comments,
  copiedAt,
  refOf,
  headOf,
  textToCopy,
  onSave,
  onRemove,
  onClear,
  onCopied,
  error,
  onError,
  note,
}: {
  comments: C[];
  /**
   * Whether the basket has left, read from the RECORD rather than remembered
   * here: adding a remark clears it on the server, and a button still reading
   * `✔ copied` beside a badge that has started counting again is the panel
   * disagreeing with itself.
   */
  copiedAt: string | null;
  refOf: (comment: C, index: number) => ReactNode;
  /** The file they are about, which opens it. */
  headOf: (path: string, first: C) => ReactNode;
  textToCopy: () => string;
  onSave: (comment: C, text: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onCopied: () => Promise<unknown>;
  error: string | null;
  onError: (err: unknown) => void;
  note: string;
}) {
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  // Grouped in FIRST-SEEN order, the same order the paste is written in — what
  // is on screen and what lands on the clipboard must not disagree about which
  // file comes first.
  const byPath = new Map<string, C[]>();
  for (const c of comments) {
    const list = byPath.get(c.path);
    if (list) list.push(c);
    else byPath.set(c.path, [c]);
  }

  const copy = async () => {
    try {
      await copyPlain(textToCopy());
    } catch (err) {
      // A browser that refuses the clipboard must say so rather than tick: a
      // silent ✔ over an empty clipboard is the one failure that wastes the
      // reader's work.
      onError(err);
      return;
    }
    await onCopied();
  };

  const commit = (comment: C) => {
    const text = editing?.text.trim();
    if (text && text !== comment.text) onSave(comment, text);
    setEditing(null);
  };

  return (
    <div className="px-3 py-3">
      {error && (
        <div className="mb-2 rounded border border-red-500/40 bg-red-500/5 px-2 py-1 text-[11px] text-red-400">
          {error}
        </div>
      )}
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void copy()}
          className={`${actionClass} !border-[var(--accent-dim)] !text-[var(--accent)]`}
        >
          {copiedAt ? '✔ copied' : 'Copy for the terminal'}
        </button>
        <span className="flex-1" />
        <button type="button" onClick={onClear} className={actionClass}>
          Clear all
        </button>
      </div>
      <p className="mb-3 text-[11px] text-[var(--text-dim)]">
        {copiedAt ? `Copied ${formatDateTime(copiedAt)}. ` : ''}
        {note}
      </p>
      {[...byPath.entries()].map(([path, list]) => (
        <div key={path} className="mb-3">
          {headOf(path, list[0])}
          <div className="mt-1 space-y-1.5">
            {list.map((c, i) => (
              <div key={c.id} className="flex items-start gap-1 rounded border border-[var(--border)] py-1 pr-1 pl-2 text-xs">
                <div className="min-w-0 flex-1 py-0.5">
                  {refOf(c, i)}
                  {editing?.id === c.id ? (
                    <textarea
                      autoFocus
                      rows={2}
                      value={editing.text}
                      onChange={(e) => setEditing({ id: c.id, text: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          commit(c);
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditing(null);
                        }
                      }}
                      onBlur={() => commit(c)}
                      className="mt-0.5 w-full resize-none rounded border border-[var(--accent-dim)] bg-[var(--bg)] px-2 py-1 text-xs text-[var(--text)] outline-none max-md:text-sm"
                    />
                  ) : (
                    <div className="whitespace-pre-wrap text-[var(--text)] max-md:text-sm">{c.text}</div>
                  )}
                </div>
                {editing?.id !== c.id && (
                  <button
                    type="button"
                    onClick={() => setEditing({ id: c.id, text: c.text })}
                    title="Edit this comment"
                    aria-label="Edit this comment"
                    className={icon}
                  >
                    ✎
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onRemove(c.id)}
                  title="Remove this comment"
                  aria-label="Remove this comment"
                  className={icon}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

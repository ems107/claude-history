import type { FileChange, ToolDiff, Turn } from '@claude-history/shared';
import { useMemo } from 'react';
import { addTallies, creates, type LineTally, tallyOf } from '../../lib/changedFiles.ts';
import { normalisePath } from '../../lib/fileRefs.ts';
import { placeLabel, placeOf } from '../../lib/filePlaces.ts';
import { formatDateTime, formatDateTimeShort } from '../../lib/format.ts';
import { diffsByCall, fileOfDiff, lineEndingChange, toGitFileDiff } from '../../lib/toolDiff.ts';
import { actionClass, jumpClass } from '../controlClass.ts';
import { FileDiffBody } from '../git/DiffView.tsx';
import { useFileRefs } from './FileRefContext.ts';
import { FileLink } from './FileRefLink.tsx';
import { FileKindIcon, FileName, Tally } from './fileRows.tsx';

type Edit = FileChange['edits'][number];

/** Why a file a command changed has nothing to draw. */
const NO_DIFF: Record<NonNullable<Edit['noDiff']>, string> = {
  'not-kept':
    'Changed, with no diff kept: Claude Code keeps one for five files a command at most, and none for a binary file, a change too large or too slow to compare, or a checkout, merge or pull.',
  unavailable: 'Changed, but Claude Code could not compare it.',
  'too-large': 'Changed — its diff is too large to carry here.',
};

function EditBlock({
  edit,
  path,
  tally,
  diff,
  onGoToCall,
}: {
  edit: Edit;
  path: string;
  tally: LineTally;
  diff: ToolDiff | undefined;
  onGoToCall: (toolUseId: string) => void;
}) {
  const bash = edit.tool === 'Bash';
  const file = diff ? fileOfDiff(diff, path) : null;
  const git = useMemo(
    () => (file && !file.tooLarge && file.hunks.length > 0 ? toGitFileDiff(file, path) : null),
    [file, path],
  );
  const endings = useMemo(() => (file ? lineEndingChange(file) : null), [file]);
  const toolUseId = edit.toolUseId;
  return (
    // A file can carry hundreds of changes, and only the ones on screen are
    // worth laying out: the height is a guess until each is first reached.
    <section
      data-file-change
      className="overflow-hidden rounded border border-[var(--border)] [contain-intrinsic-size:auto_16rem] [content-visibility:auto]"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-[var(--border)] bg-[var(--bg-raised)]/60 px-2 py-1 text-[11px] text-[var(--text-dim)]">
        <span
          className={`rounded px-1.5 py-px text-[10px] font-semibold uppercase ${
            bash ? 'bg-[var(--accent)]/15 text-[var(--accent)]' : 'bg-sky-500/15 text-sky-400'
          }`}
        >
          {edit.tool}
        </span>
        {edit.timestamp && <span>{formatDateTime(edit.timestamp)}</span>}
        {creates(edit, diff) && <span className="text-emerald-400">created</span>}
        {edit.deleted && <span className="text-red-400">deleted</span>}
        {endings && <span>line endings → {endings}</span>}
        {edit.truncated && !git && <span className="text-amber-400">truncated</span>}
        {!endings && <Tally tally={tally} />}
        {toolUseId && (
          <button
            type="button"
            onClick={() => onGoToCall(toolUseId)}
            title="Go to the call that made this change"
            className={`${jumpClass} ml-auto`}
          >
            ↑ the call
          </button>
        )}
      </div>
      {edit.noDiff ? (
        <p className="px-2 py-1.5 text-[11px] text-[var(--text-dim)]">{NO_DIFF[edit.noDiff]}</p>
      ) : endings ? (
        <p className="px-2 py-1.5 text-[11px] text-[var(--text-dim)]">
          Only the line endings changed: every line reads the same.
        </p>
      ) : git ? (
        // The diff Claude Code recorded, with its line numbers and its context —
        // the strings below are only what the call asked for, and say neither.
        <FileDiffBody file={git} />
      ) : (
        <>
          {edit.oldString !== null && (
            <pre className="border-b border-[var(--border)] bg-red-500/5 p-2 text-xs [overflow-wrap:anywhere] whitespace-pre-wrap text-red-200/90">
              {edit.oldString}
            </pre>
          )}
          {edit.newString !== null && (
            <pre className="bg-emerald-500/5 p-2 text-xs [overflow-wrap:anywhere] whitespace-pre-wrap text-emerald-200/90">
              {edit.newString}
            </pre>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Everything the session did to one file, in the order it happened.
 *
 * The column and not the panel, for the reason a branch review's file is one: a
 * diff needs width. They used to unfold under their row in the rail's panel,
 * where 340 px of it is forty characters of code, each in a scroller of its own
 * inside the panel's, and the next file was however far down that pushed it.
 *
 * Two kinds of change meet here. An Edit or Write is named by its call and
 * drawn from the patch Claude Code recorded for it — a created file from its
 * content, all additions — falling back to the strings the call asked for
 * where there is none (a failed call, a transcript older than the patch, a
 * created file too long to draw). A Bash command's entries are the files that
 * changed in the folder while it ran — merged in under the same path, marked
 * as a command's, and saying why when no diff was kept.
 */
export function ChangedFileColumn({
  path,
  fileChanges,
  turns,
  onGoToCall,
  onClose,
}: {
  path: string;
  fileChanges: FileChange[];
  turns: Turn[];
  onGoToCall: (toolUseId: string) => void;
  onClose: () => void;
}) {
  const ctx = useFileRefs();
  const key = normalisePath(path);
  const change = useMemo(() => fileChanges.find((f) => normalisePath(f.path) === key) ?? null, [fileChanges, key]);
  const diffs = diffsByCall(turns);
  const tallies = useMemo(() => (change ? change.edits.map((e) => tallyOf(e, change.path, diffs)) : []), [change, diffs]);
  const place = placeOf(change?.path ?? path, ctx?.projectPath ?? '');
  const first = change?.edits[0]?.timestamp ?? null;
  const last = change?.edits.at(-1)?.timestamp ?? null;
  const n = change?.edits.length ?? 0;

  return (
    <>
      <div className="flex shrink-0 items-center gap-2.5 border-b border-[var(--border)] px-4 py-2 max-md:px-3">
        <FileKindIcon name={place.name} />
        <span className="min-w-0 flex-1" title={change?.path ?? path}>
          <FileName name={place.name} />
          <span className="truncate-start block truncate text-[11px] leading-4 text-[var(--text-dim)]">
            {placeLabel(place)}
          </span>
        </span>
        <Tally tally={addTallies(tallies)} title="Added and removed across every change, not the net difference" />
        <button
          type="button"
          onClick={onClose}
          title="Close (Esc)"
          aria-label="Close"
          className="shrink-0 cursor-pointer rounded px-2 py-0.5 text-[var(--text-dim)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] max-md:min-h-10 max-md:px-3 max-md:text-lg"
        >
          ✕
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-4 py-1.5 text-[11px] text-[var(--text-dim)] max-md:px-3">
        <span className="min-w-0 flex-1">
          {n} change{n === 1 ? '' : 's'}
          {first && ` · ${formatDateTimeShort(first)}${last && last !== first ? ` → ${formatDateTimeShort(last)}` : ''}`}
        </span>
        {ctx && change && (
          <FileLink
            ctx={ctx}
            fileRef={{ path: change.path, kind: 'absolute' }}
            title={`Open ${change.path} as it is now`}
            className={`${actionClass} shrink-0`}
          >
            Open file
          </FileLink>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
        {change ? (
          change.edits.map((edit, i) => (
            <EditBlock
              key={i}
              edit={edit}
              path={change.path}
              tally={tallies[i]}
              diff={edit.toolUseId ? diffs.get(edit.toolUseId) : undefined}
              onGoToCall={onGoToCall}
            />
          ))
        ) : (
          <p className="px-2 py-2 text-[11px] text-[var(--text-dim)]">
            This session changed no file at <span className="font-mono break-all">{path}</span>.
          </p>
        )}
      </div>
    </>
  );
}

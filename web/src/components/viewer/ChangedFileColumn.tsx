import type { FileChange, ToolDiff, Turn } from '@claude-history/shared';
import { useMemo, useRef } from 'react';
import { addTallies, creates, type LineTally, tallyOf } from '../../lib/changedFiles.ts';
import { type ChangeSpot, spotOf } from '../../lib/changeSpot.ts';
import { normalisePath } from '../../lib/fileRefs.ts';
import { placeOf } from '../../lib/filePlaces.ts';
import { formatDateTime } from '../../lib/format.ts';
import { diffsByCall, fileOfDiff, lineEndingChange, toGitFileDiff } from '../../lib/toolDiff.ts';
import { useWrapLines } from '../../lib/wrapLines.ts';
import { jumpClass } from '../controlClass.ts';
import { FileDiffBody } from '../git/DiffView.tsx';
import { useFileRefs } from './FileRefContext.ts';
import { ColumnBar, ColumnHeader, FileTabs, StepNav, type StopPlace, useStops, WrapButton } from './columnParts.tsx';
import { Tally } from './fileRows.tsx';

type Edit = FileChange['edits'][number];

/** Why a file a command changed has nothing to draw. */
const NO_DIFF: Record<NonNullable<Edit['noDiff']>, string> = {
  'not-kept':
    'Changed, with no diff kept: Claude Code keeps one for five files a command at most, and none for a binary file, a change too large or too slow to compare, or a checkout, merge or pull.',
  unavailable: 'Changed, but Claude Code could not compare it.',
  'too-large': 'Changed — its diff is too large to carry here.',
};

/**
 * As wide as the column, and staying there while a long line is read: what is in
 * a box as wide as its longest line would otherwise leave with its margin.
 */
const FIT = 'sticky left-0 w-[100cqw]';

function EditBlock({
  edit,
  path,
  tally,
  diff,
  wrap,
  onGoToCall,
}: {
  edit: Edit;
  path: string;
  tally: LineTally;
  diff: ToolDiff | undefined;
  wrap: boolean;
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
    // worth laying out: the height is a guess until each is first reached. Not
    // when they scroll sideways, where one that was not laid out has no width to
    // give the bar they share. `clip` and not `hidden`, which would be a scroller
    // of its own and hold the header that has to stay in view (`-top-2`: past the
    // column's own padding).
    <section
      data-file-change
      className={`overflow-clip border-[var(--border)] ${
        wrap ? 'rounded border [contain-intrinsic-size:auto_16rem] [content-visibility:auto]' : 'w-max min-w-full border-y'
      }`}
    >
      <div
        data-stays
        className={`sticky -top-2 z-[2] flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--bg-raised)_60%,var(--bg))] px-2 py-1 text-[11px] text-[var(--text-dim)] ${wrap ? '' : FIT}`}
      >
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
        <p className={`px-2 py-1.5 text-[11px] text-[var(--text-dim)] ${wrap ? '' : FIT}`}>{NO_DIFF[edit.noDiff]}</p>
      ) : endings ? (
        <p className={`px-2 py-1.5 text-[11px] text-[var(--text-dim)] ${wrap ? '' : FIT}`}>
          Only the line endings changed: every line reads the same.
        </p>
      ) : git ? (
        // The diff Claude Code recorded, with its line numbers and its context —
        // the strings below are only what the call asked for, and say neither.
        <FileDiffBody file={git} reading={{ wrap }} />
      ) : (
        <>
          {edit.oldString !== null && (
            <pre className={`border-b border-[var(--border)] bg-red-500/5 p-2 text-xs [overflow-wrap:anywhere] whitespace-pre-wrap text-red-200/90 ${wrap ? '' : FIT}`}>
              {edit.oldString}
            </pre>
          )}
          {edit.newString !== null && (
            <pre className={`bg-emerald-500/5 p-2 text-xs [overflow-wrap:anywhere] whitespace-pre-wrap text-emerald-200/90 ${wrap ? '' : FIT}`}>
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
  from,
  onShowFile,
  onGoToCall,
  onClose,
}: {
  path: string;
  fileChanges: FileChange[];
  turns: Turn[];
  /** Where the reader was in it, when they come back from the file. */
  from: StopPlace | null;
  /** The file itself, at the change being read, and where that was in here. */
  onShowFile: (spot: ChangeSpot | null, from: StopPlace) => void;
  onGoToCall: (toolUseId: string) => void;
  onClose: () => void;
}) {
  const projectPath = useFileRefs()?.projectPath ?? '';
  const [wrap, toggleWrap] = useWrapLines();
  const scroller = useRef<HTMLDivElement>(null);
  const key = normalisePath(path);
  const change = useMemo(() => fileChanges.find((f) => normalisePath(f.path) === key) ?? null, [fileChanges, key]);
  const diffs = diffsByCall(turns);
  const tallies = useMemo(() => (change ? change.edits.map((e) => tallyOf(e, change.path, diffs)) : []), [change, diffs]);
  const n = change?.edits.length ?? 0;
  const stops = useStops(scroller, '[data-file-change]', n, from);

  return (
    <>
      <ColumnHeader
        place={placeOf(change?.path ?? path, projectPath)}
        title={change?.path ?? path}
        right={<Tally tally={addTallies(tallies)} title="Added and removed across every change, not the net difference" />}
        onClose={onClose}
      />
      {change && (
        <ColumnBar>
          <FileTabs
            view="changes"
            changes={n}
            onShow={() => {
              const at = change.edits[stops.at];
              onShowFile(spotOf(at?.toolUseId ? diffs.get(at.toolUseId) : undefined, change.path), stops.place());
            }}
          />
          <StepNav at={stops.at} count={n} what="change" onGo={(index) => stops.go(index)} />
          <WrapButton wrap={wrap} onToggle={toggleWrap} scroller={scroller} />
        </ColumnBar>
      )}
      <div
        ref={scroller}
        data-column-scroller
        className={`min-h-0 flex-1 space-y-2 [container-type:inline-size] ${wrap ? 'overflow-x-hidden overflow-y-auto p-2' : 'overflow-auto py-2'}`}
      >
        {change ? (
          change.edits.map((edit, i) => (
            <EditBlock
              key={i}
              edit={edit}
              path={change.path}
              tally={tallies[i]}
              diff={edit.toolUseId ? diffs.get(edit.toolUseId) : undefined}
              wrap={wrap}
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

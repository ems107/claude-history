import type { LiveInfo } from '@claude-history/shared';
import type { ReactNode } from 'react';
import { actionClass, segmentedClass, squareClass } from '../controlClass.ts';
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, RestartIcon } from '../icons.tsx';
import { formatDateTimeShort } from '../../lib/format.ts';
import { TERMINAL_FONT_MAX, TERMINAL_FONT_MIN } from '../../lib/terminalPrefs.ts';
import { isWaiting, isWorking } from './WorkingIndicator.tsx';

/**
 * The foot of a session on a phone, edge to edge. One shape for everything that
 * can stand there, so that nothing on the page moves when one takes the place of
 * another.
 */
export const footerStripClass =
  'flex min-h-14 shrink-0 items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-raised)] px-3 pt-2 pb-[calc(0.5rem+var(--safe-bottom))]';

const folderOf = (cwd: string): string => cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? cwd;

function TwoLines({ dot, title, detail }: { dot: ReactNode; title: ReactNode; detail: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      {dot}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm text-[var(--text)]">{title}</span>
        <span className="block truncate text-xs text-[var(--text-dim)]">{detail}</span>
      </span>
    </span>
  );
}

const Dot = ({ className }: { className: string }) => (
  <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${className}`} />
);

/**
 * No terminal here yet. What it says is not a button: starting Claude is asked
 * for, and by which of the two.
 */
export function StartTerminalFooter({
  cwd,
  starting,
  onStart,
  onStartElevated,
}: {
  cwd: string | null;
  starting: boolean;
  onStart: () => void;
  /** Absent where administrator terminals cannot start. */
  onStartElevated?: () => void;
}) {
  return (
    <div className={footerStripClass}>
      <TwoLines
        dot={<Dot className="border border-[var(--text-dim)]" />}
        title={starting ? 'Starting Claude…' : 'Terminal closed'}
        detail={cwd && folderOf(cwd)}
      />
      {onStartElevated && (
        <button
          type="button"
          onClick={onStartElevated}
          disabled={starting}
          aria-label="Open as administrator"
          className={`${actionClass} shrink-0 gap-1.5 border-amber-500/50 text-amber-300`}
        >
          🛡 Admin
        </button>
      )}
      <button
        type="button"
        onClick={onStart}
        disabled={starting}
        className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-ink)] active:brightness-90 disabled:opacity-40"
      >
        <span aria-hidden>❯</span>
        Open
      </button>
    </div>
  );
}

/**
 * A session's terminal, as the foot of the page on a phone.
 *
 * Put away it says what Claude is doing and opens it; open, it stays exactly
 * where it was and offers what an open terminal needs. **What opens it and what
 * hides it are the same spot**, the one the thumb is already on, and closing is
 * never beside it.
 */
export function TerminalFooter({
  full,
  running,
  exitCode,
  elevated,
  cwd,
  startedAt,
  live,
  fontSize,
  onZoom,
  onOpen,
  onHide,
  onClose,
  onRestart,
  restarting,
}: {
  full: boolean;
  running: boolean;
  exitCode: number | null;
  elevated: boolean;
  cwd: string | null;
  startedAt: string | null;
  live: LiveInfo | null;
  fontSize: number;
  onZoom: (dir: 1 | -1) => void;
  onOpen: () => void;
  onHide: () => void;
  onClose: () => void;
  /** Absent while it runs, or while something forbids starting it. */
  onRestart?: () => void;
  restarting: boolean;
}) {
  const [dot, title] = !running
    ? [<Dot className={exitCode === 0 ? 'bg-zinc-500' : 'bg-red-400'} />, `Ended (code ${String(exitCode ?? 'killed')})`]
    : isWaiting(live)
      ? [<Dot className="animate-pulse bg-amber-400" />, 'Waiting for you']
      : isWorking(live)
        ? [<Dot className="animate-pulse bg-[var(--accent)]" />, 'Working']
        : [<Dot className="bg-green-400" />, live ? 'Ready' : 'Open'];
  const lines = (
    <TwoLines
      dot={dot}
      title={
        <>
          <span className="truncate">{title}</span>
          {elevated && <span className="shrink-0 rounded bg-amber-500/15 px-1 text-xs text-amber-300">🛡 Administrator</span>}
        </>
      }
      detail={
        <>
          {cwd && folderOf(cwd)}
          {startedAt && ` · since ${formatDateTimeShort(startedAt)}`}
        </>
      }
    />
  );
  const restart = onRestart && (
    <button type="button" onClick={onRestart} disabled={restarting} aria-label="Start again" className={`${squareClass()} disabled:opacity-40`}>
      <RestartIcon className="size-5" />
    </button>
  );

  const close = (
    <button
      type="button"
      onClick={onClose}
      aria-label={running ? 'End Claude and close the terminal' : 'Close the terminal'}
      className={`${actionClass} shrink-0 gap-1.5`}
    >
      <CloseIcon className="size-4" />
      Close
    </button>
  );

  return (
    <div className={footerStripClass}>
      {full ? (
        <>
          {lines}
          {restart}
          {close}
          <span className={`${segmentedClass} shrink-0 text-sm text-[var(--text-dim)]`}>
            <button
              type="button"
              onClick={() => onZoom(-1)}
              disabled={fontSize <= TERMINAL_FONT_MIN}
              aria-label="Smaller text"
              className="h-full w-9 cursor-pointer active:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              A−
            </button>
            <button
              type="button"
              onClick={() => onZoom(1)}
              disabled={fontSize >= TERMINAL_FONT_MAX}
              aria-label="Bigger text"
              className="h-full w-9 cursor-pointer active:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              A+
            </button>
          </span>
          <button type="button" onClick={onHide} aria-label="Hide the terminal" className={squareClass(true)}>
            <ChevronDownIcon className="size-5" />
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={onOpen} className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center text-left">
            {lines}
          </button>
          {restart}
          {close}
          <button type="button" onClick={onOpen} aria-label="Open the terminal" className={squareClass(true)}>
            <ChevronUpIcon className="size-5" />
          </button>
        </>
      )}
    </div>
  );
}

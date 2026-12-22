import type { LiveInfo } from '@claude-history/shared';
import type { ReactNode } from 'react';
import { squareClass } from '../controlClass.ts';
import { ChevronDownIcon, ChevronUpIcon, PowerIcon, RestartIcon } from '../icons.tsx';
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

/** Nothing is running here yet: the whole strip is the button. */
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
      <button
        type="button"
        onClick={onStart}
        disabled={starting}
        className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center text-left disabled:opacity-50"
      >
        <TwoLines
          dot={<span className="shrink-0 text-[var(--accent)]">❯</span>}
          title={starting ? 'Starting Claude…' : 'Continue with Claude'}
          detail={cwd ? `Opens a terminal in ${folderOf(cwd)}` : 'Opens a terminal here'}
        />
      </button>
      {onStartElevated && (
        <button
          type="button"
          onClick={onStartElevated}
          disabled={starting}
          aria-label="Start as administrator"
          className={`${squareClass()} disabled:opacity-40`}
        >
          🛡
        </button>
      )}
    </div>
  );
}

/**
 * A session's terminal, as the foot of the page on a phone.
 *
 * Put away it says what Claude is doing and opens it; open, it stays exactly
 * where it was and offers what an open terminal needs. **What opens it and what
 * hides it are the same spot**, the one the thumb is already on.
 *
 * Closing is only here while it is put away: it ends the CLI, and beside the
 * button that merely hides the terminal it would be the one pressed by mistake.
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
    ? [<Dot className={exitCode === 0 ? 'bg-zinc-500' : 'bg-red-400'} />, `Claude ended (code ${String(exitCode ?? 'killed')})`]
    : isWaiting(live)
      ? [<Dot className="animate-pulse bg-amber-400" />, 'Claude is waiting for you']
      : isWorking(live)
        ? [<Dot className="animate-pulse bg-[var(--accent)]" />, 'Claude is working']
        : [<Dot className="bg-green-400" />, live ? 'Claude is ready' : 'Claude is open'];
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

  return (
    <div className={footerStripClass}>
      {full ? (
        <>
          {lines}
          {restart}
          <button
            type="button"
            onClick={() => onZoom(-1)}
            disabled={fontSize <= TERMINAL_FONT_MIN}
            aria-label="Smaller text"
            className={`${squareClass()} text-sm disabled:opacity-40`}
          >
            A−
          </button>
          <button
            type="button"
            onClick={() => onZoom(1)}
            disabled={fontSize >= TERMINAL_FONT_MAX}
            aria-label="Bigger text"
            className={`${squareClass()} text-sm disabled:opacity-40`}
          >
            A+
          </button>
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
          <button type="button" onClick={onClose} aria-label={running ? 'End Claude and close the terminal' : 'Close the terminal'} className={squareClass()}>
            {running ? <PowerIcon className="size-5" /> : '✕'}
          </button>
          <button type="button" onClick={onOpen} aria-label="Open the terminal" className={squareClass(true)}>
            <ChevronUpIcon className="size-5" />
          </button>
        </>
      )}
    </div>
  );
}

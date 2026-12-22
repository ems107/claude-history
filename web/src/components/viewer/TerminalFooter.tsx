import type { LiveInfo } from '@claude-history/shared';
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, PromptIcon, RestartIcon, ShieldIcon } from '../icons.tsx';
import { formatDateTimeShort } from '../../lib/format.ts';
import { stepTerminalFontSize, TERMINAL_FONT_MAX, TERMINAL_FONT_MIN } from '../../lib/terminalPrefs.ts';
import { isWaiting, isWorking } from './WorkingIndicator.tsx';

/**
 * The foot of a session on a phone, edge to edge. One shape for everything that
 * can stand there, so that nothing on the page moves when one takes the place of
 * another.
 */
export const footerStripClass =
  'flex min-h-14 shrink-0 items-center gap-2 bg-[var(--bg-raised)] px-2.5 pt-2 pb-[calc(0.5rem+var(--safe-bottom))]';

/**
 * The buttons of the foot and of the keys above it: filled and without a border,
 * because side by side they are a panel of keys, and a frame around each is all
 * anybody would see. **One at a time in the accent**: what is done next.
 */
const BUTTON = 'inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium disabled:opacity-40';
export const quietButton = `${BUTTON} bg-[var(--bg-hover)] text-[var(--text)]/80 active:bg-[var(--border)]`;
export const mainButton = `${BUTTON} bg-[var(--accent)] text-[var(--accent-ink)] active:brightness-90`;

const folderOf = (cwd: string): string => cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? cwd;

/**
 * The terminal and how it is. The tile is a prompt, or a shield when it runs with
 * administrator rights, and the dot in its corner is the state.
 */
function Status({
  dot,
  elevated = false,
  title,
  detail,
}: {
  dot: string | null;
  elevated?: boolean;
  title: string;
  detail: string | null;
}) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      <span
        className={`relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-hover)] ${
          elevated ? 'text-amber-300' : dot ? 'text-[var(--text)]' : 'text-[var(--text-dim)]'
        }`}
      >
        {elevated ? (
          <span role="img" aria-label="Administrator">
            <ShieldIcon className="size-[18px]" />
          </span>
        ) : (
          <PromptIcon className="size-[18px]" />
        )}
        {dot && (
          <span
            aria-hidden
            className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-[var(--bg-raised)] ${dot}`}
          />
        )}
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-sm font-medium text-[var(--text)]">{title}</span>
        <span className="mt-0.5 block truncate text-xs text-[var(--text-dim)]">{detail}</span>
      </span>
    </span>
  );
}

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
    <div className={`${footerStripClass} border-t border-[var(--border)]`}>
      <Status dot={null} title={starting ? 'Starting Claude…' : 'Terminal closed'} detail={cwd && folderOf(cwd)} />
      {onStartElevated && (
        <button
          type="button"
          onClick={onStartElevated}
          disabled={starting}
          aria-label="Open as administrator"
          className={`${quietButton} px-3 text-amber-300`}
        >
          <ShieldIcon className="size-4" />
          Admin
        </button>
      )}
      <button type="button" onClick={onStart} disabled={starting} className={`${mainButton} px-5`}>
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
 * never beside it while the terminal is open.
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
  onOpen: () => void;
  onHide: () => void;
  onClose: () => void;
  /** Absent while it runs, or while something forbids starting it. */
  onRestart?: () => void;
  restarting: boolean;
}) {
  const [dot, title] = !running
    ? [exitCode === 0 ? 'bg-zinc-500' : 'bg-red-400', `Ended (code ${String(exitCode ?? 'killed')})`]
    : isWaiting(live)
      ? ['animate-pulse bg-amber-400', full ? 'Waiting' : 'Waiting for you']
      : isWorking(live)
        ? ['animate-pulse bg-[var(--accent)]', 'Working']
        : ['bg-green-400', live ? 'Ready' : 'Open'];
  const status = (
    <Status
      dot={dot}
      elevated={elevated}
      title={title}
      // Open, the buttons leave room for the folder alone.
      detail={`${cwd ? folderOf(cwd) : ''}${startedAt && !full ? ` · since ${formatDateTimeShort(startedAt)}` : ''}`}
    />
  );
  const restart = onRestart && (
    <button type="button" onClick={onRestart} disabled={restarting} aria-label="Start again" className={`${quietButton} w-10`}>
      <RestartIcon className="size-[18px]" />
    </button>
  );
  const close = (
    <button
      type="button"
      onClick={onClose}
      aria-label={running ? 'End Claude and close the terminal' : 'Close the terminal'}
      className={`${quietButton} pr-3 pl-2.5`}
    >
      <CloseIcon className="size-4" />
      Close
    </button>
  );

  if (!full) {
    return (
      <div className={`${footerStripClass} border-t border-[var(--border)]`}>
        <button type="button" onClick={onOpen} className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center text-left">
          {status}
        </button>
        {restart}
        {close}
        <button type="button" onClick={onOpen} aria-label="Open the terminal" className={`${mainButton} w-11`}>
          <ChevronUpIcon className="size-5" />
        </button>
      </div>
    );
  }
  // The focus stays where it is, in the terminal or out of it. Given to it, the
  // keyboard would come up and this strip go at the first press; taken from it, the
  // keyboard would close on whoever was typing.
  const zoom = (dir: 1 | -1, label: string, size: string, disabled: boolean) => (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => stepTerminalFontSize(dir)}
      disabled={disabled}
      aria-label={label}
      className={`h-full w-9 cursor-pointer active:bg-[var(--border)] disabled:opacity-40 ${size}`}
    >
      A
    </button>
  );
  return (
    <div className={footerStripClass}>
      {status}
      {restart}
      {close}
      {/* Not on a program that has ended, whose row has the button to start it. */}
      {running && (
        <span className={`${quietButton} gap-0 overflow-hidden active:bg-[var(--bg-hover)]`}>
          {zoom(-1, 'Smaller text', 'text-xs', fontSize <= TERMINAL_FONT_MIN)}
          {zoom(1, 'Bigger text', 'text-lg', fontSize >= TERMINAL_FONT_MAX)}
        </span>
      )}
      <button type="button" onClick={onHide} aria-label="Hide the terminal" className={`${quietButton} w-11`}>
        <ChevronDownIcon className="size-5" />
      </button>
    </div>
  );
}

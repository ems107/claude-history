import type { LiveInfo } from '@claude-history/shared';
import type { ReactNode } from 'react';
import { formatDateTime } from '../../lib/format.ts';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  MaximiseIcon,
  PinIcon,
  RestartIcon,
  RestoreIcon,
  ShieldIcon,
} from '../icons.tsx';
import { terminalState, TerminalTile, TextSize } from './terminalParts.tsx';

const BUTTON =
  'inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs disabled:cursor-default disabled:opacity-40';
/** A button of a terminal's bar on a desktop: nothing but its icon and its word until pointed at. */
export const barButton = `${BUTTON} text-[var(--text-dim)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]`;
const barHeldButton = `${BUTTON} bg-[var(--accent)]/15 text-[var(--accent)]`;
/** The one thing to do next. */
const barMainButton = `${BUTTON} bg-[var(--accent)] font-medium text-[var(--accent-ink)] hover:brightness-110`;
const barClass = '@container flex h-10 shrink-0 items-center gap-2 bg-[var(--bg-raised)] pr-1.5 pl-2 text-xs';

/**
 * The word beside an icon, which goes where the bar is narrow: a side panel open in
 * a small window leaves it a third of its width. The tooltip says it then.
 */
export function BarLabel({ children }: { children: ReactNode }) {
  return <span className="@max-[36rem]:sr-only">{children}</span>;
}

/**
 * A long path with its middle taken out, rather than its end.
 *
 * The cwd of a session started from the app is a temp folder six segments deep,
 * and the only two anybody reads are the first (which drive) and the last
 * (which project). Cut by SEGMENT rather than by character count, so what is
 * left is still a path. If it is still too wide the box truncates it, and that
 * truncation eats the front — see `truncate-start` in `styles.css`.
 */
function elidePath(path: string): string {
  const parts = path.split(/[\\/]/);
  if (parts.length <= 5) return path;
  const sep = path.includes('\\') ? '\\' : '/';
  return [parts[0], parts[1], '…', parts[parts.length - 2], parts[parts.length - 1]].join(sep);
}

/** The folder a terminal runs in, by the end of its path that tells it from another. */
export function Folder({ cwd }: { cwd: string | null }) {
  return (
    <span className="truncate-start min-w-0 flex-1 truncate text-[var(--text-dim)]" title={cwd ?? undefined}>
      {cwd && elidePath(cwd)}
    </span>
  );
}

/** No terminal here yet, on a desktop. What it says is not a button, and the two on it are. */
export function StartTerminalBar({
  cwd,
  starting,
  paddingRight,
  onStart,
  onStartElevated,
}: {
  cwd: string | null;
  starting: boolean;
  /** For the follow pill, where the column reaches the window's edge. */
  paddingRight?: string;
  onStart: () => void;
  /**
   * Absent where administrator terminals cannot start. They are off until somebody
   * turns them on, and Settings is where that is told.
   */
  onStartElevated?: () => void;
}) {
  return (
    <div className={`${barClass} rounded-lg border border-[var(--border)]`} style={{ paddingRight }}>
      <TerminalTile dot={null} small />
      <span className="shrink-0 text-[13px] font-medium text-[var(--text)]">{starting ? 'Starting Claude…' : 'Terminal closed'}</span>
      <Folder cwd={cwd} />
      {onStartElevated && (
        <button
          type="button"
          onClick={onStartElevated}
          disabled={starting}
          title="Continue this conversation with Claude, as administrator"
          className={`${barButton} text-amber-300 hover:text-amber-200`}
        >
          <ShieldIcon className="size-3.5" />
          Admin
        </button>
      )}
      <button
        type="button"
        onClick={onStart}
        disabled={starting}
        title="Continue this conversation with Claude, in a terminal here"
        className={`${barMainButton} min-w-16`}
      >
        Open
      </button>
    </div>
  );
}

/**
 * The bar of a session's terminal on a desktop.
 *
 * Put away it is all there is of it, and a click anywhere on it opens the
 * terminal: the panel around it does that, so here it is only drawn as something
 * to press. What opens it and what hides it are the same spot.
 */
export function TerminalBar({
  open,
  full,
  running,
  exitCode,
  elevated,
  cwd,
  startedAt,
  pid,
  live,
  fontSize,
  pinned,
  onZoom,
  onPin,
  onOpen,
  onHide,
  onFull,
  onClose,
  onRestart,
  restarting,
}: {
  open: boolean;
  full: boolean;
  running: boolean;
  exitCode: number | null;
  elevated: boolean;
  cwd: string | null;
  startedAt: string | null;
  pid: number | null;
  live: LiveInfo | null;
  fontSize: number;
  pinned: boolean;
  onZoom: (dir: 1 | -1) => void;
  onPin: () => void;
  onOpen: () => void;
  onHide: () => void;
  /** Fill the page, or go back to a panel. */
  onFull: () => void;
  onClose: () => void;
  /** Absent while it runs, or while something forbids starting it. */
  onRestart?: () => void;
  restarting: boolean;
}) {
  const { dot, title } = terminalState({ running, exitCode }, live);
  return (
    <div
      className={`${barClass} ${open ? 'border-b border-[var(--border)]' : 'cursor-pointer hover:bg-[var(--bg-hover)]'}`}
      title={open ? undefined : 'Click to open the terminal'}
    >
      <TerminalTile dot={dot} elevated={elevated} small />
      <span
        className="shrink-0 text-[13px] font-medium text-[var(--text)]"
        title={[startedAt && `Since ${formatDateTime(startedAt)}`, pid && `pid ${String(pid)}`].filter(Boolean).join(' · ') || undefined}
      >
        {title}
      </span>
      <Folder cwd={cwd} />
      <div className="flex shrink-0 items-center gap-0.5">
        {onRestart && (
          <button type="button" onClick={onRestart} disabled={restarting} title="Start Claude again" className={barButton}>
            <RestartIcon className="size-3.5" />
            <BarLabel>{restarting ? 'Starting…' : 'Start again'}</BarLabel>
          </button>
        )}
        {/* A bar put away has no text to size, and one that fills the page is the
            one most worth sizing. */}
        {open && (
          <TextSize
            fontSize={fontSize}
            onStep={onZoom}
            className="flex text-[13px] text-[var(--text-dim)] @max-[20rem]:hidden"
            buttonClass="h-7 w-7 rounded-md hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          />
        )}
        {/* Only where the focus rule applies, which it answers. The word never
            changes, or the icon would slide out from under the pointer. */}
        {open && !full && (
          <button
            type="button"
            aria-pressed={pinned}
            onClick={onPin}
            title={pinned ? 'Pinned open — click to let the focus put it away again' : 'Keep it open even when the focus goes elsewhere'}
            className={pinned ? barHeldButton : barButton}
          >
            <PinIcon className="size-3.5" filled={pinned} />
            <BarLabel>Pin</BarLabel>
          </button>
        )}
        <button
          type="button"
          onClick={onFull}
          title={full ? 'Back to a panel under the conversation — the terminal is not closed' : 'Fill the page'}
          className={barButton}
        >
          {full ? <RestoreIcon className="size-3.5" /> : <MaximiseIcon className="size-3.5" />}
          <BarLabel>{full ? 'Restore' : 'Maximise'}</BarLabel>
        </button>
        <button
          type="button"
          onClick={onClose}
          title={running ? 'End Claude and close this terminal' : 'Close this terminal'}
          className={`${barButton} hover:bg-red-500/15 hover:text-red-300`}
        >
          <CloseIcon className="size-3.5" />
          <BarLabel>Close</BarLabel>
        </button>
        {!full && (
          <button
            type="button"
            onClick={open ? onHide : onOpen}
            title={open ? 'Hide the terminal — it goes on running' : 'Open the terminal'}
            className={`ml-1 @min-[36rem]:min-w-16 ${open ? barButton : barMainButton}`}
          >
            {open ? <ChevronDownIcon className="size-3.5" /> : <ChevronUpIcon className="size-3.5" />}
            <BarLabel>{open ? 'Hide' : 'Open'}</BarLabel>
          </button>
        )}
      </div>
    </div>
  );
}

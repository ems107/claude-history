import type { LiveInfo } from '@claude-history/shared';
import { keepKeyboard } from '../../lib/mobile.ts';
import { TERMINAL_FONT_MAX, TERMINAL_FONT_MIN } from '../../lib/terminalPrefs.ts';
import { PromptIcon, ShieldIcon } from '../icons.tsx';
import { isWaiting, isWorking } from './WorkingIndicator.tsx';

/** What the bar a desktop draws and the foot a phone does have in common. */

/** How a session's terminal is, in a word and in the colour of its dot. */
export function terminalState(terminal: { running: boolean; exitCode: number | null }, live: LiveInfo | null): {
  dot: string;
  title: string;
} {
  if (!terminal.running) {
    const { exitCode } = terminal;
    return { dot: exitCode === 0 ? 'bg-zinc-500' : 'bg-red-400', title: `Ended (code ${String(exitCode ?? 'killed')})` };
  }
  if (isWaiting(live)) return { dot: 'animate-pulse bg-amber-400', title: 'Waiting for you' };
  if (isWorking(live)) return { dot: 'animate-pulse bg-[var(--accent)]', title: 'Working' };
  return { dot: 'bg-green-400', title: live ? 'Ready' : 'Open' };
}

/**
 * A prompt, or a shield when it runs with administrator rights, with its state as
 * a dot in the corner. No dot is no terminal.
 */
export function TerminalTile({ dot, elevated = false, small = false }: { dot: string | null; elevated?: boolean; small?: boolean }) {
  const icon = small ? 'size-3.5' : 'size-[18px]';
  return (
    <span
      className={`relative flex shrink-0 items-center justify-center bg-[var(--bg-hover)] ${small ? 'size-6 rounded-md' : 'size-9 rounded-lg'} ${
        elevated ? 'text-amber-300' : dot ? 'text-[var(--text)]' : 'text-[var(--text-dim)]'
      }`}
    >
      {elevated ? (
        <span role="img" aria-label="Administrator" title="Administrator">
          <ShieldIcon className={icon} />
        </span>
      ) : (
        <PromptIcon className={icon} />
      )}
      {dot && (
        <span
          aria-hidden
          className={`absolute -right-0.5 -bottom-0.5 rounded-full border-2 border-[var(--bg-raised)] ${small ? 'size-2.5' : 'size-3'} ${dot}`}
        />
      )}
    </span>
  );
}

/**
 * The size of the text, in every terminal. The two letters say what they do; the
 * number is in the tooltip, because a reading on the bar would push what is beside
 * it out from under the pointer.
 *
 * The press leaves a phone's keyboard as it is ([keepKeyboard]).
 */
export function TextSize({
  fontSize,
  onStep,
  onPress,
  className,
  buttonClass,
}: {
  fontSize: number;
  onStep: (dir: 1 | -1) => void;
  onPress?: () => void;
  className: string;
  buttonClass: string;
}) {
  const step = (dir: 1 | -1, label: string, size: string, disabled: boolean) => (
    <button
      type="button"
      onPointerDown={(e) => {
        onPress?.();
        keepKeyboard(e);
      }}
      // What `preventDefault` does not cover for a mouse: the focus.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onStep(dir)}
      disabled={disabled}
      aria-label={label}
      title={`${label}, in every terminal (now ${String(fontSize)} px)`}
      className={`cursor-pointer font-medium disabled:cursor-default disabled:opacity-40 ${buttonClass} ${size}`}
    >
      A
    </button>
  );
  return (
    <span className={className}>
      {step(-1, 'Smaller text', 'text-[0.8em]', fontSize <= TERMINAL_FONT_MIN)}
      {step(1, 'Bigger text', 'text-[1.25em]', fontSize >= TERMINAL_FONT_MAX)}
    </span>
  );
}

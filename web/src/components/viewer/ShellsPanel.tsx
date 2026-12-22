import type { ShellInfo } from '@claude-history/shared';
import { useEffect, useRef, useState } from 'react';
import type { ShellsState } from '../../api/useShells.ts';
import { useIsMobile, useTerminalKeyboard } from '../../lib/mobile.ts';
import { stepTerminalFontSize, TERMINAL_FONT_MAX, TERMINAL_FONT_MIN } from '../../lib/terminalPrefs.ts';
import { actionClass } from '../controlClass.ts';
import { PasteBox, SHIFT_ENTER_WIN32, TerminalKeys, useGiveWay, useTerminalScreen } from './terminalScreen.tsx';

/**
 * The PowerShells of this session: the ones a message's `Run` opened and the
 * ones opened here, in one row of tabs with the chosen one below.
 *
 * Closing the panel, the tab or the browser only lets go of the picture. The
 * shells are the server's, and end when they are closed, when somebody types
 * `exit`, or with the server.
 */
/** The keyboard is up for a shell of this panel, and not for Claude's terminal beside it. */
const useShellKeyboard = () => useTerminalKeyboard('[data-inspector] [data-terminal]');

export function ShellsPanel({
  state,
  yieldTo,
}: {
  state: ShellsState;
  /** Changes when the page goes to something in the conversation. See [useGiveWay]. */
  yieldTo: string;
}) {
  const { shells, blockedReason, selected, select, open, opening, close, error, refresh, focusRequest, focusTaken } = state;
  // On a short window the keyboard leaves room for the shell or for what is
  // around it, and it is the shell that is being typed into.
  const typing = useShellKeyboard();
  return (
    <div className={`flex h-full flex-col gap-2 ${typing ? '[&>*:not([data-terminal])]:hidden' : 'p-2'}`}>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <button
          type="button"
          className={actionClass}
          disabled={opening || blockedReason !== null}
          onClick={() => open({})}
          title="Open a PowerShell in this session's folder"
        >
          + New PowerShell
        </button>
        <button
          type="button"
          className={`${actionClass} text-amber-300`}
          disabled={opening || blockedReason !== null}
          onClick={() => open({ elevated: true })}
          title="Open a PowerShell in this session's folder with administrator rights"
        >
          🛡 New as administrator
        </button>
        {opening && <span className="text-xs text-[var(--text-dim)]">opening…</span>}
      </div>
      {(error ?? blockedReason) && (
        <p className={`shrink-0 text-xs ${error ? 'text-red-300' : 'text-amber-300'}`}>{error ?? blockedReason}</p>
      )}
      {shells.length > 0 && (
        <div className="flex max-h-24 shrink-0 flex-wrap gap-1 overflow-y-auto max-md:flex-nowrap max-md:overflow-x-auto">
          {shells.map((s) => (
            <ShellTab
              key={s.id}
              shell={s}
              active={s.id === selected?.id}
              onSelect={() => select(s.id)}
              onClose={() => close(s.id)}
            />
          ))}
        </div>
      )}
      {selected ? (
        <ShellView key={selected.id} shell={selected} focusRequest={focusRequest?.id === selected.id ? focusRequest : null} onFocusTaken={focusTaken} onStale={refresh} yieldTo={yieldTo} />
      ) : (
        !opening && (
          <p className="text-xs text-[var(--text-dim)]">
            No PowerShell is open for this session. Open one here, or press Run on a PowerShell block of a message.
          </p>
        )
      )}
    </div>
  );
}

/** What it was opened to run, or where it is. */
function labelOf(s: ShellInfo): string {
  const line = s.command?.split('\n').find((l) => l.trim() !== '');
  return line?.trim() ?? s.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? 'PowerShell';
}

function ShellTab({
  shell,
  active,
  onSelect,
  onClose,
}: {
  shell: ShellInfo;
  active: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  // The row scrolls, and a shell just opened is the last one in it.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <span
      ref={ref}
      className={`inline-flex max-w-full shrink-0 items-center rounded border text-xs ${
        active ? 'border-[var(--accent)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-dim)]'
      }`}
    >
      <button
        type="button"
        aria-pressed={active}
        onClick={onSelect}
        title={shell.command ?? shell.cwd}
        className="flex min-w-0 cursor-pointer items-center gap-1.5 py-0.5 pl-2 max-md:min-h-10"
      >
        <span
          aria-label={shell.running ? 'running' : 'ended'}
          className={`size-1.5 shrink-0 rounded-full ${
            shell.running ? 'bg-green-400' : shell.exit?.code === 0 ? 'bg-zinc-500' : 'bg-red-400'
          }`}
        />
        {shell.elevated && <span className="shrink-0">🛡</span>}
        <span className="max-w-40 truncate font-mono">{labelOf(shell)}</span>
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close this PowerShell"
        title={shell.running ? 'End this PowerShell and close it' : 'Close it'}
        className="cursor-pointer px-1.5 py-0.5 hover:text-[var(--text)] max-md:min-h-10 max-md:min-w-10"
      >
        ×
      </button>
    </span>
  );
}

function ShellView({
  shell,
  focusRequest,
  onFocusTaken,
  onStale,
  yieldTo,
}: {
  shell: ShellInfo;
  focusRequest: ShellsState['focusRequest'];
  onFocusTaken: () => void;
  onStale: () => void;
  yieldTo: string;
}) {
  const mobile = useIsMobile();
  const typing = useShellKeyboard();
  const [asked, setFull] = useState(false);
  /** Filling the page. The panel is all of it on a phone already. */
  const full = asked && !mobile;
  useGiveWay(yieldTo, () => setFull(false));
  const [pasting, setPasting] = useState(false);
  // Its own, and not the panel's: the socket clears it whenever it opens, which
  // would wipe out why the last `Run` was refused.
  const [lineError, setLineError] = useState<string | null>(null);
  const { hostRef, termRef, mods, armMod, fontSize, zoomBy, send } = useTerminalScreen({
    active: true,
    path: `/api/shells/${shell.id}/ws`,
    mobile,
    // The effect below does it.
    autoFocus: false,
    shiftEnter: SHIFT_ENTER_WIN32,
    onError: setLineError,
    onStale,
  });
  // An effect and not the hook's own focus on mount: the event announcing a shell
  // can beat the answer to the request that opened it, and then this is already
  // mounted when it learns the shell is its own. Never on a phone, where the focus
  // is the keyboard and would cover the output somebody came to see.
  useEffect(() => {
    if (!focusRequest) return;
    if (!mobile) termRef.current?.focus();
    onFocusTaken();
  }, [focusRequest, onFocusTaken, mobile, termRef]);
  // On a phone the focus is the keyboard, which would take this very row away.
  const zoom = mobile ? stepTerminalFontSize : zoomBy;
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  const barButton =
    'shrink-0 cursor-pointer rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 max-md:min-h-10 max-md:min-w-10';

  return (
    // One element whatever `full` says: xterm is attached to the host inside it,
    // and moving it in the tree would take the terminal's DOM with it.
    <div
      data-terminal
      className={
        full
          ? 'absolute inset-0 z-20 flex flex-col bg-[var(--bg)]'
          : 'flex min-h-40 flex-1 flex-col overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]'
      }
    >
      <div
        className={`flex shrink-0 items-center gap-1.5 border-b border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-dim)] ${
          typing ? 'hidden' : ''
        }`}
      >
        {shell.elevated && (
          <span className="shrink-0 rounded bg-amber-500/15 px-1 text-amber-300">🛡 Administrator</span>
        )}
        {!shell.running && <span className="shrink-0">exited (code {shell.exit?.code ?? 'killed'})</span>}
        <span className="truncate-start min-w-0 flex-1 truncate" title={shell.cwd}>
          {shell.cwd}
        </span>
        <button
          type="button"
          className={barButton}
          disabled={fontSize <= TERMINAL_FONT_MIN}
          onMouseDown={keepFocus}
          onClick={() => zoom(-1)}
          title={`Smaller text, in every terminal (now ${String(fontSize)} px)`}
        >
          A−
        </button>
        <button
          type="button"
          className={barButton}
          disabled={fontSize >= TERMINAL_FONT_MAX}
          onMouseDown={keepFocus}
          onClick={() => zoom(1)}
          title={`Bigger text, in every terminal (now ${String(fontSize)} px)`}
        >
          A+
        </button>
        {!mobile && (
          <button
            type="button"
            className={barButton}
            onClick={() => {
              setFull((v) => !v);
              termRef.current?.focus();
            }}
          >
            {full ? '⤡ restore' : '⤢ maximise'}
          </button>
        )}
      </div>
      {lineError && <p className="shrink-0 px-2 py-1 text-xs text-red-300">{lineError}</p>}
      {shell.command !== null && !typing && (
        <pre className="max-h-24 shrink-0 overflow-auto border-b border-[var(--border)] bg-black/40 px-2 py-1 font-mono text-[11px] whitespace-pre-wrap text-[var(--text-dim)]">
          {shell.command}
        </pre>
      )}
      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden px-1 py-0.5" />
      {mobile && shell.running && !pasting && (
        <TerminalKeys
          onKey={send}
          mods={mods}
          onMod={armMod}
          onPaste={() => setPasting(true)}
        />
      )}
      {mobile && pasting && (
        <PasteBox
          onCancel={() => setPasting(false)}
          onSend={(text) => {
            setPasting(false);
            // PowerShell takes the CR `paste` turns each newline into as Enter;
            // a bare LF is another key to it.
            termRef.current?.paste(text);
            termRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

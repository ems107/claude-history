import type { IPty } from '@lydell/node-pty';
import type { TerminalExit } from '@claude-history/shared';
import {
  TERMINAL_MAX_COLS,
  TERMINAL_MAX_ROWS,
  TERMINAL_MIN_COLS,
  TERMINAL_MIN_ROWS,
} from '@claude-history/shared';
import type { TerminalChild } from './elevatedHost.ts';
import { endPty, type KillScope } from '../util/endPty.ts';
import { cleanEnv } from '../util/launcher.ts';
import { createLogger, localIso } from './logger.ts';

const log = createLogger('terminal');

type NodePty = typeof import('@lydell/node-pty');

/**
 * How much output is kept per terminal so a reconnecting browser can be shown
 * what it missed.
 *
 * A cap in BYTES, trimmed whole chunks at a time from the front. Trimming can
 * cut an escape sequence in half, which is what the repaint nudge in `attach`
 * is for — and why this is a record of what happened rather than a claim to be
 * a faithful screen.
 */
const SCROLLBACK_BYTES = 256 * 1024;

/**
 * Sent before a replay: leave the alternate screen, stop mouse reporting, show
 * the cursor, drop any colour still in force. A truncated backlog can begin
 * inside the sequence that switched one of those on, and then never contain the
 * one that switches it off.
 */
const RESET_BEFORE_REPLAY =
  '\u001b[?1049l\u001b[?1000l\u001b[?1002l\u001b[?1003l\u001b[?1006l\u001b[?25h\u001b[0m';

/**
 * The sequences by which the program inside says whether it wants to hear about
 * modifiers — the one fact that decides whether Shift+Enter can be sent as a key
 * of its own instead of the bare CR every terminal sends for Enter.
 *
 * Two protocols, because two are in use: `CSI > <flags> u` / `CSI < u` push and
 * pop the **kitty keyboard protocol**, and `CSI ? 9001 h` / `l` turn
 * **win32-input-mode** on and off. Claude Code used to push the first and now
 * asks for the second — measured on v2.1.238: `?9001h`, `?1004h`, `?2004h`,
 * `?2031h`, and no kitty push anywhere in the stream. That is how a fix verified
 * once came to fail again with nothing in this repo having changed.
 *
 * Read HERE rather than in the browser, and that is the point: the sequence is
 * sent once, at startup, and the scrollback a reconnecting browser is replayed
 * is bounded — so on a terminal that has been up for a while it has been trimmed
 * away, and a client that learns this from the stream alone is right only until
 * the first reload. The server sees every byte, so it is the only place that can
 * still answer afterwards.
 */
const KEY_MODE_RE = /\u001b\[(?:([<>])[0-9;]*u|\?([0-9;]*)([hl]))/g;

/**
 * How much of a chunk's tail is carried into the next scan. PTY output arrives
 * in arbitrary pieces, and one of them can end halfway through
 * `ESC [ ? 1000;1002;1003;1006;2004;9001 h`.
 */
const MODE_SCAN_TAIL = 64;

/**
 * The modes a newly attached browser is TOLD, because the backlog cannot be
 * trusted to carry them.
 *
 * Each of these is a session-level statement the program makes once, at
 * startup, and every one of them is a visible feature when it survives and a
 * bug report when it does not: **1049** the alternate screen (without it the
 * CLI's repaint lands on top of the replayed text — two status lines, a screen
 * that reads as corrupt), **2004** bracketed paste (without it a paste arrives
 * as typing, so every newline in it submits and only the last fragment is left
 * in the box, with no `[Pasted text]`), **1000/1002/1003/1006** mouse reporting
 * (without it a click never reaches the CLI, so it cannot move the cursor),
 * **1004** focus reporting and **25** the cursor itself. Measured, all four
 * symptoms at once, by shrinking `SCROLLBACK_BYTES` and reattaching.
 *
 * An ALLOW-LIST rather than everything the scanner saw, because a mode is not
 * always a state worth restating: `?2026` (synchronized output) is a frame
 * marker, and a chunk that ends between its `h` and its `l` would have us
 * assert "hold the screen" for ever — a blank panel, arrived at by trying to
 * be faithful. 1049 goes LAST: it decides which buffer everything else lands
 * in.
 */
const REASSERTED_MODES = [25, 1000, 1002, 1003, 1004, 1006, 2004, 1049];

/** What the route hands us: one browser attached to one terminal. */
export interface TerminalClient {
  /** Raw PTY output, as a binary frame. */
  sendBytes(data: Buffer): void;
  /** A control message, as JSON text. */
  sendJson(message: unknown): void;
}

/**
 * One pseudo-terminal as the browsers attached to it see it: the backlog, the
 * modes the program has declared, the size, and who is watching.
 *
 * It knows nothing about WHAT runs inside. `sessionTerminal.ts` puts a
 * `claude.exe` in one and `shells.ts` a PowerShell, and everything a browser
 * needs from either — replay, repaint, keys, resize — is this one code path.
 */
export class TerminalScreen {
  /** Null once the process has exited. The screen itself stays: it is the diagnosis. */
  child: TerminalChild | null;
  exit: TerminalExit | null = null;
  readonly clients = new Set<TerminalClient>();
  /** Whoever else follows this terminal: the prompt box of a session's ([promptBox.ts]). */
  onOutput: ((data: string) => void) | null = null;
  onResize: ((size: { cols: number; rows: number }) => void) | null = null;
  /**
   * When the last browser left, or null while one is attached.
   *
   * The only signal there is for "nobody is there any more", and it needs no
   * cooperation from the browser: the socket is torn down by the tab closing,
   * by a navigation that unmounts the panel, and by the network going away, and
   * we are told about all three the same way. Born at `Date.now()` rather than
   * null, because at the moment of the spawning POST nobody is attached yet —
   * the socket follows a beat later, and a terminal nobody ever attaches to is
   * exactly the kind the session terminal's sweep reaps.
   */
  detachedAt: number | null = Date.now();

  /** Bounded ring of raw UTF-8 output, oldest first. */
  private readonly buffer: Buffer[] = [];
  private bufferBytes = 0;
  /** The program inside has asked to be told about modifiers ([KEY_MODE_RE]). */
  private enhancedKeys = false;
  /**
   * Every DEC private mode the program has set or reset, latest value winning.
   *
   * The state of the terminal as the program believes it to be, which is the
   * one thing a bounded backlog cannot carry ([REASSERTED_MODES]).
   */
  private readonly modes = new Map<number, boolean>();
  /** The tail of the last chunk, so a mode sequence split across two survives. */
  private modeTail = '';
  private cols: number;
  private rows: number;
  /** Names this terminal in the log. */
  private readonly label: string;

  constructor(child: TerminalChild, size: { cols: number; rows: number }, label: string) {
    this.child = child;
    this.cols = size.cols;
    this.rows = size.rows;
    this.label = label;
    child.onData((data) => this.feed(data));
  }

  get running(): boolean {
    return this.child !== null && this.exit === null;
  }

  /** The live process's pid, or null before ConPTY has reported it and after it exits. */
  get pid(): number | null {
    return this.child && this.exit === null && this.child.pid > 0 ? this.child.pid : null;
  }

  get size(): { cols: number; rows: number } {
    return { cols: this.cols, rows: this.rows };
  }

  get cursorShown(): boolean {
    return this.modes.get(25) !== false;
  }

  /** Says something to every browser attached. */
  tell(message: unknown): void {
    for (const client of this.clients) client.sendJson(message);
  }

  /** The process ended by itself: recorded, and said to whoever is watching. */
  ended(exitCode: number | null): void {
    this.exit = { code: exitCode, at: localIso(new Date()) };
    this.child = null;
    this.tell({ t: 'exit', code: exitCode });
  }

  /**
   * Hands over the live child to be killed, and lets every browser go. Null when
   * there was nothing left to kill.
   */
  release(): TerminalChild | null {
    const child = this.child;
    this.child = null;
    this.tell({ t: 'exit', code: null });
    this.clients.clear();
    return child;
  }

  /**
   * Attaches a browser: replays what it missed, then follows. Returns the
   * detach.
   *
   * The replay is raw bytes and can begin mid-escape-sequence, so a live CLI is
   * given a one-column resize nudge afterwards. A full-screen TUI redraws itself
   * on a resize, which repairs anything the truncated backlog left crooked —
   * cheaper, and more reliable, than keeping a rendered screen server-side.
   */
  attach(client: TerminalClient): () => void {
    this.clients.add(client);
    this.detachedAt = null;
    if (this.bufferBytes > 0) {
      client.sendBytes(Buffer.concat([Buffer.from(RESET_BEFORE_REPLAY, 'utf8'), ...this.buffer]));
    }
    /**
     * The modes, AFTER the replay and before the nudge — so the last word on
     * the state of this terminal is the truth rather than whatever the backlog
     * happened to still contain.
     *
     * Only for a live CLI: a panel keeping a dead process's last screen has
     * nothing left to repaint, and putting it into the alternate screen would
     * replace that screen — the diagnosis — with an empty one.
     */
    if (this.child && this.exit === null) {
      const assertion = REASSERTED_MODES.filter((mode) => this.modes.has(mode))
        .map((mode) => `\u001b[?${String(mode)}${this.modes.get(mode) === true ? 'h' : 'l'}`)
        .join('');
      if (assertion) client.sendBytes(Buffer.from(assertion, 'utf8'));
    }
    client.sendJson({
      t: 'ready',
      pid: this.child && this.child.pid > 0 ? this.child.pid : null,
      running: this.child !== null && this.exit === null,
      // The one thing the replay cannot carry: the sequence that asks for it is
      // sent once, at startup, and this backlog is bounded ([KEY_MODE_RE]).
      enhancedKeys: this.enhancedKeys,
    });
    if (this.child && this.exit === null) {
      const { cols, rows } = this;
      try {
        this.child.resize(Math.max(TERMINAL_MIN_COLS, cols - 1), rows);
        this.child.resize(cols, rows);
      } catch {
        // A process that died between the check and here — onExit will say so.
      }
    }
    return () => {
      this.clients.delete(client);
      // The clock only starts on the LAST one out: a second tab watching the
      // same terminal is somebody being there.
      if (this.clients.size === 0) this.detachedAt = Date.now();
    };
  }

  write(data: string): void {
    if (this.running) this.child?.write(data);
  }

  resize(cols: number, rows: number): void {
    ({ cols: this.cols, rows: this.rows } = clampSize(cols, rows));
    this.onResize?.(this.size);
    if (!this.running) return;
    try {
      this.child?.resize(this.cols, this.rows);
    } catch {
      // Same as above: the exit handler is the authority on a dead process.
    }
  }

  private feed(data: string): void {
    const bytes = Buffer.from(data, 'utf8');
    this.append(bytes);
    const before = this.enhancedKeys;
    this.scanModes(data);
    for (const client of this.clients) client.sendBytes(bytes);
    this.onOutput?.(data);
    // Rare enough to be an event rather than a field on the status: the program
    // asks once, at startup, and gives it up on the way out.
    if (this.enhancedKeys !== before) {
      log.info(`${this.label}: modifier-aware keys ${this.enhancedKeys ? 'on' : 'off'}`);
      this.tell({ t: 'keys', enhanced: this.enhancedKeys });
    }
  }

  /**
   * Follows the program's own modes through the output stream: what it has
   * switched on, and therefore what a browser attaching later has to be told
   * ([REASSERTED_MODES]) as well as whether Shift+Enter is a key of its own
   * ([KEY_MODE_RE]).
   *
   * In stream order, because these are sets and resets: the last one wins, and
   * reading them in any other order would answer with a mode that has already
   * been given up. The tail carried over is what survives a chunk boundary, and
   * it never contains a sequence that has already been counted — it begins at
   * the end of the last complete match, or at the last `MODE_SCAN_TAIL` bytes,
   * whichever is later.
   */
  private scanModes(chunk: string): void {
    const s = this.modeTail + chunk;
    let end = 0;
    KEY_MODE_RE.lastIndex = 0;
    for (let m = KEY_MODE_RE.exec(s); m; m = KEY_MODE_RE.exec(s)) {
      end = m.index + m[0].length;
      // `CSI > flags u` pushes the kitty protocol, `CSI < u` pops it.
      if (m[1]) {
        this.enhancedKeys = m[1] === '>';
        continue;
      }
      if (m[2] === undefined) continue;
      // One parameter at a time, because modes arrive several at a time
      // (`CSI ? 1000;1002;9001 h`) and each is its own switch. 9001 is
      // win32-input-mode, which is what Claude Code asks for today.
      const on = m[3] === 'h';
      for (const param of m[2].split(';')) {
        if (!param) continue;
        const mode = Number(param);
        if (!Number.isInteger(mode)) continue;
        this.modes.set(mode, on);
        if (mode === 9001) this.enhancedKeys = on;
      }
    }
    this.modeTail = s.slice(Math.max(end, s.length - MODE_SCAN_TAIL));
  }

  private append(bytes: Buffer): void {
    this.buffer.push(bytes);
    this.bufferBytes += bytes.length;
    while (this.bufferBytes > SCROLLBACK_BYTES && this.buffer.length > 1) {
      const dropped = this.buffer.shift();
      this.bufferBytes -= dropped ? dropped.length : 0;
    }
  }
}

/**
 * The native module, or why it could not be loaded.
 *
 * Imported dynamically and caught: a prebuilt binary that does not load is a
 * broken feature, not a server that will not start, and the reason has to reach
 * the button.
 */
export async function loadNodePty(): Promise<{ pty: NodePty | null; error: string | null }> {
  try {
    const pty = await import('@lydell/node-pty');
    return { pty, error: null };
  } catch (err) {
    log.error('node-pty could not be loaded — terminals in the app are unavailable', err);
    return { pty: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * **The pseudo-console is PINNED, like the Node runtime a release carries.**
 *
 * `useConptyDll` makes node-pty load the `conpty.dll` + `OpenConsole.exe`
 * that ship inside the package instead of asking Windows for its own — and
 * Windows' own is a component that has changed for years and is different on
 * every build. Measured, same app and same CLI on two machines: on Windows
 * 11 26100 the CLI's declarations all arrive, and on Windows 10 19045 the
 * alternate screen, mouse reporting and win32-input-mode never appear at all
 * while `ESC[?25l` comes out as `ESC[25l` — and on the way IN, the kitty
 * encoding for Shift+Enter and the brackets around a paste are eaten, so
 * Shift+Enter sent the prompt and a multi-line paste submitted every line
 * but the last. Four bug reports, one component, and nothing in this app
 * could have corrected for it.
 *
 * A real console window is not affected because there is no pseudo-console
 * in that path at all, and Windows Terminal ships this very OpenConsole
 * rather than using the system's — which is the whole reason it is safe to
 * pin: it is what a terminal on Windows already runs.
 *
 * The fallback covers a host that cannot be LOADED (a stripped copy, a
 * blocked file): better this machine's ConPTY than no terminal. It cannot
 * cover one that loads and then misbehaves, and the log line is there to say
 * which one answered. See [AI_RUNNING_CLAUDE.md].
 */
export function spawnLocal(
  pty: NodePty,
  file: string,
  args: string[],
  options: { cwd: string; env: Record<string, string>; cols: number; rows: number },
  kill: KillScope,
): { child: TerminalChild; host: string } {
  const all = { name: 'xterm-256color', ...options };
  try {
    const child = localChild(pty.spawn(file, args, { ...all, useConptyDll: true }), kill);
    return { child, host: 'the bundled pseudo-console' };
  } catch (err) {
    log.warn(`the bundled pseudo-console could not be used for ${file} — falling back`, err);
    return { child: localChild(pty.spawn(file, args, all), kill), host: 'the pseudo-console this Windows provides' };
  }
}

/** The pseudo-consoles of this process whose program has not ended yet. */
const consoles = new Set<IPty>();

/**
 * Waits for every one of them to end, `ms` at most.
 *
 * What a process that has just closed its terminals does before exiting.
 * Measured: exiting right after closing them, or closing them from an `exit`
 * handler, leaves node hung for good and still holding its port, because
 * node-pty finishes the closing on an event loop that no longer runs.
 */
export async function consolesEnded(ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (consoles.size > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  if (consoles.size > 0) log.warn(`${consoles.size} terminal(s) had not ended after ${ms} ms`);
}

/** A pseudo-console of our own, seen as the `TerminalChild` the service holds. */
function localChild(pty: IPty, kill: KillScope): TerminalChild {
  consoles.add(pty);
  pty.onExit(() => consoles.delete(pty));
  return {
    get pid() {
      return pty.pid;
    },
    write: (data) => pty.write(data),
    resize: (cols, rows) => pty.resize(cols, rows),
    onData: (listener) => {
      pty.onData(listener);
    },
    onExit: (listener) => {
      pty.onExit(({ exitCode }) => listener({ exitCode }));
    },
    terminate: () => endPty(pty, kill),
  };
}

/**
 * The environment of anything drawn in our xterm. `NO_COLOR` goes because it
 * describes whoever launched this server, not this terminal.
 */
export function screenEnv(): Record<string, string> {
  const env = { ...(cleanEnv() as Record<string, string>) };
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  delete env.NO_COLOR;
  return env;
}

export function clampSize(cols: number, rows: number): { cols: number; rows: number } {
  return {
    cols: clamp(cols, TERMINAL_MIN_COLS, TERMINAL_MAX_COLS),
    rows: clamp(rows, TERMINAL_MIN_ROWS, TERMINAL_MAX_ROWS),
  };
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.round(n)));
}

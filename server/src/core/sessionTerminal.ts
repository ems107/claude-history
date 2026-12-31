import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, TerminalStatus } from '@claude-history/shared';
import {
  activeSessionLimitMessage,
  UNBORN_GRACE_MINUTES,
} from '@claude-history/shared';
import type { AppConfig } from '../config.ts';
import { findClaudeCli } from '../util/launcher.ts';
import type { ElevatedHost, TerminalChild } from './elevatedHost.ts';
import type { SessionIndex } from './index.ts';
import { pidAlive } from './live.ts';
import { createLogger, localIso } from './logger.ts';
import type { SessionToReopen } from './reopenSessions.ts';
import { PromptBox } from './promptBox.ts';
import { managedSettingsPath } from './retention.ts';
import type { SessionChatService } from './sessionChat.ts';
import { clampSize, loadNodePty, screenEnv, spawnLocal, type TerminalClient, TerminalScreen } from './terminalScreen.ts';
import {
  appHolderOf,
  atActiveSessionLimit,
  pidOwnedByApp,
  registerWriter,
  type TranscriptWriter,
  type WriterSession,
} from './writerGuard.ts';

const log = createLogger('terminal');

/**
 * A CLI that dies sooner than this never really started, whatever it says on
 * the way out — so its last screen is kept even on a zero exit. Long enough to
 * cover a spawn that fails after printing something, short enough that nobody
 * typing `/exit` lands inside it.
 */
const STARTUP_GRACE_MS = 3_000;

/**
 * How often the unborn-session sweep runs ([sweep]).
 *
 * Shorter than the chat's 30 s so a one-minute rule lands between 60 and 75
 * seconds rather than between 60 and 90 — and it can afford to be: the tick
 * walks a map that is normally empty and asks the disk nothing until a terminal
 * is actually a candidate.
 */
const TICK_MS = 15_000;

interface TerminalProcess {
  sessionId: string;
  cwd: string;
  /** The CLI runs inside the elevated host rather than in a pseudo-console of ours. */
  elevated: boolean;
  startedAt: Date;
  screen: TerminalScreen;
  prompt: PromptBox;
  /** The conversation it was last seen on ([SessionTerminalService.conversationOf]). */
  conversation: string;
}

/**
 * The embedded terminals: one `claude.exe` per session, inside a Windows
 * pseudo-console, with no shell around it.
 *
 * **No shell is load-bearing.** The pid of the PTY's direct child is the one
 * Claude Code registers in `~/.claude/sessions/<pid>.json`, so the two-writers
 * guard keeps working unchanged; with a shell in between, the pid we know would
 * be the shell's and Claude's would be a grandchild we would have to go looking
 * for — and a guard that gets that wrong blocks the app against itself. It also
 * keeps a signed-in remote browser exactly as powerful as the composer already
 * makes it, and no more.
 */
export class SessionTerminalService implements TranscriptWriter {
  readonly what = 'the embedded terminal';
  readonly kind = 'terminal' as const;
  readonly events = new EventEmitter();

  private readonly procs = new Map<string, TerminalProcess>();
  /**
   * Sessions whose elevated CLI has been asked for and has not answered yet.
   *
   * An ordinary spawn is synchronous, so there was never a moment between the
   * check and the process. Going through the host takes a second or two, and in
   * that second this session must already count as held — or the composer, or
   * a second press of the button, would walk straight through the gap.
   */
  private readonly starting = new Map<string, { cols: number; rows: number }>();
  /** This process is about to exit: nothing may start any more ([leave]). */
  private leaving = false;

  /** The native module, or why it could not be loaded — which `blockedReason` says. */
  private pty: typeof import('@lydell/node-pty') | null = null;
  private ptyError: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly index: SessionIndex,
    private readonly chat: SessionChatService,
    private readonly settings: () => AppSettings,
    private readonly elevatedHost: ElevatedHost,
  ) {
    // One listener per SSE client, same as the index's and the chat's emitters.
    this.events.setMaxListeners(100);
    this.index.events.on('live-changed', () => this.noticeMoves());
    registerWriter(this);
  }

  /** Loads the native module. Failure is recorded, never thrown. */
  async start(): Promise<void> {
    this.timer = setInterval(() => this.sweep(), TICK_MS);
    this.timer.unref();
    ({ pty: this.pty, error: this.ptyError } = await loadNodePty());
  }

  // ---- TranscriptWriter ----

  holds(sessionId: string): boolean {
    return this.running(sessionId) || this.starting.has(sessionId);
  }

  /**
   * Read from the live getter every time, never from a snapshot: ConPTY reports
   * the child's pid on `ready_datapipe`, about 100 ms after the spawn returns,
   * and until then `pty.pid` is 0.
   */
  ownsPid(pid: number): boolean {
    for (const p of this.procs.values()) if (p.screen.child?.pid === pid) return true;
    return false;
  }

  // ---- public API ----

  /** Is the CLI inside this session's terminal still alive? */
  running(sessionId: string): boolean {
    return this.procs.get(sessionId)?.screen.running ?? false;
  }

  /**
   * Why a terminal cannot be started, in the words the start bar shows. One
   * string for the endpoint and the button both, exactly like the composer's
   * `sendBlockedReason`.
   */
  blockedReason(sessionId: string): string | null {
    return this.startReason(sessionId) ?? this.limitReason(sessionId);
  }

  private startReason(sessionId: string): string | null {
    if (this.leaving) return 'The app is restarting. Try again in a moment.';
    const s = this.settings();
    if (!s.chatEnabled) return 'Sending from the app is turned off in Settings.';
    if (s.chatMode !== 'terminal') return 'The app is set to use the composer instead of a terminal.';
    if (!this.pty) {
      return `The terminal backend could not be loaded: ${this.ptyError ?? 'unknown error'}`;
    }
    // The index first and a reservation second, like the composer: a session
    // being born has no summary to read a folder off.
    const cwd = this.chat.cwdOf(sessionId);
    if (!cwd) return 'This session is not in the index.';
    if (!findClaudeCli()) return 'The Claude Code CLI could not be found.';
    if (!fs.existsSync(cwd)) return `The project folder no longer exists: ${cwd}`;
    // Another part of this app already holding it — the composer, today.
    const holder = appHolderOf(sessionId, this);
    if (holder) {
      return `This session is already open in ${holder}. Close it if you want to continue here.`;
    }
    // Another session's terminal, which a `/clear` or a `/resume` took here.
    for (const other of this.procs.keys()) {
      if (other !== sessionId && this.running(other) && this.conversationOf(other) === sessionId) {
        return 'This conversation is open in the terminal of another session, which moved to it. Close that terminal if you want to continue here.';
      }
    }
    // A real terminal elsewhere. Our own pids are excluded (they register in
    // ~/.claude/sessions like any other CLI), and `pidAlive` is re-checked
    // rather than trusted from the list, which is only rebuilt when something
    // writes to that directory — a CLI killed outright writes nothing on the
    // way out, so its entry would block us forever.
    if (this.index.liveSessions.some((l) => l.sessionId === sessionId && !pidOwnedByApp(l.pid) && pidAlive(l.pid))) {
      return 'This session is already open in a terminal. Close it if you want to continue here.';
    }
    return null;
  }

  /**
   * One cap for both doors: a composer process elsewhere in the app fills one
   * of these slots too, because what it costs is the same machine.
   */
  private limitReason(sessionId: string): string | null {
    const max = this.settings().maxActiveSessions;
    return atActiveSessionLimit(sessionId, max) ? activeSessionLimitMessage(max) : null;
  }

  /**
   * The same question for a terminal with administrator rights: everything
   * above, and then whatever the elevated host is missing.
   */
  elevatedBlockedReason(sessionId: string): string | null {
    return this.blockedReason(sessionId) ?? this.elevatedHost.blockedReason();
  }

  status(sessionId: string): TerminalStatus {
    const p = this.procs.get(sessionId);
    const conversation = this.conversationOf(sessionId);
    return {
      sessionId,
      open: !!p,
      running: this.running(sessionId),
      pid: p?.screen.pid ?? null,
      startedAt: p ? localIso(p.startedAt) : null,
      exit: p?.screen.exit ?? null,
      cwd: p?.cwd ?? this.chat.cwdOf(sessionId),
      blockedReason: this.blockedReason(sessionId),
      elevated: p?.elevated ?? false,
      elevatedBlockedReason: this.elevatedBlockedReason(sessionId),
      movedTo: conversation === sessionId ? null : conversation,
    };
  }

  /**
   * Spawns `claude` inside a pseudo-terminal — ours, or the elevated host's when
   * `elevated` is asked for. Throws the blocked reason, so the route can answer
   * 409 with the same sentence the button would have shown.
   *
   * `restoring` is one that was running before a restart: the cap does not
   * apply to it, because lowering the cap closes nothing.
   */
  async open(sessionId: string, cols: number, rows: number, elevated = false, restoring = false): Promise<void> {
    const blocked =
      this.startReason(sessionId) ??
      (restoring ? null : this.limitReason(sessionId)) ??
      (elevated ? this.elevatedHost.blockedReason() : null);
    if (blocked) throw new Error(blocked);
    if (this.running(sessionId)) return; // already up; the socket just attaches
    if (this.starting.has(sessionId)) throw new Error('This terminal is already starting.');
    const pty = this.pty;
    const cli = findClaudeCli();
    const cwd = this.chat.cwdOf(sessionId);
    if (!pty || !cli || !cwd) throw new Error('The Claude Code CLI could not be found.');

    // Nothing to resume means the session is being born, and the id goes TO the
    // CLI instead of coming back from it — the same question the composer asks,
    // asked of the disk for the same reason: Claude Code writes no transcript
    // when the process starts, only when the first turn does.
    const fresh = !this.hasConversation(sessionId);
    const args = fresh ? ['--session-id', sessionId] : ['--resume', sessionId];

    const options = { cwd, env: terminalEnv(this.config, cwd), ...clampSize(cols, rows) };
    let child: TerminalChild;
    let host: string;
    if (elevated) {
      // The same options, run by the host: the environment is OURS, sent over
      // the wire, because a process the task starts gets the environment of a
      // fresh logon rather than this server's.
      this.starting.set(sessionId, { cols, rows });
      try {
        ({ child, host } = await this.elevatedHost.spawn(sessionId, cli, args, { ...options, kill: 'tree' }));
      } finally {
        this.starting.delete(sessionId);
      }
      host = `${host}, elevated`;
    } else {
      ({ child, host } = spawnLocal(pty, cli, args, options, 'tree'));
    }

    // A terminal holding a dead process's last screen is replaced, not reused —
    // and only now, so a start that failed leaves that screen where it was.
    this.procs.delete(sessionId);

    const screen = new TerminalScreen(child, options, `terminal for ${sessionId}`);
    const p: TerminalProcess = {
      sessionId,
      cwd,
      elevated,
      startedAt: new Date(),
      screen,
      prompt: new PromptBox(screen, (box) => screen.tell({ t: 'prompt', box })),
      conversation: sessionId,
    };
    this.procs.set(sessionId, p);

    child.onExit(({ exitCode }) => {
      /**
       * Whether the terminal outlives the process inside it, and the two
       * answers are both wanted.
       *
       * A CLI that failed to start has its last screen as the only diagnosis
       * there is, and clearing it would turn a readable error into a flash of
       * something — so a bad exit, or one that came too soon to be a real
       * session, keeps the panel with its exit code on the header.
       *
       * Somebody typing `/exit`, though, has said they are done, and leaving a
       * dead panel for them to dismiss by hand is one click that means nothing.
       * A clean exit from a session that actually ran takes the terminal with
       * it and the start bar comes back.
       */
      const lived = Date.now() - p.startedAt.getTime();
      const finished = exitCode === 0 && lived >= STARTUP_GRACE_MS;
      log.info(
        `terminal for ${sessionId} exited (code ${String(exitCode)}) after ${String(Math.round(lived / 1000))}s — ` +
          (finished ? 'closing it' : 'keeping the screen'),
      );
      p.screen.ended(exitCode ?? null);
      p.prompt.dispose();
      if (finished) this.procs.delete(sessionId);
      this.events.emit('terminal-changed', sessionId);
      // The LIVE badge is driven by ~/.claude/sessions, and a CLI on its way out
      // has just removed its file — give the directory a moment, then re-read.
      setTimeout(() => void this.index.refreshLive(), 300);
    });

    log.info(`terminal started for ${sessionId} (${fresh ? '--session-id' : '--resume'}) in ${cwd} via ${host}`);
    this.events.emit('terminal-changed', sessionId);
  }

  /** Attaches a browser ([TerminalScreen.attach]). Returns the detach. */
  attach(sessionId: string, client: TerminalClient): () => void {
    const p = this.procs.get(sessionId);
    if (p) {
      const detach = p.screen.attach(client);
      client.sendJson({ t: 'prompt', box: p.prompt.status });
      return detach;
    }
    client.sendJson({ t: 'error', message: 'No terminal is open for this session.' });
    return () => {};
  }

  write(sessionId: string, data: string): void {
    this.procs.get(sessionId)?.prompt.type(data);
  }

  /**
   * Sends a prompt through the terminal's own prompt box. Throws the reason when
   * it cannot, in the words the page shows ([PromptBox.send]).
   */
  async sendPrompt(sessionId: string, text: string, setAside: boolean): Promise<void> {
    const p = this.procs.get(sessionId);
    if (!p?.screen.running) throw new Error('No terminal is open for this session.');
    if (this.conversationOf(sessionId) !== sessionId) {
      throw new Error('This terminal is on another conversation now. Open it to write there.');
    }
    // A question with a draft under it: setting the draft aside would hand the
    // keys to the question. With the box empty the file is only behind.
    if (p.prompt.status.state !== 'empty' && this.liveEntryOf(p)?.status === 'waiting') {
      throw new Error('Claude is waiting for an answer in the terminal.');
    }
    try {
      await p.prompt.send(text, setAside);
      log.info(`prompt of ${String(text.length)} characters sent to the terminal for ${sessionId}`);
    } catch (err) {
      log.warn(`prompt not sent to the terminal for ${sessionId}`, err);
      throw err;
    }
  }

  resize(sessionId: string, cols: number, rows: number): void {
    this.procs.get(sessionId)?.screen.resize(cols, rows);
  }

  /** Kills the CLI if it is alive and forgets the terminal, screen and all. */
  close(sessionId: string, why = 'closed by the user'): void {
    const p = this.procs.get(sessionId);
    if (!p) return;
    this.procs.delete(sessionId);
    this.killPty(p, why);
    this.events.emit('terminal-changed', sessionId);
    setTimeout(() => void this.index.refreshLive(), 300);
  }

  /** Closes everything and starts nothing more: what this process does before exiting. */
  leave(): void {
    this.leaving = true;
    for (const sessionId of [...this.procs.keys()]) this.close(sessionId, 'the app is restarting');
  }

  /**
   * Is a terminal in the middle of something a restart would destroy?
   *
   * An OPEN terminal is not enough — with no idle timeout one can sit there for
   * days, and blocking every update behind it would quietly stop the app being
   * maintainable. What counts is the CLI actually working, which
   * `~/.claude/sessions` already reports for an interactive session.
   */
  get busy(): boolean {
    return this.activeSessions().some((s) => s.busy);
  }

  /**
   * `TranscriptWriter`: every terminal with a live CLI in it.
   *
   * An OPEN terminal whose CLI has exited is left out — it is a screen kept for
   * the diagnosis, it writes nothing and it costs nothing. `busy` comes from
   * `~/.claude/sessions`, the same reading `busy` above is built on, because an
   * interactive CLI is the one thing that reports its own state there.
   */
  activeSessions(): WriterSession[] {
    const out: WriterSession[] = [];
    for (const [sessionId, p] of this.procs) {
      if (!p.screen.running) continue;
      out.push({ sessionId, busy: this.liveEntryOf(p)?.status === 'busy', startedAt: localIso(p.startedAt) });
    }
    return out;
  }

  /** Every terminal, live or on its way up, that `open` could bring back in another process of this app. */
  toReopen(): SessionToReopen[] {
    const live = [...this.procs.values()]
      .filter((p) => p.screen.running)
      .map((p) => ({ sessionId: this.conversationOf(p.sessionId), elevated: p.elevated, ...p.screen.size }));
    const starting = [...this.starting].map(([sessionId, size]) => ({ sessionId, elevated: true, ...size }));
    // One per conversation: a `/clear` can take a terminal to one that another
    // terminal has open. The elevated one stays, being the harder to get back.
    const byConversation = new Map<string, SessionToReopen>();
    for (const s of [...live, ...starting]) {
      if (this.hasConversation(s.sessionId) && (s.elevated || !byConversation.has(s.sessionId))) {
        byConversation.set(s.sessionId, s);
      }
    }
    return [...byConversation.values()];
  }

  /**
   * The conversation this session's terminal is on now. `/clear` and `/resume`
   * move the CLI to another one without ending the process, and the terminal
   * goes on being the first one's: only the pid file says where it went.
   */
  conversationOf(sessionId: string): string {
    const p = this.procs.get(sessionId);
    return (p && this.liveEntryOf(p)?.sessionId) ?? sessionId;
  }

  /**
   * Says it when a terminal moves to another conversation, for both of them: what
   * can be done from each page has changed. `live-changed` does not, when the CLI
   * moves before it was ever seen on the first one.
   */
  private noticeMoves(): void {
    for (const [sessionId, p] of this.procs) {
      const now = this.conversationOf(sessionId);
      if (now === p.conversation) continue;
      const moved = new Set([sessionId, p.conversation, now]);
      p.conversation = now;
      for (const id of moved) this.events.emit('terminal-changed', id);
    }
  }

  private liveEntryOf(p: TerminalProcess) {
    return p.screen.pid === null ? undefined : this.index.liveSessions.find((l) => l.pid === p.screen.pid);
  }

  /**
   * Has this session a transcript to resume? Asked of the index and then of the
   * disk, because the index is a rescan behind.
   */
  hasConversation(sessionId: string): boolean {
    return this.index.get(sessionId) !== undefined || this.transcriptExists(sessionId);
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const [sessionId, p] of this.procs) {
      this.killPty(p, 'server shutting down');
      this.procs.delete(sessionId);
    }
  }

  // ---- internals ----

  /**
   * Closes the terminals of sessions that never became conversations and have
   * nobody left looking at them ([UNBORN_GRACE_MINUTES]).
   *
   * **The pty still belongs to the server rather than to the tab**, and this is
   * not a retreat from that: a closed tab detaches and comes back to the same
   * terminal, exactly as before. What this adds is the end of that sentence,
   * which was missing — *and if nobody ever comes back, and there was never a
   * conversation here, it does not run for ever*. Before it, leaving `/new`
   * without typing anything left a CLI alive that no page in this app could
   * reach, holding a slot and refusing every guarded action until the server
   * was restarted.
   *
   * Four things are asked, and the last is the one that makes it safe:
   *
   * - a CLI that has already exited is skipped — that entry is a SCREEN, kept
   *   on purpose as the diagnosis of a failed start; it holds no slot, keeps no
   *   reservation alive and costs a buffer;
   * - somebody attached is somebody there, whatever they are doing;
   * - the minute has to have passed since the last one left;
   * - and the session must have no transcript, asked of the INDEX and then of
   *   the DISK — the same two questions `open()` asks to decide `--session-id`
   *   against `--resume`, and for the same reason: Claude Code writes the file
   *   when the first turn runs, and the index is a rescan behind. Anything with
   *   a conversation in it is out of reach of this for good.
   */
  private sweep(): void {
    const graceMs = UNBORN_GRACE_MINUTES * 60_000;
    const now = Date.now();
    // A copy: `close()` deletes from the map we would be walking.
    for (const [sessionId, p] of [...this.procs]) {
      if (!p.screen.running) continue;
      const { clients, detachedAt } = p.screen;
      if (clients.size > 0 || detachedAt === null) continue;
      if (now - detachedAt < graceMs) continue;
      if (this.hasConversation(sessionId)) continue;
      log.info(
        `closing the terminal for ${sessionId} — it never became a conversation and nobody has been ` +
          `attached for ${String(Math.round((now - detachedAt) / 1000))}s`,
      );
      this.close(sessionId);
    }
  }

  private killPty(p: TerminalProcess, why: string): void {
    const child = p.screen.release();
    p.prompt.dispose();
    if (!child) return;
    log.info(`killing terminal for ${p.sessionId} (${why})`);
    child.terminate();
  }

  /** Same question, same answer, as `sessionChat.transcriptExists`. */
  private transcriptExists(sessionId: string): boolean {
    try {
      return fs
        .readdirSync(this.config.projectsDir)
        .some((dir) => fs.existsSync(path.join(this.config.projectsDir, dir, `${sessionId}.jsonl`)));
    } catch {
      return false; // no ~/.claude/projects at all
    }
  }
}

/**
 * The renderer Claude Code's own settings ask for, read the way IT reads them.
 *
 * The same chain as the retention number, in the same order — managed policy,
 * then the project's two files, then the user's — because a preference we are
 * about to enforce with an environment variable has to be the one the CLI would
 * have chosen for itself. Only the terminal's own folder is looked at, as in
 * `retention.ts`: a `tui` set in a parent directory of the cwd is not followed.
 *
 * `null` is a third answer and not the same as `'default'`: nothing said
 * anything, so the choice is Claude Code's (a fresh install, an experiment) and
 * not ours to freeze — see [terminalEnv].
 */
function settingsTui(cwd: string, dataRoot: string): 'default' | 'fullscreen' | null {
  const files = [
    managedSettingsPath(),
    path.join(cwd, '.claude', 'settings.local.json'),
    path.join(cwd, '.claude', 'settings.json'),
    path.join(dataRoot, 'settings.json'),
  ];
  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue; // absent for almost every project, and a half-written one is not an answer
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
    const value = (parsed as Record<string, unknown>).tui;
    if (value === 'default' || value === 'fullscreen') return value;
  }
  return null;
}

/**
 * The environment for a CLI whose display we drew ourselves.
 *
 * `cleanEnv()` first, for the reason every spawn here uses it: inheriting our
 * own `CLAUDE_CODE_*` markers makes the child treat itself as a nested session
 * and stop persisting its transcript. Then the lines that exist only for a
 * terminal, because only a terminal has a screen to be wrong about.
 *
 * **`NO_COLOR` has to go, and it is not hypothetical.** It is not persisted
 * anywhere on this machine — Claude Code injects it into the environment of the
 * subprocesses it runs, so a dev server started from inside a Claude Code
 * session inherits it, passes it on, and the embedded terminal comes up
 * monochrome: measured, ONE SGR sequence against 62 for the same CLI spawned by
 * hand. The variable is a statement about the device that launched us, and the
 * device the CLI is drawing on is this one — an xterm.js panel that renders
 * 24-bit colour and was built to. Same shape as the `CLAUDE_CODE_*` strip:
 * an inherited fact about somebody else's terminal, corrected on the way in.
 *
 * `TERM` and `COLORTERM` are the other half of that sentence. node-pty on
 * Windows takes a `name` and stores it on the terminal object, but **never puts
 * it in the child's environment** (`windowsTerminal.js` reads it and keeps it),
 * so without this the CLI is told nothing at all about what it is talking to.
 *
 * **`CLAUDE_CODE_NO_FLICKER` is here because `killPty` is what it is**, and this
 * one is a bug of OURS being paid for rather than an inherited fact corrected.
 * Claude Code guards the start of its fullscreen renderer with a boot canary: at
 * REPL mount it writes `fullscreenBootPending[<pid>]` into `~/.claude.json`, and
 * removes it either on a clean exit (a hook on `process.on('exit')`) or **ten
 * seconds after the first frame**, which is also what resets the strike counter.
 * A later launch that finds a pending entry whose pid is gone calls it a failed
 * start: one strike drops that launch to the classic renderer with a notice
 * about the last one not having finished starting, and **two** — on the same CLI
 * version — record `fullscreenAutoDisabled`, which outranks the user's setting
 * until `/tui fullscreen` is run or the CLI is updated.
 *
 * We end a terminal with `taskkill /T /F` ([killPty]), and a `TerminateProcess`
 * runs no exit hook. So every terminal closed — or killed with the server —
 * inside that ten-second window leaves a pending entry behind, and the user's
 * `"tui": "fullscreen"` quietly becomes the classic renderer in a real terminal
 * window too, because that bookkeeping is global to the machine. Verified on
 * this one: two orphaned `~/.claude.json.tmp.<pid>` files (an atomic write
 * interrupted mid-flight, which is what a `/F` at arm time looks like), one
 * holding a pending entry for its own pid and the other that plus
 * `fullscreenBootStrikes {count: 1}`, against a terminal log full of
 * `exited (code 1) after 5s` and `after 2s` the same hour.
 *
 * The variable is the only lever that reaches it: read from the binary (2.1.239),
 * `CLAUDE_CODE_NO_FLICKER=1` is checked BEFORE the auto-disable, and the entry
 * path it produces (`env_on`) is not in the set the canary arms for
 * (`settings_on`, `upsell_trial_on`, `ant_default`, `fresh_install_on`,
 * `downsell_on`, `gb_on`) — so it does not merely override the penalty, it stops
 * us earning one. A CLI flag would not do: there is no `--tui`, and
 * `--settings '{"tui":"fullscreen"}'` lands at settings precedence, which is
 * below the auto-disable it has to survive.
 *
 * **Set only for `fullscreen`, and only when a settings file actually says so.**
 * The off direction needs nothing — with `"tui": "default"` the classic renderer
 * is what the setting already chooses and the canary never arms — and a user who
 * has expressed no preference at all is left to Claude Code's own gates rather
 * than having ours frozen in for them. `/tui` inside the terminal still works:
 * its relaunch drops both `CLAUDE_CODE_NO_FLICKER` and
 * `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN` from the child on purpose, and the next
 * terminal opened here reads the file it just wrote. See [AI_RUNNING_CLAUDE.md].
 */
function terminalEnv(config: AppConfig, cwd: string): Record<string, string> {
  const env = screenEnv();
  if (settingsTui(cwd, config.dataRoot) === 'fullscreen') env.CLAUDE_CODE_NO_FLICKER = '1';
  return env;
}

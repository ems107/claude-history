import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type { ShellInfo } from '@claude-history/shared';
import { MAX_SHELL_COMMAND_CHARS, MAX_SHELLS } from '@claude-history/shared';
import { shellArgs } from '../elevated/protocol.ts';
import { cleanEnv, findShell } from '../util/launcher.ts';
import type { ElevatedHost, TerminalChild } from './elevatedHost.ts';
import type { SessionIndex } from './index.ts';
import { safeParse, streamLines } from './jsonl.ts';
import { createLogger } from './logger.ts';
import type { SessionChatService } from './sessionChat.ts';
import { clampSize, loadNodePty, localIso, spawnLocal, type TerminalClient, TerminalScreen } from './terminalScreen.ts';

const log = createLogger('shell');

/** Primary device attributes, and what xterm.js answers to it. */
const IDENTITY_QUERY = '\u001b[c';
const IDENTITY_ANSWER = '\u001b[?1;2c';

interface Shell {
  id: string;
  sessionId: string;
  cwd: string;
  elevated: boolean;
  command: string | null;
  startedAt: Date;
  screen: TerminalScreen;
  /** Somebody has pressed Enter in it — what tells a typed `exit` from a block that ended the shell. */
  typed: boolean;
}

export interface OpenShellRequest {
  sessionId: string;
  /** The block to run, or null for an empty prompt. */
  command: string | null;
  /** The message the block was written in, whose folder it runs in. */
  messageUuid: string | null;
  elevated: boolean;
  cols: number;
  rows: number;
}

/**
 * The PowerShells opened from a session: by hand from its panel, or by running
 * a block of one of its messages. Any number per session.
 *
 * Not a `TranscriptWriter`: a shell holds no transcript, so it blocks neither
 * the embedded terminal nor the composer and fills no session slot. What it
 * shares with them is that it dies with this process, which is why stopping,
 * restarting and updating ask about it too (`util/appSessions.ts`).
 *
 * It belongs to the server, not to the tab, and nothing reaps it: a build left
 * running with nobody watching is an ordinary thing to do with a shell.
 */
export class ShellService {
  readonly events = new EventEmitter();
  private readonly shells = new Map<string, Shell>();
  private pty: typeof import('@lydell/node-pty') | null = null;
  private ptyError: string | null = null;

  constructor(
    private readonly index: SessionIndex,
    private readonly chat: SessionChatService,
    private readonly elevatedHost: ElevatedHost,
  ) {
    this.events.setMaxListeners(100);
  }

  async start(): Promise<void> {
    ({ pty: this.pty, error: this.ptyError } = await loadNodePty());
  }

  /** Every shell, or a session's, oldest first. */
  list(sessionId?: string): ShellInfo[] {
    return [...this.shells.values()].filter((s) => !sessionId || s.sessionId === sessionId).map(infoOf);
  }

  /** The ones with a live process, which is what ending this server would kill. */
  running(): ShellInfo[] {
    return this.list().filter((s) => s.running);
  }

  blockedReason(sessionId: string): string | null {
    if (!this.pty) return `The terminal backend could not be loaded: ${this.ptyError ?? 'unknown error'}`;
    const cwd = this.chat.cwdOf(sessionId);
    if (!cwd) return 'This session is not in the index.';
    if (!fs.existsSync(cwd)) return `The session's folder no longer exists: ${cwd}`;
    return this.limitReason();
  }

  elevatedBlockedReason(sessionId: string): string | null {
    return this.blockedReason(sessionId) ?? this.elevatedHost.blockedReason();
  }

  /** Throws the reason when it cannot be opened, in the words the panel shows. */
  async open(request: OpenShellRequest): Promise<ShellInfo> {
    const { sessionId, command, elevated } = request;
    const cwd = await this.folderFor(request);
    const blocked = this.limitReason() ?? (elevated ? this.elevatedHost.blockedReason() : null);
    if (blocked) throw new Error(blocked);
    if (!this.pty) throw new Error(this.blockedReason(sessionId) ?? 'The terminal backend could not be loaded.');
    if (command !== null && command.length > MAX_SHELL_COMMAND_CHARS) {
      throw new Error('This block is too long to be handed to PowerShell. Copy it into a script instead.');
    }

    const id = randomUUID();
    const file = findShell();
    const args = shellArgs(command);
    const options = { cwd, env: shellEnv(), ...clampSize(request.cols, request.rows) };
    let child: TerminalChild;
    let host: string;
    if (elevated) ({ child, host } = await this.elevatedHost.spawn(id, file, args, options));
    else ({ child, host } = spawnLocal(this.pty, file, args, options, 'process'));

    const shell: Shell = {
      id,
      sessionId,
      cwd,
      elevated,
      command,
      startedAt: new Date(),
      screen: new TerminalScreen(answerIdentity(child), options, `shell ${id}`),
      typed: false,
    };
    this.shells.set(id, shell);
    child.onExit(({ exitCode }) => {
      // Closed from here: already forgotten and announced.
      if (this.shells.get(id) !== shell) return;
      // A typed `exit` is somebody saying they are done. Anything else — a block
      // that ended the shell, a crash — leaves its output, which is the only
      // place its result was ever written.
      const finished = shell.typed && exitCode === 0;
      log.info(`shell ${id} exited (code ${String(exitCode)}) — ${finished ? 'closing it' : 'keeping the screen'}`);
      shell.screen.ended(exitCode ?? null);
      if (finished) this.shells.delete(id);
      this.changed(sessionId);
    });

    // The command itself is not logged: a block can carry a password.
    log.info(
      `shell ${id} started for ${sessionId} in ${cwd} via ${host}` +
        `${elevated ? ', elevated' : ''}${command === null ? '' : `, running a block of ${String(command.length)} chars`}`,
    );
    this.changed(sessionId);
    return infoOf(shell);
  }

  attach(id: string, client: TerminalClient): () => void {
    const shell = this.shells.get(id);
    if (shell) return shell.screen.attach(client);
    client.sendJson({ t: 'error', message: 'This PowerShell is no longer open.' });
    return () => {};
  }

  write(id: string, data: string): void {
    const shell = this.shells.get(id);
    if (!shell) return;
    if (data.includes('\r')) shell.typed = true;
    shell.screen.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    this.shells.get(id)?.screen.resize(cols, rows);
  }

  has(id: string): boolean {
    return this.shells.has(id);
  }

  close(id: string): void {
    const shell = this.shells.get(id);
    if (!shell) return;
    this.shells.delete(id);
    const child = shell.screen.release();
    if (child) {
      log.info(`closing shell ${id}`);
      child.terminate();
    }
    this.changed(shell.sessionId);
  }

  closeAll(): void {
    for (const id of [...this.shells.keys()]) this.close(id);
  }

  // ---- internals ----

  private limitReason(): string | null {
    if (this.running().length < MAX_SHELLS) return null;
    return `The app already has ${String(MAX_SHELLS)} PowerShells open. Close one first.`;
  }

  private changed(sessionId: string): void {
    this.events.emit('shells-changed', sessionId);
  }

  /**
   * The folder a shell starts in: where Claude was when it wrote the block, or
   * the session's own folder for an empty one.
   *
   * The two differ whenever the session had moved, and a relative path in the
   * block means the first. So a message folder that is gone is a refusal and
   * not a fallback: the same command somewhere else is a different command.
   */
  private async folderFor({ sessionId, messageUuid }: OpenShellRequest): Promise<string> {
    const summary = this.index.getScanned(sessionId);
    const written = messageUuid && summary ? await cwdOfMessage(summary.filePath, messageUuid) : null;
    if (written && !fs.existsSync(written)) {
      throw new Error(`The folder this was written in no longer exists: ${written}`);
    }
    if (written) return written;
    const cwd = this.chat.cwdOf(sessionId);
    if (!cwd) throw new Error('This session is not in the index.');
    if (!fs.existsSync(cwd)) throw new Error(`The session's folder no longer exists: ${cwd}`);
    return cwd;
  }
}

/**
 * Answers the "what are you?" the pseudo-console asks at birth, so no browser
 * ever sees it.
 *
 * It holds the shell back for three seconds while nobody answers, and the
 * browser is not attached yet. Left in the backlog it is worse: xterm answers it
 * again on every reattach, and by then the answer is text typed at the prompt.
 * Claude Code's terminal does not need this because the CLI swallows it.
 */
function answerIdentity(child: TerminalChild): TerminalChild {
  return {
    get pid() {
      return child.pid;
    },
    write: (data) => child.write(data),
    resize: (cols, rows) => child.resize(cols, rows),
    onExit: (listener) => child.onExit(listener),
    terminate: () => child.terminate(),
    onData: (listener) =>
      child.onData((data) => {
        const rest = data.replaceAll(IDENTITY_QUERY, '');
        if (rest.length !== data.length) child.write(IDENTITY_ANSWER);
        if (rest) listener(rest);
      }),
  };
}

function infoOf(s: Shell): ShellInfo {
  return {
    id: s.id,
    sessionId: s.sessionId,
    cwd: s.cwd,
    elevated: s.elevated,
    command: s.command,
    running: s.screen.running,
    pid: s.screen.pid,
    startedAt: localIso(s.startedAt),
    exit: s.screen.exit,
  };
}

async function cwdOfMessage(filePath: string, uuid: string): Promise<string | null> {
  for await (const line of streamLines(filePath)) {
    if (!line.includes(uuid)) continue;
    const parsed = safeParse(line);
    if (parsed?.uuid === uuid) return typeof parsed.cwd === 'string' ? parsed.cwd : null;
  }
  return null;
}

/** `NO_COLOR` goes for the reason `terminalEnv` drops it: it describes whoever launched this server. */
function shellEnv(): Record<string, string> {
  const env = { ...(cleanEnv() as Record<string, string>) };
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  delete env.NO_COLOR;
  return env;
}

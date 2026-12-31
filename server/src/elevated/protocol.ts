/**
 * The wire between this server and the elevated host (`host.ts`): one JSON
 * object per line, in both directions, over a loopback socket the SERVER owns.
 *
 * Kept in a file of its own because both ends import it and the host must stay
 * small: it is bundled separately (`elevated-host.cjs`) and runs with
 * administrator rights, so nothing it loads should be there by accident.
 *
 * Output travels as base64 inside the JSON. A terminal's volume is a few KB a
 * second at its busiest, and a framing of our own would be a second parser to
 * get right on the one channel where a parsing bug runs elevated.
 */

import type { KillScope } from '../util/endPty.ts';

/** What the server says to the host. */
export type ServerToHost =
  | {
      t: 'spawn';
      /** The session id for a CLI, the shell's own id for a PowerShell. The key on both ends. */
      id: string;
      file: string;
      args: string[];
      cwd: string;
      env: Record<string, string>;
      kill: KillScope;
      cols: number;
      rows: number;
    }
  | { t: 'write'; id: string; d: string }
  | { t: 'resize'; id: string; cols: number; rows: number }
  | { t: 'kill'; id: string };

/** What the host says to the server. */
export type HostToServer =
  | {
      t: 'hello';
      token: string;
      /** `os.userInfo().username` — the account the task actually ran as. */
      user: string;
      home: string;
      /** The host's own token is a High-integrity one. */
      elevated: boolean;
      pid: number;
      /** Why it is still at the priority the task gave it — see `raisePriority`. */
      notRaised: string | null;
    }
  | { t: 'spawned'; id: string; host: string }
  | { t: 'spawn-failed'; id: string; message: string }
  /** ConPTY reports the child about 100 ms after the spawn returns, so the pid follows on its own. */
  | { t: 'pid'; id: string; pid: number }
  | { t: 'data'; id: string; d: string }
  | { t: 'exit'; id: string; code: number | null };

/**
 * What the server leaves for the host to find, in `<data folder>\elevated\`.
 *
 * The scheduled task's arguments are fixed when it is registered, so this file
 * is the only way to hand a freshly started host the port and the token of
 * THIS run.
 */
export interface Handoff {
  port: number;
  token: string;
  /** The server's pid, so a host can tell a handoff left by a server that is gone. */
  serverPid: number;
}

export const HANDOFF_FILE = 'handoff.json';
/** Written by the host when it fails before it could say so on the socket. */
export const HOST_ERROR_FILE = 'host-error.txt';

const SHELL_FLAGS = ['-NoLogo', '-NoExit'];

/**
 * How a PowerShell is started, with a block to run or with an empty prompt.
 *
 * `-Command` in plain text and not `-EncodedCommand`, which is half of what
 * Defender's heuristics block on sight (docs/AI_REMOTE_ACCESS.md). `-NoExit`
 * leaves the prompt open once the block has run.
 *
 * The newline after the block is what makes node-pty quote it: it takes an
 * argument that both starts and ends with `"` as quoted already, and Windows
 * then splits it at every run of spaces.
 */
export function shellArgs(command: string | null): string[] {
  return command === null ? SHELL_FLAGS : [...SHELL_FLAGS, '-Command', `${command}\n`];
}

const SHELL_NAMES = ['pwsh.exe', 'powershell.exe'];

/**
 * The ONLY two command lines the host will run: `claude.exe` in one of the two
 * ways `sessionTerminal.ts` opens a session, and a PowerShell as `shellArgs`
 * starts it. Checked on the host, where the rights are.
 *
 * With a shell among them this no longer limits WHAT can run as administrator —
 * a prompt is typed into. It keeps the channel to the two programs the app has
 * a terminal for, so a wrong path is refused rather than run.
 */
const SESSION_ARG = /^--(resume|session-id)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAllowedSpawn(file: string, args: string[]): boolean {
  const name = file.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (SHELL_NAMES.includes(name)) {
    // The block itself, the last argument, can be anything.
    const runsBlock = args.length === 4 && args[2] === '-Command';
    return SHELL_FLAGS.every((flag, i) => args[i] === flag) && (args.length === 2 || runsBlock);
  }
  return name === 'claude.exe' && args.length === 2 && SESSION_ARG.test(args[0]) && UUID.test(args[1]);
}

/** Splits a stream into lines, keeping the unfinished tail for the next chunk. */
export function lineReader(onLine: (line: string) => void): (chunk: Buffer) => void {
  let tail = '';
  return (chunk) => {
    const text = tail + chunk.toString('utf8');
    const lines = text.split('\n');
    tail = lines.pop() ?? '';
    for (const line of lines) if (line) onLine(line);
  };
}

import { spawnSync } from 'node:child_process';
import type { IPty } from '@lydell/node-pty';

/** What closing a terminal ends: everything it started, or only the process itself. */
export type KillScope = 'tree' | 'process';

/**
 * Closes a pseudo-console and makes sure its process is gone.
 *
 * `claude` spawns children, and closing the pseudo-console does not reliably
 * take them down with it. A shell is the opposite case: what it started with a
 * window of its own — an editor, an IDE with unsaved work — has to outlive it,
 * as it outlives a console window being closed.
 *
 * No logger here: the elevated host uses it too, and that process writes no logs.
 */
export function endPty(pty: IPty, scope: KillScope): void {
  const pid = pty.pid;
  try {
    pty.kill();
  } catch {
    // Already gone.
  }
  if (pid <= 0) return;
  if (scope === 'tree') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try {
    // Not `taskkill`, which holds the whole server for half a second.
    process.kill(pid);
  } catch {
    // Already gone.
  }
}

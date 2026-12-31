import os from 'node:os';

/**
 * Put this process ahead of the work it is there to serve: the server, and the
 * elevated host.
 *
 * Windows starts what a scheduled task runs BELOW normal, and what that starts
 * inherits it. A `claude.exe` in a terminal of its own, and every build it runs,
 * is at normal, so on a machine short of CPU the server was served last: a
 * session that opens in half a second took longer than seventeen.
 *
 * Above normal and not merely normal, because at normal it still waits its turn
 * behind each of them. Nothing it starts takes that with it: Windows hands down
 * only the priorities below normal, so the terminals and git run at normal.
 *
 * Here and not in the task, which an update never registers again.
 *
 * Answers why it could not, or null. It does not log, because the elevated host
 * must not carry the logger.
 */
export function raisePriority(): string | null {
  if (process.platform !== 'win32') return null;
  try {
    os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

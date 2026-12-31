import os from 'node:os';
import { createLogger } from '../core/logger.ts';

/**
 * Put this server ahead of the work it is there to watch.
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
 */
export function raisePriority(): void {
  if (process.platform !== 'win32') return;
  const log = createLogger('server');
  try {
    os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL);
    log.debug('running at above-normal priority');
  } catch (err) {
    log.warn('could not raise the priority of this process — it will be slow while the machine is busy', err);
  }
}

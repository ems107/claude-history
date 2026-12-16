import type { LiveInfo, OpenTask } from './types.ts';

/** The tasks still running now, and what there is to say about them. */
export interface RunningTasks {
  count: number;
  /** Their ids, joined: a dependency that only changes when the SET does. */
  ids: string;
  /** When the first of them was sent out (epoch ms). */
  since: number | null;
  /** What each one is, for the hover. */
  labels: string[];
}

export const NO_TASKS: RunningTasks = { count: 0, ids: '', since: null, labels: [] };

/** What stands in for a command the CLI says is running and the conversation never started. */
const UNNAMED: OpenTask = { id: 'shell', kind: 'command', label: 'A background command', launchedAt: null, expiresAt: null };

const isShell = (t: OpenTask): boolean => t.kind === 'command' || t.kind === 'monitor';

/**
 * Which of a session's open tasks are still running, by what the live process
 * says. `OpenTask` is what the transcript has seen no end of; three things end
 * a task without a word there:
 *
 *  - **The process that ran it is gone.** A task does not outlive its CLI, so a
 *    session that is not live has none — and a session that is live again, but
 *    under a NEW process, has none of the old one's either: a call made before
 *    `startedAt` (the pid file's own process start) belongs to a CLI that is
 *    dead. The new CLI does file a `stopped` notification for them, but several
 *    at once get ONE, so the process is the test and not that notification.
 *  - **A `Monitor` timed out** (`expiresAt`). The CLI says so in an `<event>`
 *    ("Monitor expired after 1m 30s…") with NO `<status>`, the same shape as a
 *    monitor's ordinary events — so the clock is what ends it, not that line.
 *  - **`status: "idle"`, exactly, says no command is running.** The CLI writes
 *    `shell` instead whenever a background Bash is still alive — its test is
 *    `local_bash`, which PowerShell's tasks are too, and so is a `Monitor`'s
 *    (measured: `shell` with nothing but a monitor running, `idle` the moment it
 *    expired) — so a plain `idle` clears every command and every monitor,
 *    whatever the transcript failed to record (one stopped from the CLI's own
 *    task list, say). Not a workflow or an MCP call, which are other kinds of
 *    task. While busy or waiting the CLI writes neither, so nothing is cleared
 *    then.
 *
 * **And `shell` is read the other way round too**: at least one command is
 * running, so with none counted there is one this conversation did not start —
 * an agent's, left running after it reported — and it is counted without a name.
 *
 * **Two blind spots are left**, and nothing on disk could fill either. An MCP
 * task or a workflow stopped from the CLI's own task list writes nothing at all,
 * and no status covers its kind, so it is counted until its process ends. And
 * `shell` says there is a command, never how many: an agent's leftover beside
 * one of this conversation's own is not counted.
 *
 * Pure, and shared because the list, the header and the working row all say it.
 */
export function runningTasks(open: OpenTask[], live: { info: LiveInfo | null; now: number }): RunningTasks {
  const { info, now } = live;
  if (!info) return NO_TASKS;
  const processStart = info.startedAt;
  const out = open.filter(
    (t) =>
      !(processStart !== null && t.launchedAt !== null && t.launchedAt < processStart) &&
      !(t.expiresAt !== null && now >= t.expiresAt) &&
      !(info.status === 'idle' && isShell(t)),
  );
  if (info.status === 'shell' && !out.some(isShell)) out.push(UNNAMED);
  if (out.length === 0) return NO_TASKS;
  let since: number | null = null;
  for (const t of out) if (t.launchedAt !== null && (since === null || t.launchedAt < since)) since = t.launchedAt;
  return { count: out.length, ids: out.map((t) => t.id).join(','), since, labels: out.map((t) => t.label) };
}

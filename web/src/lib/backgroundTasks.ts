import type { LiveInfo, Turn } from '@claude-history/shared';

/**
 * The work a session sent to the background and has not heard back from — what
 * the working row counts as `N tasks working`, beside the subagents.
 *
 * Claude sends something to the background when it should not wait for it: a
 * command run with `run_in_background`, a command or an MCP call that outlived
 * its wait and was MOVED there, a `Monitor`, a `Workflow`. Each one ends in a
 * `<task-notification>` that wakes the session, so while one is outstanding a
 * turn that looks finished is not the last thing that will happen.
 *
 * Two halves, because one of them depends on the clock and the other does not:
 * `backgroundLaunches` reads the conversation (memoised on the parse) and
 * `runningTasks` applies what the live process says, on every tick. The facts
 * both rest on are in [AI_TRANSCRIPTS.md](../../../docs/AI_TRANSCRIPTS.md#background-tasks).
 *
 * Agents are not tasks here: they are counted by `runningAgents`, off their own
 * transcripts, and none of their calls is read as a launch.
 *
 * Pure, and checkable without a browser.
 */

/** What kind of thing was sent out — what decides which of the live rules apply. */
export type BackgroundTaskKind = 'command' | 'monitor' | 'workflow' | 'mcp';

/** A task the conversation started and has seen no end of. */
export interface BackgroundLaunch {
  /** The task id, what its notification and a `TaskStop` name it by. */
  id: string;
  toolUseId: string;
  kind: BackgroundTaskKind;
  /** What the hover lists it as. */
  label: string;
  /** When the call was made (epoch ms) — what the process that owns it is told by. */
  launchedAt: number | null;
  /** A `Monitor` with a timeout: when the CLI ends it by itself, notifying nobody. */
  expiresAt: number | null;
}

function stamp(when: string | null): number | null {
  if (!when) return null;
  const ms = Date.parse(when);
  return Number.isNaN(ms) ? null : ms;
}

/** `mcp__server-name__tool` → `server-name/tool`, the CLI's own spelling of it. */
function mcpName(toolName: string): string {
  const rest = toolName.slice('mcp__'.length);
  const cut = rest.indexOf('__');
  return cut < 0 ? rest : `${rest.slice(0, cut)}/${rest.slice(cut + 2)}`;
}

function kindOf(toolName: string): BackgroundTaskKind {
  if (toolName === 'Monitor') return 'monitor';
  if (toolName === 'Workflow') return 'workflow';
  if (toolName.startsWith('mcp__')) return 'mcp';
  return 'command';
}

/**
 * The tasks of this conversation that nothing in it says have ended.
 *
 * Two things in a transcript end a task, and both are keyed on the TASK id:
 *
 *  - **a notification carrying a status** (`completed`, `failed`, `stopped`).
 *    Never by `<tool-use-id>`: an MCP task's notification carries none (178 of
 *    the 184 here end that way). A `Monitor`'s events come down the same channel
 *    with NO status, and they end nothing — that is a monitor still watching.
 *  - **a `TaskStop` that succeeded.** It writes no notification at all (0 of 49),
 *    so without this a task stopped by hand would be counted until the session
 *    went away. `shell_id` is the older spelling of the same input.
 *
 * A rewound-away branch is history: neither a launch nor an end is read off it.
 */
export function backgroundLaunches(turns: Turn[]): BackgroundLaunch[] {
  const launched = new Map<string, BackgroundLaunch>();
  const ended = new Set<string>();

  for (const turn of turns) {
    for (const item of turn.items) {
      if (item.discardedBranch !== null) continue;
      for (const block of item.blocks) {
        if (block.kind === 'notice') {
          if (block.taskId && block.status) ended.add(block.taskId);
          continue;
        }
        if (block.kind !== 'tool') continue;

        if (block.toolName === 'TaskStop' && block.result && !block.result.isError) {
          const input = block.input as { task_id?: unknown; shell_id?: unknown } | null;
          const id = typeof input?.task_id === 'string' ? input.task_id : input?.shell_id;
          if (typeof id === 'string') ended.add(id);
          continue;
        }

        const task = block.result?.backgroundTask;
        if (!task) continue;
        const kind = kindOf(block.toolName);
        const launchedAt = stamp(block.timestamp ?? item.timestamp);
        // Timed from when it STARTED watching, which is when its result came back.
        const watchingFrom = stamp(block.result?.timestamp ?? null) ?? launchedAt;
        launched.set(task.id, {
          id: task.id,
          toolUseId: block.toolUseId,
          kind,
          label:
            block.intent ??
            (kind === 'mcp' ? mcpName(block.toolName) : kind === 'workflow' ? 'Workflow' : block.inputSummary.slice(0, 120)),
          launchedAt,
          expiresAt:
            kind === 'monitor' && !task.persistent && task.timeoutMs && watchingFrom !== null
              ? watchingFrom + task.timeoutMs
              : null,
        });
      }
    }
  }

  return [...launched.values()].filter((l) => !ended.has(l.id));
}

/** The tasks still running now, in the shape `runningAgents` answers with. */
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

/**
 * Which of the open launches are still running, by what the live process says.
 * Three things end a task without a word in the transcript:
 *
 *  - **The process that ran it is gone.** A task does not outlive its CLI, so a
 *    session that is not live has none — and a session that is live again, but
 *    under a NEW process, has none of the old one's either: a call made before
 *    `startedAt` (the pid file's own process start) belongs to a CLI that is
 *    dead. The new CLI does file a `stopped` notification for them, but several
 *    at once get ONE, naming them in prose under an id of its own (8 in one
 *    here), so the process is the test and not that notification.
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
 * **The blind spot that is left**: an MCP task or a workflow stopped from the
 * CLI's own task list writes nothing at all, and no status covers its kind, so
 * it is counted until its process ends. Nothing on disk could say otherwise.
 */
export function runningTasks(launches: BackgroundLaunch[], live: { info: LiveInfo | null; now: number }): RunningTasks {
  const { info, now } = live;
  if (!info || launches.length === 0) return NO_TASKS;
  const processStart = info.startedAt;
  const out = launches.filter(
    (l) =>
      !(processStart !== null && l.launchedAt !== null && l.launchedAt < processStart) &&
      !(l.expiresAt !== null && now >= l.expiresAt) &&
      !((l.kind === 'command' || l.kind === 'monitor') && info.status === 'idle'),
  );
  if (out.length === 0) return NO_TASKS;
  let since: number | null = null;
  for (const l of out) if (l.launchedAt !== null && (since === null || l.launchedAt < since)) since = l.launchedAt;
  return { count: out.length, ids: out.map((l) => l.id).join(','), since, labels: out.map((l) => l.label) };
}

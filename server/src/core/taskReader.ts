import type { OpenTask, OpenTaskKind } from '@claude-history/shared';
import { isRec, num, str, type RawLine } from './jsonl.ts';
import { injectedOrigin, queuedText } from './summarizer.ts';

/**
 * How an MCP call that outlived its wait says it was moved to the background:
 * `MCP tool "server/tool" is still running after 120s. It was moved to the
 * background as task kx7t927w3 and keeps running; …`. The sentence is the ONLY
 * place the id is written — `toolUseResult` on those lines is the content array
 * itself, nothing structured beside it. Looked for in the head of the result,
 * where it is, and not in whatever a tool answered.
 */
const MCP_MOVED_TO_BACKGROUND = /\bmoved to the background as task (\w+)/;
const MCP_HEAD = 400;

const NOTIFICATION = 'task-notification';

interface Call {
  toolName: string;
  input: Record<string, unknown>;
  at: number | null;
}

function stamp(o: RawLine): number | null {
  const ms = Date.parse(str(o.timestamp) ?? '');
  return Number.isNaN(ms) ? null : ms;
}

function kindOf(toolName: string): OpenTaskKind | null {
  if (toolName === 'Bash' || toolName === 'PowerShell') return 'command';
  if (toolName === 'Monitor') return 'monitor';
  if (toolName === 'Workflow') return 'workflow';
  return toolName.startsWith('mcp__') ? 'mcp' : null;
}

/** What the hover lists a task as: its stated intent, or the nearest thing it has to a name. */
function labelOf(kind: OpenTaskKind, call: Call): string {
  const said = str(call.input.description)?.trim();
  if (said) return said;
  if (kind === 'workflow') return 'Workflow';
  // `mcp__server-name__tool` → `server-name/tool`, the CLI's own spelling of it.
  if (kind === 'mcp') return call.toolName.slice('mcp__'.length).replace('__', '/');
  return (str(call.input.command) ?? call.toolName).slice(0, 120);
}

/**
 * The notification a line carries, or null for every other line.
 *
 * Three envelopes: a `user` line when it wakes the session, an `attachment` when
 * it was queued while Claude worked — and, before that one, the `queue-operation`
 * that queued it. **That one is when the task ENDED.** The `attachment` is only
 * written at the next pause in the work, 40 s later at p90 and 23 minutes once,
 * and a count that waited for it went on showing a task that was over.
 *
 * Each envelope says what it carries, and that is asked rather than the text
 * searched for the tag: a prompt or an agent's report that merely QUOTES a
 * notification would end a task still running. The queue's line is the one with
 * nothing but its text, so there the tag has to OPEN it.
 */
function notificationOf(o: RawLine): string | null {
  if (o.type === 'queue-operation') {
    const text = o.operation === 'enqueue' ? str(o.content) : null;
    return text?.startsWith(`<${NOTIFICATION}>`) ? text : null;
  }
  if (o.type === 'attachment') {
    return isRec(o.attachment) && o.attachment.commandMode === NOTIFICATION ? queuedText(o.attachment.prompt) : null;
  }
  return o.type === 'user' && injectedOrigin(o) === NOTIFICATION && isRec(o.message) ? str(o.message.content) : null;
}

/**
 * The tasks a notification says are over: every one it names, if it has a
 * status. Several at once is how a CLI reports what a dead one left unfinished.
 *
 * Only what stands before the `<summary>` is read, which is where the ids and the
 * status are. What follows is what the task SAID, and a `Monitor` watching an XML
 * log says `<status>` without having ended.
 */
function endedBy(notification: string): string[] {
  const head = notification.split('<summary>', 1)[0];
  return head.includes('<status>') ? [...head.matchAll(/<task-id>([^<]+)<\/task-id>/g)].map((m) => m[1].trim()) : [];
}

/**
 * The background tasks a transcript started and has seen no end of — what the
 * badges and the working row count, once `runningTasks` has asked the live
 * process. One reader, fed line by line by the two passes that already read the
 * whole file: the parser, for the open session, and the enricher, for the list.
 *
 * Claude sends something to the background when it should not wait for it: a
 * command run with `run_in_background`, a command or an MCP call that outlived
 * its wait and was MOVED there, a `Monitor`, a `Workflow`. An Agent is not one:
 * it is a subagent, counted from its own transcript.
 *
 * **The launch is on the call's result, and it is read by tool name** because
 * the same key means different things on different tools: `TaskUpdate` writes a
 * `taskId` for the task LIST. `backgroundTaskId` and not the input's
 * `run_in_background`, which misses every command moved there by its `timeout`.
 *
 * **Two things in a transcript end a task, and both name the TASK id**: a
 * notification carrying a status, and a `TaskStop` that succeeded, which writes
 * no notification at all. Never the notification's `<tool-use-id>`, which an MCP
 * task's does not carry — and never one without a status, which is a `Monitor`
 * reporting an event and still watching.
 *
 * **A `/rewind` undoes neither**: it takes the conversation back and leaves the
 * process running, so a task launched on a branch since undone is still a task.
 * The one here ran seven minutes more and ended on the branch that was kept.
 *
 * Where each id is written, and the measurements: docs/AI_TRANSCRIPTS.md.
 */
export function taskReader(): { read(o: RawLine): void; open(): OpenTask[] } {
  /** Calls that may turn out to be a launch or a stop, until their result says. */
  const calls = new Map<string, Call>();
  const launched = new Map<string, OpenTask>();
  const ended = new Set<string>();

  const result = (o: RawLine, block: Record<string, unknown>): void => {
    const callId = str(block.tool_use_id) ?? '';
    const call = calls.get(callId);
    if (!call) return;
    calls.delete(callId);
    // A failed call started nothing and stopped nothing, whatever its line says.
    if (block.is_error === true) return;
    if (call.toolName === 'TaskStop') {
      // `shell_id` is the older spelling of the same input.
      const id = str(call.input.task_id) ?? str(call.input.shell_id);
      if (id) ended.add(id);
      return;
    }
    const kind = kindOf(call.toolName);
    if (!kind) return;
    const raw = isRec(o.toolUseResult) ? o.toolUseResult : {};
    const id =
      kind === 'mcp'
        ? (MCP_MOVED_TO_BACKGROUND.exec((queuedText(block.content) ?? '').slice(0, MCP_HEAD))?.[1] ?? null)
        : str(kind === 'command' ? raw.backgroundTaskId : raw.taskId);
    if (!id) return;
    // When it began to run. A call made to run in the background answers as it
    // starts, and may have waited its turn behind others of the same message; one
    // that was MOVED there had been running since it was made.
    const moved = kind === 'mcp' || (kind === 'command' && call.input.run_in_background !== true);
    const launchedAt = moved ? call.at : (stamp(o) ?? call.at);
    const timeoutMs = kind === 'monitor' && raw.persistent !== true ? num(raw.timeoutMs) : null;
    launched.set(id, {
      id,
      kind,
      label: labelOf(kind, call),
      launchedAt,
      expiresAt: timeoutMs && launchedAt !== null ? launchedAt + timeoutMs : null,
    });
  };

  return {
    read(o) {
      const notification = notificationOf(o);
      if (notification !== null) {
        for (const id of endedBy(notification)) ended.add(id);
        return;
      }
      const content = isRec(o.message) ? o.message.content : null;
      // Those two only: a request's own copy of the conversation (`api-request-blob`)
      // carries the very same blocks.
      if ((o.type !== 'user' && o.type !== 'assistant') || !Array.isArray(content)) return;
      for (const block of content) {
        if (!isRec(block)) continue;
        if (block.type === 'tool_result') result(o, block);
        else if (block.type === 'tool_use') {
          const toolName = str(block.name) ?? '';
          const id = str(block.id);
          if (!id || (toolName !== 'TaskStop' && !kindOf(toolName))) continue;
          calls.set(id, { toolName, input: isRec(block.input) ? block.input : {}, at: stamp(o) });
        }
      }
    },
    open: () => [...launched.values()].filter((t) => !ended.has(t.id)),
  };
}

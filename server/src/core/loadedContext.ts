import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  type LoadedAgent,
  type LoadedContextResponse,
  type LoadedInstruction,
  type LoadedServerInstructions,
  type LoadedSkill,
  type LoadedUse,
  sinceLoaded,
} from '@claude-history/shared';
import { isRec, type RawLine, replayFilter, safeParse, str, streamLines } from './jsonl.ts';
import { createLogger } from './logger.ts';
import { originOf, type RecordedSkill, skillFiles, type SkillSource } from './skillFiles.ts';
import { queuedText } from './summarizer.ts';

const log = createLogger('loaded');

/**
 * What Claude was given to work with besides the conversation, read off the
 * `attachment` lines that announce it. How each of them has to be read is in
 * AI_TRANSCRIPTS.md, "What a session was given".
 */

/** The lines that put something in the panel. Any one of them is reason for it to exist. */
const ANNOUNCES = new Set([
  'instructions',
  'nested_memory',
  'skill_listing',
  'dynamic_skill',
  'agent_listing_delta',
  'mcp_instructions_delta',
]);

export function announcesContext(attachment: Record<string, unknown> | null): boolean {
  return ANNOUNCES.has(str(attachment?.type) ?? '');
}

/**
 * Asked of every line of a 180 MB file, which is why nothing is parsed before
 * it says yes, and why it is one expression. A quote inside a string is escaped,
 * so no message can match by merely quoting one of these.
 */
const WANTED =
  /"type":"attachment"|"name":"(?:Skill|Agent|Task)"|"invokedSkill":|"commandName":|"content":"<command-|Base directory for this skill: /;
const BASE_DIRECTORY = 'Base directory for this skill: ';

interface Skill extends Omit<LoadedSkill, keyof SkillSource> {
  recorded: RecordedSkill | null;
}

interface SkillEntry {
  alias: string | null;
  description: string | null;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** What follows a name on the list: a second name, and then its description or nothing. */
const AFTER_NAME = /(?: \([^)\n]+\))?(?::|\n|$)/y;

/**
 * The list's entries, by name. `names` is in the list's own order, and walking
 * it is what tells an entry from a line of a description that happens to start
 * with a dash — `claude-api`'s has several.
 */
function skillEntries(content: string, names: string[]): Map<string, SkillEntry> {
  const starts: Array<{ name: string; at: number; body: number }> = [];
  let from = 0;
  for (const name of names) {
    const head = `- ${name}`;
    for (let at = content.indexOf(head, from); at >= 0; at = content.indexOf(head, at + 1)) {
      AFTER_NAME.lastIndex = at + head.length;
      if (!AFTER_NAME.test(content) || (at > 0 && content[at - 1] !== '\n')) continue;
      starts.push({ name, at, body: at + head.length });
      from = at + head.length;
      break;
    }
  }
  const out = new Map<string, SkillEntry>();
  starts.forEach(({ name, body }, i) => {
    const text = content.slice(body, starts[i + 1]?.at ?? content.length);
    const m = /^(?: \(([^)\n]+)\))?(?::\s*([\s\S]*))?/.exec(text);
    out.set(name, { alias: m?.[1] ?? null, description: m?.[2]?.trim() || null });
  });
  return out;
}

/** The tool calls an `assistant` line makes. */
function toolCalls(o: RawLine | null): Array<{ id: string; name: string; input: Record<string, unknown> }> {
  const content = isRec(o?.message) && Array.isArray(o.message.content) ? o.message.content : [];
  return content.flatMap((b) => {
    if (!isRec(b) || b.type !== 'tool_use') return [];
    const id = str(b.id);
    return id === null ? [] : [{ id, name: str(b.name) ?? '', input: isRec(b.input) ? b.input : {} }];
  });
}

/** No longer offered as of this line, unless it already was not. */
function withdraw(from: Map<string, { withdrawn: string | null }>, names: string[], when: string | null): void {
  for (const name of names) {
    const entry = from.get(name);
    if (entry) entry.withdrawn ??= when;
  }
}

/** What a list sent whole says is gone, by leaving it out. One that only adds says nothing about the rest. */
const leftOut = (from: Map<string, unknown>, listed: string[]): string[] => [...from.keys()].filter((name) => !listed.includes(name));

/** Slashes one way and case folded: calls spell a Windows path in every style there is. */
const asPath = (s: string): string => s.replace(/\\+/g, '/').toLowerCase();

/** The tools that load what applies to the file they are given, and nothing else in their input counts. */
const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

/** Whether a command names that folder or something in it, and not another whose name merely contains it. */
function namesFolder(command: string, folder: string): boolean {
  for (let at = command.indexOf(folder); at >= 0; at = command.indexOf(folder, at + 1)) {
    const before = command[at - 1];
    const after = command[at + folder.length];
    if ((before === undefined || !/[\w./-]/.test(before)) && (after === undefined || !/[\w.-]/.test(after))) return true;
  }
  return false;
}

/**
 * The calls of the reply being answered, which is where whatever loaded a file
 * on the way has to be. Kept unparsed: only a `nested_memory` line looks at
 * them, and most replies are never followed by one.
 *
 * By reply and not by "since the last result", because calls run while the rest
 * of the reply is still arriving: their results land between its lines, and the
 * files that all of them brought in are written together after the last.
 */
function callTracker() {
  let reply: string | null = null;
  let lines: string[] = [];
  return {
    line(line: string): void {
      if (line.includes('"type":"assistant"')) {
        const id = /"id":"(msg_[^"]+)"/.exec(line)?.[1] ?? null;
        if (id === null || id !== reply) lines = [];
        reply = id;
        if (line.includes('"type":"tool_use"')) lines.push(line);
      } else if (line.includes('"type":"user"') && !line.includes('"tool_use_id":') && !line.includes('"isMeta":true')) {
        // A prompt: a file it named is not any call's doing.
        reply = null;
        lines = [];
      }
    },
    /**
     * The call that brought a file in: the first to open something in its
     * folder, or a command naming the folder, or the only call there was. Null
     * when nothing says which. A search naming it is none of these: here there
     * was always a call that opened a file beside it.
     *
     * A rule is about files that are elsewhere, so its own folder says nothing
     * and only the last of the three is left.
     */
    broughtIn(file: string, displayPath: string | null, isRule: boolean): string | null {
      const calls = lines.flatMap((line) => toolCalls(safeParse(line)));
      const only = calls.length === 1 ? calls[0].id : null;
      if (isRule) return only;
      const folder = asPath(path.win32.dirname(file));
      const opened = calls.find(({ name, input }) => {
        const target = str(input.file_path) ?? str(input.notebook_path);
        return FILE_TOOLS.has(name) && target !== null && asPath(target).startsWith(`${folder}/`);
      });
      // Absolute, as Git Bash has it, and from where the session is.
      const relative = displayPath ? asPath(path.win32.dirname(displayPath)) : '.';
      const spellings = [folder, folder.replace(/^([a-z]):\//, '/$1/'), ...(/^[./]+$/.test(relative) ? [] : [relative])];
      const commands = calls
        .filter(({ name }) => SHELL_TOOLS.has(name))
        // `./src` is `src`.
        .map(({ id, input }) => ({ id, text: asPath(str(input.command) ?? '').replace(/(^|[\s"'=(:;&|])(?:\.\/)+/g, '$1') }));
      const naming = spellings.flatMap((spelling) => commands.filter(({ text }) => namesFolder(text, spelling)));
      return opened?.id ?? naming[0]?.id ?? only;
    },
  };
}

async function readTranscript(filePath: string) {
  const instructions = new Map<string, Omit<LoadedInstruction, 'disk'>>();
  const skills = new Map<string, Skill>();
  const agents = new Map<string, LoadedAgent>();
  const servers = new Map<string, LoadedServerInstructions>();
  let instructionsRecorded = false;
  let outputStyle: string | null = null;

  /** Every use, by the name it was called by, which is not always the one on the list. */
  const skillUses: Array<{ called: string; use: LoadedUse }> = [];
  const agentUses: Array<{ called: string; use: LoadedUse }> = [];
  /** Names the transcript shows to have run, whether or not they were ever offered. */
  const ran = new Map<string, RecordedSkill>();
  const calledSkill = new Map<string, string>();
  let lastCommand: string | null = null;
  const calls = callTracker();

  const loadFile = (raw: unknown, when: string | null, trigger: LoadedUse | null): string | null => {
    const file = isRec(raw) ? str(raw.path) : null;
    const text = isRec(raw) ? str(raw.content) : null;
    if (!isRec(raw) || file === null || text === null) return null;
    const known = instructions.get(file);
    if (!known) {
      instructions.set(file, {
        path: file,
        type: str(raw.type) ?? '',
        text,
        since: when,
        changes: 0,
        trigger,
        withdrawn: null,
      });
      return file;
    }
    known.withdrawn = null;
    if (known.text !== text) {
      known.text = text;
      known.since = when;
      known.changes++;
    }
    return file;
  };

  const readAttachment = (a: Record<string, unknown>, when: string | null): void => {
    switch (a.type) {
      case 'environment':
        // It arrived with the same CLI version as `instructions`, and is there
        // when no file was: the only thing that tells "none" from "not written".
        instructionsRecorded = true;
        break;
      case 'instructions': {
        instructionsRecorded = true;
        const files = Array.isArray(a.files) ? a.files : [];
        const listed = files.map((f) => loadFile(f, when, null)).filter((p): p is string => p !== null);
        // `changed` lists only what differs from what the session already had.
        if (a.changed !== true) {
          withdraw(instructions, leftOut(instructions, listed).filter((name) => !instructions.get(name)?.trigger), when);
        }
        withdraw(instructions, strings(a.removed), when);
        break;
      }
      case 'nested_memory': {
        const file = str(a.path);
        const isRule = isRec(a.content) && a.content.isRule === true;
        const toolUseId = file ? calls.broughtIn(file, str(a.displayPath), isRule) : null;
        loadFile(a.content, when, { toolUseId, uuid: null });
        break;
      }
      case 'skill_listing': {
        const names = strings(a.names);
        const listed = skillEntries(str(a.content) ?? '', names);
        for (const name of names) {
          const entry = listed.get(name);
          const known = skills.get(name);
          skills.set(name, {
            name,
            alias: entry?.alias ?? known?.alias ?? null,
            description: entry?.description ?? known?.description ?? null,
            offered: true,
            withdrawn: null,
            uses: [],
            recorded: null,
          });
        }
        if (a.isInitial === true) withdraw(skills, leftOut(skills, names), when);
        break;
      }
      case 'dynamic_skill': {
        const dir = str(a.skillDir);
        // `apps/web:deploy` is the `deploy` of that folder.
        const folderOf = (name: string): string => name.slice(name.lastIndexOf(':') + 1);
        if (dir) for (const name of strings(a.skillNames)) ran.set(name, { folder: path.join(dir, folderOf(name)), kind: null });
        break;
      }
      case 'agent_listing_delta': {
        const names = strings(a.addedTypes);
        const lines = strings(a.addedLines);
        const builtIn = Array.isArray(a.builtInTypes) ? new Set(strings(a.builtInTypes)) : null;
        names.forEach((name, i) => {
          const known = agents.get(name);
          const line = lines.length === names.length ? lines[i] : '';
          const description = line.startsWith(`- ${name}: `) ? line.slice(name.length + 4) : line;
          agents.set(name, {
            name,
            description: description || (known?.description ?? ''),
            builtIn: builtIn ? builtIn.has(name) : (known?.builtIn ?? null),
            withdrawn: null,
            uses: [],
          });
        });
        if (a.isInitial === true) withdraw(agents, leftOut(agents, names), when);
        withdraw(agents, strings(a.removedTypes), when);
        break;
      }
      case 'mcp_instructions_delta': {
        const names = strings(a.addedNames);
        const blocks = strings(a.addedBlocks);
        // Removals first: a server that changed its text is in both lists.
        withdraw(servers, strings(a.removedNames), when);
        names.forEach((name, i) => {
          const block = blocks.length === names.length ? blocks[i] : '';
          const text = block.startsWith(`## ${name}\n`) ? block.slice(name.length + 4) : block;
          servers.set(name, { name, text, withdrawn: null });
        });
        break;
      }
      case 'output_style':
        outputStyle = str(a.style) ?? outputStyle;
        break;
    }
  };

  const readUser = (o: RawLine): void => {
    const text = queuedText(isRec(o.message) ? o.message.content : null) ?? '';
    const command = o.isMeta === true ? null : (/<command-name>\/?([^<]+)<\/command-name>/.exec(text)?.[1]?.trim() ?? null);
    if (command && text.trimStart().startsWith('<command-')) {
      lastCommand = command;
      skillUses.push({ called: command, use: { toolUseId: null, uuid: str(o.uuid) } });
      return;
    }
    const result = isRec(o.toolUseResult) ? o.toolUseResult : null;
    const done = result?.success === true ? str(result.commandName) : null;
    if (done && !ran.has(done)) ran.set(done, { folder: null, kind: null });

    // What a skill says when it is loaded, right after the call or the command
    // that asked for it.
    const invoked = isRec(o.invokedSkill) ? o.invokedSkill : null;
    const folder = text.startsWith(BASE_DIRECTORY) ? text.slice(BASE_DIRECTORY.length).split('\n')[0].trim() : null;
    if (!invoked && !folder) return;
    const call = str(o.sourceToolUseID);
    const name = str(invoked?.name) ?? (call ? calledSkill.get(call) : lastCommand);
    if (!name) return;
    const known = ran.get(name);
    ran.set(name, {
      folder: folder || (known?.folder ?? null),
      kind: str(invoked?.path)?.split(':')[0] ?? known?.kind ?? null,
    });
  };

  const readCalls = (o: RawLine): void => {
    for (const { id, name, input } of toolCalls(o)) {
      const use: LoadedUse = { toolUseId: id, uuid: null };
      if (name === 'Skill') {
        const called = str(input.skill)?.replace(/^\//, '');
        if (!called) continue;
        calledSkill.set(id, called);
        skillUses.push({ called, use });
      } else if (name === 'Agent' || name === 'Task') {
        agentUses.push({ called: str(input.subagent_type) ?? 'general-purpose', use });
      }
    }
  };

  const isReplay = replayFilter();
  for await (const line of streamLines(filePath)) {
    if (WANTED.test(line)) {
      const o = safeParse(line);
      if (o && !isReplay(o)) {
        if (o.type === 'attachment' && isRec(o.attachment)) readAttachment(o.attachment, str(o.timestamp));
        else if (o.type === 'user') readUser(o);
        else if (o.type === 'assistant') readCalls(o);
      }
    }
    calls.line(line);
  }

  /**
   * A skill can be asked for by its second name, or without its plugin's. The
   * latter only counts for one that ran: `/compact` is Claude Code's, whatever a
   * plugin calls its own.
   */
  const listedAs = (called: string): string | null => {
    if (skills.has(called)) return called;
    const other = [...skills.values()].filter(
      (s) => s.alias === called || (ran.has(called) && s.name.endsWith(`:${called}`)),
    );
    return other.length === 1 ? other[0].name : null;
  };
  for (const [called, recorded] of ran) {
    const name = listedAs(called);
    if (name) skills.get(name)!.recorded = recorded;
    // Never offered, and it ran: only the user can start a skill that hides
    // itself from the model. A command that is no skill never gets here.
    else if (skillUses.some((u) => u.called === called) && (recorded.folder || recorded.kind)) {
      skills.set(called, {
        name: called,
        alias: null,
        description: null,
        offered: false,
        withdrawn: null,
        uses: [],
        recorded,
      });
    }
  }
  for (const { called, use } of skillUses) skills.get(listedAs(called) ?? '')?.uses.push(use);
  for (const { called, use } of agentUses) agents.get(called)?.uses.push(use);

  return { instructionsRecorded, instructions, skills, agents, servers, outputStyle };
}

async function diskState(file: Omit<LoadedInstruction, 'disk'>): Promise<LoadedInstruction['disk']> {
  try {
    const now = await fsp.readFile(file.path, 'utf8');
    return sinceLoaded(file.text, now) ? 'changed' : 'same';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'gone';
    log.warn(`could not read ${file.path}: ${String(err)}`);
    return 'unreadable';
  }
}

export async function loadedContext(filePath: string, cwd: string, dataRoot: string): Promise<LoadedContextResponse> {
  const read = await readTranscript(filePath);
  const [instructions, files] = await Promise.all([
    Promise.all([...read.instructions.values()].map(async (f) => ({ ...f, disk: await diskState(f) }))),
    skillFiles(cwd, dataRoot),
  ]);
  return {
    instructionsRecorded: read.instructionsRecorded,
    instructions,
    skills: [...read.skills.values()].map(({ recorded, ...skill }) => ({
      ...skill,
      ...originOf(skill, recorded, files, dataRoot),
    })),
    agents: [...read.agents.values()],
    serverInstructions: [...read.servers.values()],
    outputStyle: read.outputStyle,
  };
}

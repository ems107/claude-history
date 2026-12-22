import type {
  LoadedAgent,
  LoadedInstruction,
  LoadedServerInstructions,
  LoadedSkill,
  LoadedUse,
  SkillOrigin,
  Turn,
} from '@claude-history/shared';
import { CHARS_PER_TOKEN, sinceLoaded } from '@claude-history/shared';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { api } from '../../api/client.ts';
import { formatTokens } from '../../lib/cost.ts';
import { normalisePath, refBasename } from '../../lib/fileRefs.ts';
import { formatDateTime } from '../../lib/format.ts';
import { lineDiff } from '../../lib/lineDiff.ts';
import { toGitFileDiff } from '../../lib/toolDiff.ts';
import { Fold } from '../Fold.tsx';
import { FoldHeader } from '../FoldHeader.tsx';
import { FileDiffBody } from '../git/DiffView.tsx';
import { Chip } from './Chip.tsx';
import { FileRefChip } from './FileRefLink.tsx';

/** Where a use of something is, as the page can go to it. */
interface Place {
  toolUseId: string | null;
  uuid: string | null;
}

type GoTo = (place: Place) => void;

const approxTokens = (chars: number): string => `≈${formatTokens(Math.round(chars / CHARS_PER_TOKEN))} tokens`;

/** The type Claude Code gave a file, said as what it means. Anything new shows as it came. */
const FILE_TYPE: Record<string, { label: string; title: string }> = {
  User: { label: 'user', title: 'Your own, for every project' },
  Project: { label: 'project', title: 'The project’s, shared with whoever works on it' },
  Local: { label: 'local', title: 'Yours alone, for this folder and the ones under it' },
  AutoMem: { label: 'memory', title: 'The index of what Claude has remembered about this project' },
};

/**
 * Only a file that is not there warns. One that has been edited since is the
 * ordinary fate of a CLAUDE.md, and an amber on nearly every row says nothing.
 */
const DISK: Record<LoadedInstruction['disk'], { label: string; tone: 'quiet' | 'warn'; title: string } | null> = {
  same: null,
  changed: { label: 'changed since', tone: 'quiet', title: 'The file on disk no longer says what this session was given' },
  gone: { label: 'no longer on disk', tone: 'warn', title: 'Nothing is at that path any more — the text below is the only copy this session knows' },
  unreadable: { label: 'cannot be read', tone: 'warn', title: 'The file is there and would not open, so nothing says whether it changed' },
};

/** The order the groups go in: the nearer to the reader's own hand, the earlier. */
const ORIGIN_ORDER: SkillOrigin[] = ['project', 'user', 'plugin', 'claude-ai', 'unknown', 'bundled'];

function originLabel(skill: LoadedSkill, projectPath: string): string {
  switch (skill.origin) {
    case 'project':
      return skill.source && normalisePath(skill.source) !== normalisePath(projectPath)
        ? `Folder ${skill.source}`
        : 'This project';
    case 'user':
      return 'Yours, in every project';
    case 'plugin':
      return `Plugin ${skill.source ?? ''}`.trimEnd();
    case 'claude-ai':
      return 'Synced from claude.ai';
    case 'unknown':
      return `${skill.source ?? 'Unknown'} — not on disk any more`;
    case 'bundled':
      return 'Claude Code’s own';
  }
}

function evidenceText(skill: LoadedSkill): string {
  switch (skill.evidence) {
    case 'recorded':
      return 'Recorded in the transcript.';
    case 'matched':
      return 'Found on disk now, with the description it was offered with.';
    case 'named':
      return skill.description === null
        ? 'Found on disk now by its name. The list gave no description to check it against.'
        : 'Found on disk now by its name, but its description is not the one it was offered with.';
    case 'assumed':
      return skill.origin === 'bundled'
        ? 'No file has this name in any folder skills are read from, so it is taken for one Claude Code ships with.'
        : 'No file has this name any more. Its prefix is all that says where it came from.';
  }
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="mt-4 first:mt-0">
      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-dim)] uppercase">{title}</h3>
        <span className="text-[11px] text-[var(--text-dim)]/70 tabular-nums">{note}</span>
      </div>
      {children}
    </section>
  );
}

function LoadedText({ text }: { text: string }) {
  return (
    <pre className="max-h-96 overflow-y-auto font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap">
      {text}
    </pre>
  );
}

function Withdrawn({ when }: { when: string | null }) {
  if (when === null) return null;
  return (
    <span className="shrink-0 text-[10px] text-[var(--text-dim)]/70 italic">not offered since {formatDateTime(when)}</span>
  );
}

/**
 * Goes to each use in turn, and says which one the next press goes to — the
 * mentions panel's control, for the same reason: the panel knows exactly where
 * they are, and a search for the name would find every time it was only named.
 */
function UsesButton({ uses, onGoTo }: { uses: Place[]; onGoTo: GoTo }) {
  const [next, setNext] = useState(0);
  if (uses.length === 0) return null;
  const at = next % uses.length;
  return (
    <button
      type="button"
      onClick={() => {
        onGoTo(uses[at]);
        setNext(at + 1);
      }}
      title={uses.length > 1 ? `Go to use ${at + 1} of ${uses.length} — press again for the next` : 'Go to where it was used'}
      className="shrink-0 cursor-pointer rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--text-dim)] tabular-nums hover:border-[var(--text-dim)] hover:text-[var(--text)] max-md:min-h-10 max-md:px-3"
    >
      {uses.length > 1 ? `↓ ${at + 1}/${uses.length} uses` : '↓ 1 use'}
    </button>
  );
}

/** What changed in the file since, read from disk only when somebody asks. */
function DiffSince({ sessionId, file }: { sessionId: string; file: LoadedInstruction }) {
  // The file viewer's own key: the two show the same file and must agree on it.
  const now = useQuery({ queryKey: ['file', sessionId, file.path], queryFn: () => api.fileRead(sessionId, file.path) });
  const result = useMemo(() => {
    if (now.data?.text == null || now.data.truncated) return null;
    const texts = sinceLoaded(file.text, now.data.text);
    if (!texts) return 'same';
    const notes = [
      texts.after.includes('<!--') &&
        'Claude Code keeps some HTML comments from Claude: those show as added, though they may have been there.',
      texts.cut && 'Claude was given only the start of this file, so everything past the cut shows as added too.',
    ].filter((note) => note !== false);
    return { diff: toGitFileDiff(lineDiff(file.path, texts.before, texts.after), file.path), notes };
  }, [now.data, file]);
  if (now.isPending) return <p className="text-[11px] text-[var(--text-dim)]">Reading the file…</p>;
  if (!result) {
    return (
      <p className="text-[11px] text-amber-300">
        The file could not be compared{now.data?.error ? `: ${now.data.error}` : now.isError ? `: ${String(now.error)}` : ''}.
      </p>
    );
  }
  // Put back since the panel was read.
  if (result === 'same') return <p className="text-[11px] text-[var(--text-dim)]">The file says the same again.</p>;
  const { diff, notes } = result;
  return (
    <>
      <p className="mb-1 text-[11px] text-[var(--text-dim)] tabular-nums">
        <span className="text-emerald-400">+{diff.additions}</span> <span className="text-red-400">−{diff.deletions}</span>{' '}
        from what was loaded to the file now
      </p>
      {notes.map((note) => (
        <p key={note} className="mb-1 text-[11px] text-[var(--text-dim)]/80">
          {note}
        </p>
      ))}
      <div className="max-h-96 overflow-y-auto">
        <FileDiffBody file={diff} />
      </div>
    </>
  );
}

function InstructionRow({
  file,
  largest,
  sessionId,
  trigger,
  onGoTo,
}: {
  file: LoadedInstruction;
  largest: number;
  sessionId: string;
  /** What brought it in, where the conversation shows it. */
  trigger: Place[];
  onGoTo: GoTo;
}) {
  const name = refBasename(file.path);
  const type = FILE_TYPE[file.type] ?? { label: file.type, title: 'Claude Code’s own word for it' };
  const disk = DISK[file.disk];
  return (
    <div className="rounded border border-[var(--border)] px-2 py-1.5">
      <div className="flex items-start gap-x-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 font-mono text-[12px] break-all text-[var(--text)]">{name}</span>
          <Chip tone="quiet" title={type.title}>
            {type.label}
          </Chip>
          {disk && (
            <Chip tone={disk.tone} title={disk.title}>
              {disk.label}
            </Chip>
          )}
        </div>
        {file.disk !== 'gone' && <FileRefChip path={file.path} title="Open the file as it is now" />}
      </div>
      {/* The folder in full: two of these rows can have the same name, and which
          folder each came from is the whole question. */}
      <div className="mt-0.5 font-mono text-[10px] break-all text-[var(--text-dim)]/80">
        {file.path.slice(0, -name.length)}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-dim)] tabular-nums">
        <span>{approxTokens(file.text.length)}</span>
        <span aria-hidden className="relative h-1.5 min-w-12 flex-1 overflow-hidden rounded bg-[var(--border)]">
          <span
            className="absolute inset-y-0 left-0 bg-sky-700"
            style={{ width: `${(file.text.length / Math.max(largest, 1)) * 100}%` }}
          />
        </span>
        {trigger.length > 0 && (
          <button
            type="button"
            onClick={() => onGoTo(trigger[0])}
            title="Go to the call that brought it in"
            className="shrink-0 cursor-pointer rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] hover:border-[var(--text-dim)] hover:text-[var(--text)] max-md:min-h-10 max-md:px-3"
          >
            ↓ here
          </button>
        )}
      </div>
      {(file.changes > 0 || file.withdrawn !== null) && (
        <div className="mt-1 text-[10px] text-[var(--text-dim)]/80">
          {file.changes > 0 &&
            `Its text changed ${file.changes === 1 ? 'once' : `${file.changes} times`} while the session went on; this one is from ${formatDateTime(file.since)}. `}
          <Withdrawn when={file.withdrawn} />
        </div>
      )}
      <div className="mt-1">
        <Fold label="the text Claude was given">
          <LoadedText text={file.text} />
        </Fold>
        {file.disk === 'changed' && (
          <Fold label="what changed since">
            <DiffSince sessionId={sessionId} file={file} />
          </Fold>
        )}
      </div>
    </div>
  );
}

/** A name that opens onto what was said about it, with its uses beside it. */
function OfferedRow({
  name,
  uses,
  onGoTo,
  mark,
  children,
}: {
  name: string;
  uses: Place[];
  onGoTo: GoTo;
  mark: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <FoldHeader
          open={open}
          onToggle={() => setOpen((v) => !v)}
          className={`min-w-0 flex-1 rounded px-1 py-0.5 text-[11.5px] hover:bg-[var(--bg-hover)] max-md:py-2 ${
            uses.length > 0 ? 'text-[var(--text)]' : 'text-[var(--text-dim)]'
          }`}
        >
          {open ? '▾' : '▸'} <span className="font-mono break-all">{name}</span>
        </FoldHeader>
        {mark}
        <UsesButton uses={uses} onGoTo={onGoTo} />
      </div>
      {open && (
        <div className="mt-0.5 mb-1.5 ml-4 space-y-1.5 border-l border-[var(--border)] pl-2.5 text-[11px] text-[var(--text-dim)]">
          {children}
        </div>
      )}
    </div>
  );
}

function SkillRow({ skill, uses, onGoTo }: { skill: LoadedSkill; uses: Place[]; onGoTo: GoTo }) {
  // The group above already says which plugin it is.
  const grouped = skill.origin === 'plugin' || skill.origin === 'claude-ai' || skill.origin === 'unknown';
  return (
    <OfferedRow
      name={grouped ? skill.name.slice(skill.name.indexOf(':') + 1) : skill.name}
      uses={uses}
      onGoTo={onGoTo}
      mark={
        skill.offered ? (
          <Withdrawn when={skill.withdrawn} />
        ) : (
          <Chip tone="quiet" title="It was used without being on the list Claude was given: a skill can keep itself off it">
            not on the list
          </Chip>
        )
      }
    >
      <p>
        Typed as <span className="font-mono break-all">/{skill.alias ?? skill.name}</span>
      </p>
      <p className="break-words whitespace-pre-wrap">
        {skill.description ?? (skill.offered ? 'Claude was given the name alone, with no description.' : 'No description: Claude was never told about it.')}
      </p>
      <p className="text-[var(--text-dim)]/80">{evidenceText(skill)}</p>
      {skill.folders.length > 1 && <p className="text-[var(--text-dim)]/80">It is one of these, and nothing says which:</p>}
      {skill.folders.map((folder) => (
        <p key={folder} className="font-mono text-[10px] break-all">
          {folder}
        </p>
      ))}
    </OfferedRow>
  );
}

function SkillGroups({
  skills,
  projectPath,
  placesOf,
  onGoTo,
}: {
  skills: LoadedSkill[];
  projectPath: string;
  placesOf: (uses: LoadedUse[]) => Place[];
  onGoTo: GoTo;
}) {
  const groups = useMemo(() => {
    const byLabel = new Map<string, LoadedSkill[]>();
    const ordered = [...skills].sort((a, b) => ORIGIN_ORDER.indexOf(a.origin) - ORIGIN_ORDER.indexOf(b.origin));
    for (const s of ordered) {
      const label = originLabel(s, projectPath);
      byLabel.set(label, [...(byLabel.get(label) ?? []), s]);
    }
    return [...byLabel];
  }, [skills, projectPath]);
  return groups.map(([label, group]) => {
    const used = group.filter((s) => s.uses.length > 0).length;
    return (
      <Fold
        key={label}
        label={`${label} · ${group.length}${used > 0 ? ` · ${used} used` : ''}`}
        // The CLI's own are the same twenty in every session, and the longest group.
        defaultOpen={group[0].origin !== 'bundled'}
      >
        {group.map((s) => (
          <SkillRow key={s.name} skill={s} uses={placesOf(s.uses)} onGoTo={onGoTo} />
        ))}
      </Fold>
    );
  });
}

function AgentRow({ agent, uses, onGoTo }: { agent: LoadedAgent; uses: Place[]; onGoTo: GoTo }) {
  return (
    <OfferedRow
      name={agent.name}
      uses={uses}
      onGoTo={onGoTo}
      mark={
        <>
          {agent.builtIn === false && (
            <Chip tone="quiet" title="Not one of Claude Code’s own: it comes from your files, the project’s or a plugin">
              added
            </Chip>
          )}
          <Withdrawn when={agent.withdrawn} />
        </>
      }
    >
      <p className="break-words whitespace-pre-wrap">{agent.description}</p>
    </OfferedRow>
  );
}

function ServerRow({ server }: { server: LoadedServerInstructions }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <div className="min-w-0 flex-1">
        <Fold label={`${server.name} · ${approxTokens(server.text.length)}`}>
          <LoadedText text={server.text} />
        </Fold>
      </div>
      <Withdrawn when={server.withdrawn} />
    </div>
  );
}

/** The characters of what was still in force at the end: what was withdrawn is listed, and weighs nothing. */
function weigh<T extends { withdrawn: string | null }>(items: T[], textOf: (item: T) => string): number {
  return items.reduce((n, item) => n + (item.withdrawn === null ? textOf(item).length : 0), 0);
}

/**
 * What Claude was given to work with besides the conversation: the CLAUDE.md
 * files, the skills and where each came from, the agents, and what the MCP
 * servers had to say.
 *
 * `/memory` and `/skills` in a terminal describe the machine NOW. This is what
 * the session itself was told, off its own transcript — see AI_VIEWER.md, "What
 * the session was given".
 */
export function LoadedPanel({
  sessionId,
  projectPath,
  turns,
  onGoTo,
}: {
  sessionId: string;
  projectPath: string;
  turns: Turn[];
  onGoTo: GoTo;
}) {
  // Under the session's own key, so whatever refreshes the conversation refreshes this.
  const query = useQuery({ queryKey: ['session', sessionId, 'loaded'], queryFn: () => api.loadedContext(sessionId) });

  /** What the conversation draws: a jump to anything else would land nowhere. */
  const drawn = useMemo(() => {
    const ids = new Set<string>();
    for (const turn of turns) {
      for (const item of turn.items) {
        ids.add(item.uuid);
        for (const alias of item.aliasUuids) ids.add(alias);
        for (const b of item.blocks) if (b.kind === 'tool') ids.add(b.toolUseId);
      }
    }
    return ids;
  }, [turns]);
  const placesOf = (uses: LoadedUse[]): Place[] => uses.filter((u) => drawn.has(u.toolUseId ?? u.uuid ?? ''));

  if (query.isPending) return <div className="p-3 text-[12px] text-[var(--text-dim)]">Reading what was loaded…</div>;
  if (query.isError) {
    return <div className="p-3 text-[12px] text-amber-300">What was loaded could not be read: {String(query.error)}</div>;
  }

  const { instructions, instructionsRecorded, skills, skillListChars, agents, serverInstructions, outputStyle } = query.data;
  const atStart = instructions.filter((f) => f.trigger === null);
  const onTheWay = instructions.filter((f) => f.trigger !== null);
  const largest = Math.max(0, ...instructions.map((f) => f.text.length));
  const fileRow = (file: LoadedInstruction) => (
    <InstructionRow
      key={file.path}
      file={file}
      largest={largest}
      sessionId={sessionId}
      trigger={file.trigger ? placesOf([file.trigger]) : []}
      onGoTo={onGoTo}
    />
  );
  const offered = skills.filter((s) => s.offered && s.withdrawn === null).length;

  return (
    <div className="px-4 py-3">
      <p className="mb-3 text-[11px] text-[var(--text-dim)]/80">
        what Claude was given besides the conversation, as this session’s transcript recorded it — not what is installed
        now
      </p>

      <Section
        title="Instructions"
        note={
          instructions.length > 0
            ? `${instructions.length} file${instructions.length === 1 ? '' : 's'} · ${approxTokens(weigh(instructions, (f) => f.text))}`
            : ''
        }
      >
        {instructions.length === 0 && (
          <p className="text-[11px] text-[var(--text-dim)]">
            {instructionsRecorded
              ? 'No CLAUDE.md or memory was loaded.'
              : 'Unknown: Claude Code did not write down which files it loaded before 2.1.263.'}
          </p>
        )}
        <div className="space-y-1">{atStart.map(fileRow)}</div>
        {onTheWay.length > 0 && (
          <>
            <p className="mt-2.5 mb-1 text-[11px] text-[var(--text-dim)]">Picked up on the way, when something they apply to was touched</p>
            <div className="space-y-1">{onTheWay.map(fileRow)}</div>
          </>
        )}
      </Section>

      {skills.length > 0 && (
        <Section title="Skills" note={`${offered} offered · the list is ${approxTokens(skillListChars)}`}>
          <SkillGroups skills={skills} projectPath={projectPath} placesOf={placesOf} onGoTo={onGoTo} />
          <p className="mt-1 text-[10px] text-[var(--text-dim)]/70">
            What Claude could choose from. A skill that only you can start is not on the list, so it is missing here
            unless it was used.
          </p>
        </Section>
      )}

      {agents.length > 0 && (
        <Section
          title="Agents"
          note={`${agents.filter((a) => a.withdrawn === null).length} offered · ${approxTokens(weigh(agents, (a) => a.description))}`}
        >
          {agents.map((a) => (
            <AgentRow key={a.name} agent={a} uses={placesOf(a.uses)} onGoTo={onGoTo} />
          ))}
        </Section>
      )}

      {serverInstructions.length > 0 && (
        <Section title="MCP server instructions" note={approxTokens(weigh(serverInstructions, (s) => s.text))}>
          {serverInstructions.map((s) => (
            <ServerRow key={s.name} server={s} />
          ))}
        </Section>
      )}

      {outputStyle && (
        <Section title="Output style" note="">
          <p className="text-[11.5px]">{outputStyle}</p>
        </Section>
      )}
    </div>
  );
}

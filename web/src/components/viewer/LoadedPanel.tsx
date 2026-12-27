import type {
  LoadedAgent,
  LoadedInstruction,
  LoadedServerInstructions,
  LoadedSkill,
  LoadedUse,
  SkillOrigin,
} from '@claude-history/shared';
import { CHARS_PER_TOKEN, sinceLoaded } from '@claude-history/shared';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { api } from '../../api/client.ts';
import { useFileRead } from '../../api/useFileRead.ts';
import { formatTokens } from '../../lib/cost.ts';
import { normalisePath, refBasename } from '../../lib/fileRefs.ts';
import { formatDateTime } from '../../lib/format.ts';
import { lineDiff } from '../../lib/lineDiff.ts';
import { toGitFileDiff } from '../../lib/toolDiff.ts';
import { useRemembered } from '../../lib/remembered.ts';
import { jumpClass } from '../controlClass.ts';
import { Fold } from '../Fold.tsx';
import { FoldHeader } from '../FoldHeader.tsx';
import { FileDiffBody } from '../git/DiffView.tsx';
import { Chip } from './Chip.tsx';
import { FileRefChip } from './FileRefLink.tsx';
import { useSubagents } from './SubagentContext.ts';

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
 * Goes to each place in turn, and says which one the next press goes to — the
 * mentions panel's control, for the same reason: the panel knows exactly where
 * they are, and a search for the name would find every time it was only named.
 *
 * Nothing at all where the conversation draws none of them.
 */
function PlacesButton({ places, label, title }: { places: LoadedUse[]; label: (at: number, of: number) => string; title: string }) {
  const conversation = useSubagents();
  // Past the panel, which a phone closes on every press — `MentionRowView`'s reason.
  const [next, setNext] = useRemembered(`uses:${places[0]?.toolUseId ?? places[0]?.uuid ?? ''}`, 0);
  if (!conversation) return null;
  const drawn = places.filter(({ toolUseId, uuid }) =>
    toolUseId !== null ? conversation.hasCall(toolUseId) : uuid !== null && conversation.hasMessage(uuid),
  );
  if (drawn.length === 0) return null;
  const at = next % drawn.length;
  const { toolUseId, uuid } = drawn[at];
  return (
    <button
      type="button"
      onClick={() => {
        if (toolUseId !== null) conversation.goToCall(toolUseId);
        else if (uuid !== null) conversation.goToMessage(uuid);
        setNext(() => at + 1);
      }}
      title={title}
      className={jumpClass}
    >
      {label(at + 1, drawn.length)}
    </button>
  );
}

const usesLabel = (at: number, of: number): string => (of > 1 ? `↓ ${at}/${of} uses` : '↓ 1 use');

/** What changed in the file since. Mounted by its fold, so the disk is read only when somebody asks. */
function DiffSince({ sessionId, file }: { sessionId: string; file: LoadedInstruction }) {
  const now = useFileRead(sessionId, file.path);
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

function InstructionRow({ file, total, sessionId }: { file: LoadedInstruction; total: number; sessionId: string }) {
  const name = refBasename(file.path);
  const type = FILE_TYPE[file.type] ?? { label: file.type, title: 'Claude Code’s own word for it' };
  const disk = DISK[file.disk];
  // Of what is still in force: a file no longer offered is no part of it.
  const share = file.withdrawn === null && total > 0 ? (file.text.length / total) * 100 : null;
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
        <span>
          {approxTokens(file.text.length)}
          {share !== null && ` · ${share < 1 ? '<1' : Math.round(share)}% of the total`}
        </span>
        {share !== null && (
          <span aria-hidden className="relative h-1.5 min-w-12 flex-1 overflow-hidden rounded bg-[var(--border)]">
            <span className="absolute inset-y-0 left-0 bg-sky-700" style={{ width: `${share}%` }} />
          </span>
        )}
        {file.trigger && (
          <PlacesButton places={[file.trigger]} label={() => '↓ here'} title="Go to the call that brought it in" />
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
  mark,
  children,
}: {
  name: string;
  uses: LoadedUse[];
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
        <PlacesButton places={uses} label={usesLabel} title="Go to where it was used — press again for the next use" />
      </div>
      {open && (
        <div className="mt-0.5 mb-1.5 ml-4 space-y-1.5 border-l border-[var(--border)] pl-2.5 text-[11px] text-[var(--text-dim)]">
          {children}
        </div>
      )}
    </div>
  );
}

function SkillRow({ skill }: { skill: LoadedSkill }) {
  // The group above already says which plugin it is.
  const grouped = skill.origin === 'plugin' || skill.origin === 'claude-ai' || skill.origin === 'unknown';
  return (
    <OfferedRow
      name={grouped ? skill.name.slice(skill.name.indexOf(':') + 1) : skill.name}
      uses={skill.uses}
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

function SkillGroups({ skills, projectPath }: { skills: LoadedSkill[]; projectPath: string }) {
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
          <SkillRow key={s.name} skill={s} />
        ))}
      </Fold>
    );
  });
}

function AgentRow({ agent }: { agent: LoadedAgent }) {
  return (
    <OfferedRow
      name={agent.name}
      uses={agent.uses}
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

/** A skill as the list Claude was given words it. */
const listEntry = ({ name, alias, description }: LoadedSkill): string =>
  `- ${name}${alias ? ` (${alias})` : ''}${description ? `: ${description}` : ''}\n`;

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
 * the session itself was told, off its own transcript — see AI_VIEWER.md, "The
 * Loaded panel is what Claude was told, not what is installed".
 */
export function LoadedPanel({ sessionId, projectPath }: { sessionId: string; projectPath: string }) {
  // Under the session's own key, so whatever refreshes the conversation refreshes this.
  const query = useQuery({ queryKey: ['session', sessionId, 'loaded'], queryFn: () => api.loadedContext(sessionId) });

  if (query.isPending) return <div className="p-3 text-[12px] text-[var(--text-dim)]">Reading what was loaded…</div>;
  if (query.isError) {
    return <div className="p-3 text-[12px] text-amber-300">What was loaded could not be read: {String(query.error)}</div>;
  }

  const { instructions, instructionsRecorded, skills, agents, serverInstructions, outputStyle } = query.data;
  const atStart = instructions.filter((f) => f.trigger === null);
  const onTheWay = instructions.filter((f) => f.trigger !== null);
  const total = weigh(instructions, (f) => f.text);
  const fileRow = (file: LoadedInstruction) => (
    <InstructionRow key={file.path} file={file} total={total} sessionId={sessionId} />
  );
  const offered = skills.filter((s) => s.offered && s.withdrawn === null);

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
            ? `${instructions.length} file${instructions.length === 1 ? '' : 's'} · ${approxTokens(total)}`
            : ''
        }
      >
        {(!instructionsRecorded || instructions.length === 0) && (
          <p className="text-[11px] text-[var(--text-dim)]">
            {instructionsRecorded
              ? 'No CLAUDE.md or memory was loaded.'
              : 'Which files were loaded at the start is unknown: Claude Code did not write it down before 2.1.263.'}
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
        <Section title="Skills" note={`${offered.length} offered · the list is ${approxTokens(weigh(offered, listEntry))}`}>
          <SkillGroups skills={skills} projectPath={projectPath} />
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
            <AgentRow key={a.name} agent={a} />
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

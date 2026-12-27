import type { FileStatEntry } from '@claude-history/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api } from '../../api/client.ts';
import { type FileRef, normalisePath } from '../../lib/fileRefs.ts';
import { pathMatches, placeLabel, placeOf } from '../../lib/filePlaces.ts';
import { formatBytes, formatDateTime, formatDateTimeShort } from '../../lib/format.ts';
import { useRememberedSet } from '../../lib/remembered.ts';
import { sessionFilePaths, type SessionFileKind, type SessionFileRow, type SessionFiles } from '../../lib/sessionFiles.ts';
import { Chip } from './Chip.tsx';
import { useFileRefs } from './FileRefContext.ts';
import { FileRow, JumpButton, ListBar, NoMatch, PanelNote, RowsHeading } from './fileRows.tsx';

/** Later than the row's own clock by more than a rounding error. */
const REWRITE_SLACK_MS = 2000;

/**
 * What the disk says about a file, and it is silent about the ordinary answer.
 *
 * A row says `changed since` or `gone`; one that is still there as
 * it was sent says nothing, because that is what somebody opening the list
 * expects. Both halves are in words and in the dim colour rather than as an
 * amber chip: what a session hands over lives in its temp scratchpad, which
 * Windows sweeps, so in an old session it is true of every row, and a warning on
 * every row is a warning about nothing.
 *
 * `changed` is earned two ways because the rows are not all alike: a delivery
 * knows the size it was sent at, and a plan file knows no size at all — but its
 * clock still says whether plan mode has since written over it, which is the one
 * thing worth knowing about a file that holds only the LATEST plan for its slug.
 */
type DiskState = { state: 'unknown' | 'there' | 'changed' | 'gone' | 'unreadable'; detail: string };

function diskState(row: SessionFileRow, stat: FileStatEntry | undefined): DiskState {
  if (!stat) return { state: 'unknown', detail: '' };
  if (!stat.exists) {
    return stat.error
      ? { state: 'unreadable', detail: stat.error }
      : { state: 'gone', detail: `Nothing is at ${stat.path} now` };
  }
  const now = `${formatBytes(stat.sizeBytes)} on disk, modified ${formatDateTime(stat.modifiedAt)}`;
  if (row.sizeBytes !== null && stat.sizeBytes !== row.sizeBytes) {
    return { state: 'changed', detail: `${now} — it was ${formatBytes(row.sizeBytes)} when this session handed it over` };
  }
  if (
    row.timestamp &&
    stat.modifiedAt &&
    Date.parse(stat.modifiedAt) - Date.parse(row.timestamp) > REWRITE_SLACK_MS
  ) {
    return { state: 'changed', detail: `${now} — after this session recorded it` };
  }
  return { state: 'there', detail: now };
}

const STATE_WORDS: Record<DiskState['state'], string | null> = {
  unknown: null,
  there: null,
  changed: 'changed since',
  gone: 'gone',
  unreadable: 'cannot be read',
};

/**
 * Files that left together: one `SendUserFile` can carry six of them under one
 * caption. The caption, the moment and the way back to the call are the
 * delivery's and not each file's, so they are said once.
 */
function byDelivery(rows: SessionFileRow[]): SessionFileRow[][] {
  const out: SessionFileRow[][] = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (last && row.toolUseId !== null && last[0].toolUseId === row.toolUseId) last.push(row);
    else out.push([row]);
  }
  return out;
}

interface Shared {
  stateOf: (row: SessionFileRow) => DiskState;
  /** Which folder, for a row standing alone or one whose name another row has too. */
  folderOf: (row: SessionFileRow, alone: boolean) => string | undefined;
  openPath: string | null;
  onGoToCall: (toolUseId: string) => void;
  onGoToMessage: (uuid: string) => void;
}

/**
 * The call when this transcript holds it, the message otherwise: what names a
 * plan file is a plan-mode line, and saying "the call" of one would be a small
 * lie in a button.
 */
function Jump({ row, onGoToCall, onGoToMessage }: { row: SessionFileRow } & Pick<Shared, 'onGoToCall' | 'onGoToMessage'>) {
  const { toolUseId, messageUuid } = row;
  if (!toolUseId && messageUuid) {
    return (
      <JumpButton onJump={() => onGoToMessage(messageUuid)} title="Go to where the conversation recorded it">
        ↑ the line
      </JumpButton>
    );
  }
  return (
    <JumpButton
      onJump={toolUseId ? () => onGoToCall(toolUseId) : null}
      title={toolUseId ? 'Go to the call that handed it over' : 'Nothing in this transcript points at it'}
    >
      ↑ the call
    </JumpButton>
  );
}

function Row({ row, alone, quietGone, ...shared }: { row: SessionFileRow; alone: boolean; quietGone: boolean } & Shared) {
  const { stateOf, folderOf, openPath } = shared;
  const disk = stateOf(row);
  const words = disk.state === 'gone' && quietGone ? null : STATE_WORDS[disk.state];
  // BUILT, not parsed: the call wrote a whole path, so every character is in it.
  const ref: FileRef = { path: row.path, kind: 'absolute' };
  const facts = [
    alone && row.timestamp && formatDateTimeShort(row.timestamp),
    words && <span className={disk.state === 'changed' ? 'text-amber-300/90' : undefined}>{words}</span>,
    row.action && row.action !== 'publish' && row.action,
  ];
  return (
    <FileRow
      name={row.name}
      title={[row.path, row.timestamp && `First handed over ${formatDateTime(row.timestamp)}`, row.mediaType, disk.detail]
        .filter(Boolean)
        .join('\n')}
      dir={folderOf(row, alone)}
      facts={facts}
      note={alone ? row.note : null}
      marks={
        <>
          {/* Only where a repeat means a second delivery. Plan mode writes the
              same precomputed path on every line it emits — up to 60 of them in
              one session — and `×47` there would be counting mentions. */}
          {row.count > 1 && row.kind !== 'plan' && (
            <span className="shrink-0 text-[11px] text-[var(--text-dim)]" title={`Handed over ${String(row.count)} times`}>
              ×{row.count}
            </span>
          )}
          {row.unvalidated && (
            <Chip tone="warn" title="Claude Code could not confirm the file was at this path when it was sent.">
              unconfirmed path
            </Chip>
          )}
          {row.pending && (
            <Chip tone="quiet" title="No result recorded: it was still in flight when the transcript was written.">
              still sending
            </Chip>
          )}
          {row.failed && (
            <Chip tone="warn" title="The tool reported an error. The file may never have reached the user.">
              it failed
            </Chip>
          )}
        </>
      }
      right={
        row.sizeBytes !== null && (
          <span className="shrink-0 text-[11px] text-[var(--text-dim)] tabular-nums" title="As sent">
            {formatBytes(row.sizeBytes)}
          </span>
        )
      }
      dim={disk.state === 'gone'}
      active={row.key === openPath}
      open={ref}
      action={alone && <Jump row={row} {...shared} />}
    />
  );
}

function Delivery({ rows, ...shared }: { rows: SessionFileRow[] } & Shared) {
  const [first] = rows;
  if (rows.length === 1) return <Row row={first} alone quietGone={false} {...shared} />;
  const allGone = rows.every((r) => shared.stateOf(r).state === 'gone');
  return (
    <div className="my-1 rounded border border-[var(--border)] pb-1">
      <div className="flex min-w-0 items-center gap-2 px-2 py-1.5">
        <div className="min-w-0 flex-1">
          {first.note && <p className="line-clamp-2 text-xs leading-4 text-[var(--text)]" title={first.note}>{first.note}</p>}
          <p className="text-[11px] text-[var(--text-dim)]">
            {first.timestamp && `${formatDateTimeShort(first.timestamp)} · `}
            {rows.length} files{allGone && ' · none on disk any more'}
          </p>
        </div>
        <Jump row={first} {...shared} />
      </div>
      {rows.map((row) => (
        <Row key={row.key} row={row} alone={false} quietGone={allGone} {...shared} />
      ))}
    </div>
  );
}

const SECTIONS: { kind: SessionFileKind; title: string; of: (f: SessionFiles) => SessionFileRow[]; note?: string }[] = [
  { kind: 'sent', title: 'Delivered to you', of: (f) => f.sent },
  { kind: 'artifact', title: 'Published as an artifact', of: (f) => f.artifacts, note: 'The local file each page was made from.' },
  { kind: 'plan', title: 'Plan files', of: (f) => f.plans, note: 'Each holds only the latest plan written to it.' },
];

/**
 * Everything the session handed over, in one place, with the state of each on
 * disk right now.
 *
 * The list itself is read off the transcript by `collectSessionFiles`, which is
 * pure and shares its delivery parser with the card in the conversation and with
 * the markdown export — the three cannot disagree about what was sent. The only
 * thing asked of the server is the `stat`, in ONE request for the whole panel:
 * these paths live in the session's temp scratchpad, so "it is not there any
 * more" is the ordinary state of a delivery rather than a failure, and a list of
 * dead links that does not admit it is worth less than no list.
 */
export function SessionFilesPanel({
  sessionId,
  files,
  openPath,
  onGoToCall,
  onGoToMessage,
}: {
  sessionId: string;
  files: SessionFiles;
  /** The one in the column, as `normalisePath` spells it. */
  openPath: string | null;
  onGoToCall: (toolUseId: string) => void;
  onGoToMessage: (uuid: string) => void;
}) {
  const projectPath = useFileRefs()?.projectPath ?? '';
  const [query, setQuery] = useState('');
  const [shut, toggle] = useRememberedSet(`sent:${sessionId}`);
  const paths = sessionFilePaths(files);
  const statsQ = useQuery({
    // Keyed on the paths and not on the session: a live session that delivers
    // another file has a new key and asks again, while re-opening the panel on
    // an unchanged list is free.
    queryKey: ['fileStats', sessionId, paths],
    queryFn: () => api.fileStats(sessionId, paths),
    enabled: paths.length > 0,
    staleTime: 30_000,
  });
  // Joined on the ref the server echoed back, normalised the one way the whole
  // app normalises a path — never on the resolved one, which is the server's
  // answer and not the key any row here was built with.
  const stats = useMemo(() => new Map((statsQ.data?.files ?? []).map((f) => [normalisePath(f.ref), f])), [statsQ.data]);

  const asked = query.trim();
  const matches = (row: SessionFileRow) => !asked || pathMatches(`${row.path} ${row.note ?? ''}`, asked);
  const sections = SECTIONS.map((s) => ({ ...s, rows: s.of(files).filter(matches) })).filter((s) => s.rows.length > 0);
  const named = new Map<string, number>();
  for (const { rows } of sections) for (const r of rows) named.set(r.name, (named.get(r.name) ?? 0) + 1);
  const shared: Shared = {
    folderOf: (row, alone) =>
      alone || (named.get(row.name) ?? 0) > 1 ? placeLabel(placeOf(row.path, projectPath)) : undefined,
    stateOf: (row) => diskState(row, stats.get(row.key)),
    openPath,
    onGoToCall,
    onGoToMessage,
  };

  return (
    <>
      <ListBar total={paths.length} query={query} onQuery={setQuery} />
      <div className="px-2 py-2">
        {statsQ.isError && (
          <p className="px-2 pb-2 text-[11px] text-red-400">Could not read the disk: {String(statsQ.error)}</p>
        )}
        {sections.map((s) => {
          const open = !shut.has(s.kind);
          return (
            <div key={s.kind}>
              <RowsHeading title={s.title} count={s.rows.length} note={s.note} open={open} onToggle={() => toggle(s.kind)} />
              {open && byDelivery(s.rows).map((rows) => <Delivery key={rows[0].key} rows={rows} {...shared} />)}
            </div>
          );
        })}
        {sections.length === 0 && <NoMatch query={asked} />}
        <PanelNote>
          Sizes are as sent. Most of these live in a temp folder that Windows sweeps, so one that is gone from the disk
          is an ordinary end rather than a failure.
        </PanelNote>
      </div>
    </>
  );
}

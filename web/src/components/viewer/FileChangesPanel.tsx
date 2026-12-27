import type { FileChange, Turn } from '@claude-history/shared';
import { useMemo, useState } from 'react';
import {
  addTallies,
  byFolder,
  type ChangedFileRow,
  type ChangedOrder,
  changedRows,
  changedSections,
} from '../../lib/changedFiles.ts';
import { pathMatches, PLACE_TITLE } from '../../lib/filePlaces.ts';
import { formatDateTime, formatDateTimeShort } from '../../lib/format.ts';
import { useRememberedSet } from '../../lib/remembered.ts';
import { diffsByCall } from '../../lib/toolDiff.ts';
import { useFileRefs } from './FileRefContext.ts';
import { FileRow, FolderIcon, ListBar, NoMatch, PanelNote, RowsHeading, Tally } from './fileRows.tsx';

const ORDERS: { key: ChangedOrder; label: string; title: string }[] = [
  { key: 'folder', label: 'Folders', title: 'By folder, then by name' },
  { key: 'latest', label: 'Latest', title: 'The last one changed first' },
  { key: 'largest', label: 'Largest', title: 'The most lines added and removed first' },
];

const ORDER_KEY = 'changedFilesOrder';

function readOrder(): ChangedOrder {
  const saved = localStorage.getItem(ORDER_KEY);
  return ORDERS.find((o) => o.key === saved)?.key ?? 'folder';
}

const changes = (n: number) => `${String(n)} change${n === 1 ? '' : 's'}`;

function Row({
  row,
  inFolder,
  active,
  href,
  onOpen,
}: {
  row: ChangedFileRow;
  /** Drawn under its folder's own line, so it need not repeat it. */
  inFolder: boolean;
  active: boolean;
  href: string;
  onOpen: () => void;
}) {
  const n = row.change.edits.length;
  return (
    <FileRow
      name={row.place.name}
      title={`${row.change.path}\n${changes(n)}${
        row.first ? `, ${formatDateTime(row.first)}${row.last !== row.first ? ` → ${formatDateTime(row.last)}` : ''}` : ''
      }`}
      dir={inFolder ? undefined : row.place.dir}
      facts={inFolder ? [] : [changes(n), row.last && formatDateTimeShort(row.last)]}
      marks={
        row.deleted ? (
          <span className="shrink-0 text-[11px] text-red-400">deleted</span>
        ) : (
          row.created && <span className="shrink-0 text-[11px] text-emerald-400">new</span>
        )
      }
      right={
        row.tally.counted ? (
          <Tally tally={row.tally} title={`Added and removed across ${changes(n)}, not the net difference`} />
        ) : (
          <span className="shrink-0 text-[11px] text-[var(--text-dim)]/60" title="Changed, and Claude Code kept no diff of it">
            no diff
          </span>
        )
      }
      active={active}
      open={{ href, run: onOpen }}
    />
  );
}

/**
 * Every file the session changed.
 *
 * The list and nothing else: what was changed in one of them opens in the column
 * beside the conversation (`ChangedFileColumn`), because a diff needs a width
 * this panel does not have — and because the list has to be there still when you
 * want the next one.
 *
 * What the session wrote in its scratchpad is a section of its own. In a long
 * session it is half of the files, none of it is what the work was for, and
 * mixed in by date or by size it is what comes first.
 */
export function FileChangesPanel({
  sessionId,
  fileChanges,
  turns,
  openPath,
  hrefFor,
  onOpen,
}: {
  sessionId: string;
  fileChanges: FileChange[];
  turns: Turn[];
  /** The one in the column, as `normalisePath` spells it. */
  openPath: string | null;
  hrefFor: (path: string) => string;
  onOpen: (path: string) => void;
}) {
  const project = useFileRefs()?.projectPath ?? '';
  const diffs = diffsByCall(turns);
  const rows = useMemo(() => changedRows(fileChanges, diffs, project), [fileChanges, diffs, project]);
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState(readOrder);
  const [shut, toggle] = useRememberedSet(`changed:${sessionId}`);

  const found = useMemo(
    () => (query.trim() ? rows.filter((r) => pathMatches(r.change.path, query.trim())) : rows),
    [rows, query],
  );
  const sections = useMemo(() => changedSections(found, order), [found, order]);
  const headed = sections.length > 1 || sections.some((s) => s.kind !== 'project');

  const draw = (row: ChangedFileRow, inFolder: boolean) => (
    <Row
      key={row.key}
      row={row}
      inFolder={inFolder}
      active={row.key === openPath}
      href={hrefFor(row.change.path)}
      onOpen={() => onOpen(row.change.path)}
    />
  );

  return (
    <>
      <ListBar
        total={rows.length}
        query={query}
        onQuery={setQuery}
        arrange={{
          value: order,
          options: ORDERS,
          onChange: (next) => {
            setOrder(next);
            localStorage.setItem(ORDER_KEY, next);
          },
        }}
        right={<Tally tally={addTallies(found.map((r) => r.tally))} title="Added and removed by every change listed" />}
      />
      <div className="px-2 py-2">
        {sections.map((s) => {
          // With no heading there is nothing to unfold it with.
          const open = !headed || !shut.has(s.kind);
          return (
            <div key={s.kind}>
              {headed && (
                <RowsHeading
                  title={PLACE_TITLE[s.kind]}
                  count={s.rows.length}
                  open={open}
                  onToggle={() => toggle(s.kind)}
                  right={<Tally tally={addTallies(s.rows.map((r) => r.tally))} />}
                />
              )}
              {open &&
                (order === 'folder'
                  ? byFolder(s.rows).map((g) => (
                      <div key={g.dir} className="mb-1.5">
                        {g.dir && (
                          <div className="flex min-w-0 items-center gap-1.5 px-2 pt-1 text-[11px] text-[var(--text-dim)]" title={g.dir}>
                            <FolderIcon />
                            <span className="truncate-start min-w-0 truncate">{g.dir}</span>
                          </div>
                        )}
                        <div className={g.dir ? 'pl-3' : undefined}>{g.rows.map((row) => draw(row, true))}</div>
                      </div>
                    ))
                  : s.rows.map((row) => draw(row, false)))}
            </div>
          );
        })}
        {sections.length === 0 && <NoMatch query={query.trim()} />}
        <PanelNote>
          What its Edit and Write calls changed, and what changed in the folder while a Bash command ran. What a subagent
          changed is in its own transcript.
        </PanelNote>
      </div>
    </>
  );
}

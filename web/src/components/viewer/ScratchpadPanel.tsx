import type { ScratchpadEntry, ScratchpadResponse } from '@claude-history/shared';
import { useMemo, useState } from 'react';
import { api } from '../../api/client.ts';
import { useHideLocalOnly, useLocalOnly } from '../../api/useLocal.ts';
import { normalisePath } from '../../lib/fileRefs.ts';
import { pathMatches } from '../../lib/filePlaces.ts';
import { formatBytes, formatDateTime, formatDateTimeShort } from '../../lib/format.ts';
import { useRemembered, useRememberedSet } from '../../lib/remembered.ts';
import { actionClass } from '../controlClass.ts';
import { FileRow, ListBar, NoMatch, PanelNote, TreeFile, TreeFolder } from './fileRows.tsx';

type Arrangement = 'folder' | 'latest';

/**
 * What the session left in the temp folder it was given to work in.
 *
 * The fourth file question, and the only one the transcript cannot answer: the
 * other three panels read the conversation, this one reads the disk. Most of
 * what is in here was never named in a message.
 *
 * Everything arrives in one request as a flat, depth-first list carrying its own
 * `depth`, so folding is a linear pass rather than a nested structure: a
 * directory's contents are exactly the rows after it that are deeper than it.
 * They start folded — a scratchpad with a Chrome profile in it would otherwise
 * open onto a thousand rows.
 *
 * It is also why this one can be searched and dated where the project's tree
 * cannot: the whole of it is already here. `Latest` is the question people come
 * with — what did it just write — and a tree cannot answer it.
 */
export function ScratchpadPanel({
  sessionId,
  data,
  openPath,
}: {
  sessionId: string;
  data: ScratchpadResponse;
  /** The one in the column, as `normalisePath` spells it. */
  openPath: string | null;
}) {
  const [open, toggle] = useRememberedSet(`scratch:${sessionId}`);
  const [arrangement, setArrangement] = useRemembered<Arrangement>(`scratch-by:${sessionId}`, 'folder');
  const [query, setQuery] = useState('');
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');

  // Opening a folder only means something where the shell is. The listing above
  // it is an ordinary read and works from anywhere.
  //
  // Keyed on `openFile` and not on `openFolder`: the key has to name the
  // ENDPOINT this button calls (`/api/files/open`, which `localOnlyRoutes` maps
  // to `openFile`), or the tooltip and the 409 are two sentences about one fact
  // and would disagree the first time either was reworded. `FileViewerPanel`
  // greys its own Show in Explorer out the same way.
  const handOff = useLocalOnly('openFile');
  const hideLocal = useHideLocalOnly();

  const openFolder = () => {
    setOpening(true);
    setOpenError('');
    api
      .fileOpen({ session: sessionId, path: data.root, target: 'folder' })
      .catch((e: unknown) => setOpenError(String(e instanceof Error ? e.message : e)))
      .finally(() => setOpening(false));
  };

  const asked = query.trim();
  const files = useMemo(() => data.entries.filter((e) => !e.isDirectory), [data.entries]);
  /** Inside the scratchpad: its own path is the same on every row. */
  const inside = (path: string) => path.slice(data.root.length).replaceAll('\\', '/').replace(/^\/+/, '');
  // A filter finds files wherever they are, so what it finds is a list and not a
  // tree with most of itself missing.
  const flat =
    asked || arrangement === 'latest'
      ? files
          .filter((e) => !asked || pathMatches(inside(e.path), asked))
          .sort((a, b) =>
            arrangement === 'latest' ? (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '') : 0,
          )
      : null;

  /**
   * The rows a fold leaves visible. One pass: once a folded directory is met at
   * depth d, everything deeper than d is inside it and skipped, and the first
   * row back at d or above ends the skip.
   */
  const visible: ScratchpadEntry[] = [];
  let hideBelow: number | null = null;
  for (const entry of data.entries) {
    if (hideBelow !== null && entry.depth > hideBelow) continue;
    hideBelow = null;
    visible.push(entry);
    if (entry.isDirectory && !open.has(entry.path)) hideBelow = entry.depth;
  }

  return (
    <>
      <ListBar
        total={files.length}
        query={query}
        onQuery={setQuery}
        arrange={{
          value: arrangement,
          options: [
            { key: 'folder', label: 'Folders', title: 'As the folder is' },
            { key: 'latest', label: 'Latest', title: 'Every file, the last one written first' },
          ],
          onChange: (next) => setArrangement(() => next),
        }}
        right={
          !hideLocal && (
            <button
              type="button"
              disabled={handOff.disabled || opening}
              onClick={openFolder}
              title={handOff.reason ?? `Open ${data.root} in Explorer`}
              className={actionClass}
            >
              Open folder
            </button>
          )
        }
      />
      <div className="px-2 py-2">
        {openError && <p className="px-2 pb-2 text-[11px] text-amber-500/90">{openError}</p>}
        {flat
          ? flat.map((e) => (
              <FileRow
                key={e.path}
                name={e.name}
                title={`${e.path}${e.modifiedAt ? `\nModified ${formatDateTime(e.modifiedAt)}` : ''}`}
                dir={inside(e.path).split('/').slice(0, -1).join('/')}
                facts={[e.modifiedAt && formatDateTimeShort(e.modifiedAt), e.error && 'cannot be read']}
                right={
                  e.sizeBytes !== null && (
                    <span className="shrink-0 text-[11px] text-[var(--text-dim)] tabular-nums">{formatBytes(e.sizeBytes)}</span>
                  )
                }
                active={normalisePath(e.path) === openPath}
                open={{ path: e.path, kind: 'absolute' }}
              />
            ))
          : visible.map((e) =>
              e.isDirectory ? (
                <TreeFolder
                  key={e.path}
                  name={e.name}
                  title={e.error ?? e.path}
                  depth={e.depth}
                  open={open.has(e.path)}
                  onToggle={() => toggle(e.path)}
                  // An unreadable folder says so where its count would be: the
                  // row is still true — something is there — and the number is
                  // the part that is not knowable.
                  right={
                    e.error ? (
                      <span className="text-amber-500/90">cannot be read</span>
                    ) : (
                      e.childCount !== null && (e.childCount === 0 ? 'empty' : e.childCount.toLocaleString())
                    )
                  }
                />
              ) : (
                <TreeFile
                  key={e.path}
                  name={e.name}
                  path={e.path}
                  depth={e.depth}
                  active={normalisePath(e.path) === openPath}
                  right={
                    e.error ? (
                      <span className="text-amber-500/90">cannot be read</span>
                    ) : (
                      e.sizeBytes !== null && formatBytes(e.sizeBytes)
                    )
                  }
                />
              ),
            )}
        {flat?.length === 0 && (asked ? <NoMatch query={asked} /> : <PanelNote>There are only empty folders left in here.</PanelNote>)}
        <PanelNote>
          {/* Never a silent cap: the folder holds more than this. */}
          {data.truncated &&
            `The listing stopped at ${data.entries.length.toLocaleString()} entries, and there is more in the folder than this. `}
          What this session wrote while it worked, in a temp folder that Windows sweeps.
        </PanelNote>
        <p className="truncate-start truncate px-2 text-[11px] text-[var(--text-dim)]/80" title={data.root}>
          {data.root}
        </p>
      </div>
    </>
  );
}

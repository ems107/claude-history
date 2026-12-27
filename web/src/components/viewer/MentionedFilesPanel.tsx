import { useState } from 'react';
import { type FileRef, normalisePath, parseFileRef } from '../../lib/fileRefs.ts';
import { pathMatches, placeLabel, placeOf } from '../../lib/filePlaces.ts';
import { formatBytes, formatDateTime } from '../../lib/format.ts';
import { mentionTerms, type MentionedFiles, type MentionRow } from '../../lib/mentionedFiles.ts';
import { useRemembered, useRememberedSet } from '../../lib/remembered.ts';
import { useFileRefs } from './FileRefContext.ts';
import { FileRow, JumpButton, ListBar, NoMatch, PanelNote, RowsHeading } from './fileRows.tsx';

function MentionRowView({
  sessionId,
  row,
  projectPath,
  active,
  onGoToMessage,
}: {
  sessionId: string;
  row: MentionRow;
  projectPath: string;
  active: boolean;
  /** An anchor, and the words to underline once it is reached. */
  onGoToMessage: (uuid: string, marks: string[]) => void;
}) {
  /**
   * Which naming the next press goes to.
   *
   * The panel is the only thing that knows where they all are — the collector
   * keeps every message that named the file — so it is the only thing that can
   * walk them exactly. Handing the path to the find bar instead was tried and the
   * arithmetic sank it: the bar counts every occurrence in the transcript, so a
   * file named in four answers opened on 168 matches, 143 of them inside tool
   * calls. Four namings are four presses here.
   *
   * Remembered past the row, because on a phone each press closes the panel:
   * kept in it, the walk began again at the first every time and the second was
   * out of reach.
   */
  const [next, setNext] = useRemembered(`mention:${sessionId}:${row.resolved}`, 0);
  // Resolved, and with the line the sentence pointed at: the panel opens where
  // the answer was looking, which a bare path would lose.
  const ref: FileRef = { path: row.resolved, kind: 'absolute', ...(row.line === null ? {} : { line: row.line }) };
  const places = row.messages.length;
  const anchor = row.messages[next % Math.max(places, 1)] ?? null;
  const folder = placeLabel(placeOf(row.exists ? row.resolved : row.path, projectPath));
  return (
    <FileRow
      name={row.name}
      title={[
        row.exists ? row.resolved : `Nothing is at ${row.resolved}`,
        row.ref !== row.resolved && `Written as ${row.ref}`,
        row.sizeBytes !== null && `${formatBytes(row.sizeBytes)}, modified ${formatDateTime(row.modifiedAt)}`,
      ]
        .filter(Boolean)
        .join('\n')}
      marks={row.line !== null && <span className="shrink-0 text-[11px] text-[var(--text-dim)]">:{row.line}</span>}
      // The folder it is in — except for a partial path that finds nothing,
      // which says what the answer wrote: the folder there would be one made up
      // by resolving a path nobody meant literally.
      dir={row.exists || parseFileRef(row.ref)?.kind === 'absolute' ? folder : row.ref === row.name ? undefined : row.ref}
      facts={[
        // PLACES, not namings: four occurrences in one paragraph are one place to go.
        places > 1 && `in ${String(places)} messages`,
        // Context, never a reason to hide the row: a file the answers keep
        // pointing at is usually one the session also worked on.
        row.alsoIn && `also ${row.alsoIn}`,
      ]}
      dim={!row.exists}
      active={active}
      open={ref}
      action={
        <JumpButton
          onJump={
            anchor
              ? () => {
                  onGoToMessage(anchor, mentionTerms(row));
                  // Wraps, so the fourth press of four goes back to the first
                  // rather than greying out: this is a ring, not a queue.
                  setNext((n) => (n + 1) % places);
                }
              : null
          }
          title={
            anchor
              ? places > 1
                ? `Go to message ${String(next + 1)} of the ${String(places)} that name it, underlined — press again for the next`
                : 'Go to where it was named, underlined in the message'
              : 'Nothing in this transcript anchors it'
          }
        >
          {/* The label is a promise about the press, so it names the
              DESTINATION, out of the count the row's own second line gives. */}
          {places > 1 ? `↑ ${String(next + 1)}/${String(places)}` : '↑ mention'}
        </JumpButton>
      }
    />
  );
}

/**
 * The files the conversation only TALKED about.
 *
 * The weakest of the file questions by nature: a delivery and an edit are things
 * that HAPPENED to a file, while a mention is a sentence, and a path in prose is
 * written for a person — a partial one, a placeholder, a file since moved. So
 * the rows come in two groups, the ones that lead somewhere and then the ones
 * that do not. The second is never hidden, because the reader can see those
 * paths in the messages; it is a heading rather than a mark on each of them,
 * because in most sessions it is most of the rows.
 *
 * Presentational on purpose. `collectMentionedFiles` and `filterMentions` are
 * pure and live in `lib/mentionedFiles.ts`; the page owns the request, because
 * the rail's count is the FILTERED count and only the server can produce it.
 */
export function MentionedFilesPanel({
  sessionId,
  data,
  pending,
  error,
  openPath,
  onGoToMessage,
}: {
  sessionId: string;
  data: MentionedFiles | null;
  pending: boolean;
  error: string | null;
  /** The one in the column, as `normalisePath` spells it. */
  openPath: string | null;
  onGoToMessage: (uuid: string, marks: string[]) => void;
}) {
  const projectPath = useFileRefs()?.projectPath ?? '';
  const [query, setQuery] = useState('');
  const [shut, toggle] = useRememberedSet(`mentioned:${sessionId}`);
  const asked = query.trim();
  const rows = (data?.rows ?? []).filter((r) => !asked || pathMatches(`${r.resolved} ${r.ref}`, asked));
  const groups = [
    { key: 'there', title: 'On disk', note: undefined, rows: rows.filter((r) => r.exists) },
    {
      key: 'missing',
      title: 'Not found',
      note: 'A path in an answer is written for a person: these are partial, a placeholder, or a file that has moved or gone since.',
      rows: rows.filter((r) => !r.exists),
    },
  ].filter((g) => g.rows.length > 0);
  const dropped = data
    ? [
        data.dropped.folder > 0
          ? `${String(data.dropped.folder)} more named a folder, and this is a list of files.`
          : null,
        data.unchecked > 0 ? `${String(data.unchecked)} more were past the limit and were never checked.` : null,
      ].filter(Boolean)
    : [];

  return (
    <>
      <ListBar total={data?.rows.length ?? 0} query={query} onQuery={setQuery} />
      <div className="px-2 py-2">
        {error && <p className="px-2 pb-2 text-[11px] text-red-400">Could not read the disk: {error}</p>}
        {pending && <p className="px-2 py-1 text-xs text-[var(--text-dim)]">Asking the disk…</p>}
        {groups.map((g) => {
          const open = !shut.has(g.key);
          return (
            <div key={g.key}>
              <RowsHeading title={g.title} count={g.rows.length} note={g.note} open={open} onToggle={() => toggle(g.key)} />
              {open &&
                g.rows.map((row) => (
                  <MentionRowView
                    key={row.resolved}
                    sessionId={sessionId}
                    row={row}
                    projectPath={projectPath}
                    active={normalisePath(row.resolved) === openPath}
                    onGoToMessage={onGoToMessage}
                  />
                ))}
            </div>
          );
        })}
        {asked && data && rows.length === 0 && <NoMatch query={asked} />}
        {data && data.rows.length === 0 && (
          <p className="px-2 py-1 text-xs text-[var(--text-dim)]">
            {/* The only way to be here: the button exists because candidates were
                found, a candidate that resolves to nothing is still a row, and a
                folder is the one thing dropped — so an empty list means every path
                the answers named was a directory. Saying that beats "nothing was
                named", which would be false in the one case that can read it. */}
            Nothing to show: every path this session’s answers named is a folder.
          </p>
        )}
        <PanelNote>
          Paths its own answers named, as a link or in backticks. ↑ goes to the sentence, with the path underlined in it.{' '}
          {data && data.rows.length > 0 && dropped.join(' ')}
        </PanelNote>
      </div>
    </>
  );
}

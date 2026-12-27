import type { FileChange, ToolDiff } from '@claude-history/shared';
import { normalisePath } from './fileRefs.ts';
import { type FilePlace, PLACE_ORDER, placeOf, type PlaceKind } from './filePlaces.ts';
import { fileOfDiff } from './toolDiff.ts';

/**
 * Which file's changes are open in the column. Beside `file`, `revfile`,
 * `request` and `agent`, and never with one of them: it is the same slot.
 */
export const CHANGED_FILE_PARAM = 'chg';

export interface LineTally {
  additions: number;
  deletions: number;
  /** Whether any line was counted at all: with no diff kept there is no `+0 −0` to claim. */
  counted: boolean;
}

export interface ChangedFileRow {
  change: FileChange;
  key: string;
  place: FilePlace;
  /** Added up over every change, so a line written and then rewritten counts twice. */
  tally: LineTally;
  created: boolean;
  /** The LAST thing that happened to it: a file deleted and written again is there. */
  deleted: boolean;
  first: string | null;
  last: string | null;
}

/**
 * Whether a change made the file. A Bash entry says so itself; a Write says it on
 * its call, by having a line count in the place of a patch.
 */
export function creates(edit: FileChange['edits'][number], diff: ToolDiff | undefined): boolean {
  return edit.created || (diff?.newFileLines ?? null) !== null;
}

/** The lines one change added and removed, off the diff its call recorded. */
export function tallyOf(edit: FileChange['edits'][number], path: string, diffs: Map<string, ToolDiff>): LineTally {
  const diff = edit.toolUseId ? diffs.get(edit.toolUseId) : undefined;
  if (!diff) return { additions: 0, deletions: 0, counted: false };
  // A created file is counted by its line count, drawn or not (`diffTally`'s rule).
  if (diff.newFileLines !== null) return { additions: diff.newFileLines, deletions: 0, counted: true };
  const file = fileOfDiff(diff, path);
  let additions = 0;
  let deletions = 0;
  for (const h of file?.hunks ?? []) {
    for (const l of h.lines) {
      if (l[0] === '+') additions++;
      else if (l[0] === '-') deletions++;
    }
  }
  return { additions, deletions, counted: !!file && file.hunks.length > 0 };
}

export function addTallies(all: LineTally[]): LineTally {
  return all.reduce(
    (sum, t) => ({
      additions: sum.additions + t.additions,
      deletions: sum.deletions + t.deletions,
      counted: sum.counted || t.counted,
    }),
    { additions: 0, deletions: 0, counted: false },
  );
}

export function changedRows(changes: FileChange[], diffs: Map<string, ToolDiff>, projectPath: string): ChangedFileRow[] {
  return changes.map((change) => ({
    change,
    key: normalisePath(change.path),
    place: placeOf(change.path, projectPath),
    tally: addTallies(change.edits.map((e) => tallyOf(e, change.path, diffs))),
    created: !!change.edits[0] && creates(change.edits[0], diffs.get(change.edits[0].toolUseId ?? '')),
    deleted: change.edits.at(-1)?.deleted ?? false,
    first: change.edits[0]?.timestamp ?? null,
    last: change.edits.at(-1)?.timestamp ?? null,
  }));
}

/** Three questions, three orders: where it is, what is new, where the work went. */
export type ChangedOrder = 'folder' | 'latest' | 'largest';

const byName = (a: ChangedFileRow, b: ChangedFileRow) =>
  a.place.dir.localeCompare(b.place.dir) || a.place.name.localeCompare(b.place.name);

const COMPARE: Record<ChangedOrder, (a: ChangedFileRow, b: ChangedFileRow) => number> = {
  folder: byName,
  latest: (a, b) => (b.last ?? '').localeCompare(a.last ?? '') || byName(a, b),
  largest: (a, b) =>
    b.tally.additions + b.tally.deletions - (a.tally.additions + a.tally.deletions) ||
    b.change.edits.length - a.change.edits.length ||
    byName(a, b),
};

/** The rows of each place that has any, sorted, in the order the places are read. */
export function changedSections(
  rows: ChangedFileRow[],
  order: ChangedOrder,
): { kind: PlaceKind; rows: ChangedFileRow[] }[] {
  return PLACE_ORDER.map((kind) => ({
    kind,
    rows: rows.filter((r) => r.place.kind === kind).sort(COMPARE[order]),
  })).filter((s) => s.rows.length > 0);
}

/** A sorted section cut where the folder changes. */
export function byFolder(rows: ChangedFileRow[]): { dir: string; rows: ChangedFileRow[] }[] {
  const out: { dir: string; rows: ChangedFileRow[] }[] = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (last && last.dir === row.place.dir) last.rows.push(row);
    else out.push({ dir: row.place.dir, rows: [row] });
  }
  return out;
}

/**
 * Whether an instruction file still says what a session was given, and what to
 * set against what when it does not.
 *
 * Shared because two things ask: the server, for the state it puts on the row,
 * and the panel, for the diff. Claude is not given the file as it is on disk —
 * its frontmatter and some of its comments are kept from it, and a long memory
 * index is cut short (AI_TRANSCRIPTS.md, "What a session was given").
 */

/** Outer blanks and line endings, which no reader would call a change. */
function comparable(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
}

const FRONTMATTER = /^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/;

/** What Claude Code writes under a memory index it cut short, in place of the rest. */
const CUT_SHORT = /\n+> WARNING: MEMORY\.md is [^\n]*$/;

/** Spacing aside: what is left of each line, every one of them ended, and no blank ones. */
function squeeze(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ''))
    .filter((line) => line !== '')
    .map((line) => `${line}\n`)
    .join('');
}

/**
 * Whether taking whole comments out of `disk` can leave `given` — or, with
 * `cut`, something that starts with it.
 *
 * Asked instead of working out WHICH comments Claude Code takes out: that
 * depends on where Markdown puts each one, and any reading of it but the CLI's
 * own calls some untouched file changed. Every comment is tried both ways, left
 * in first, and a pair of places already tried is not tried again.
 */
function isLessComments(disk: string, given: string, cut: boolean): boolean {
  const tried = new Set<string>();
  const pending: Array<[number, number]> = [[0, 0]];
  for (let next = pending.pop(); next; next = pending.pop()) {
    let [i, j] = next;
    for (;;) {
      if (j === given.length && (cut || i === disk.length)) return true;
      if (disk.startsWith('<!--', i)) {
        const place = `${i}:${j}`;
        if (tried.has(place)) break;
        tried.add(place);
        const end = disk.indexOf('-->', i + 4);
        if (end >= 0) {
          // Alone on its line, it takes the line with it.
          const lineStart = j === 0 || given[j - 1] === '\n';
          pending.push([end + 3 + (lineStart && disk[end + 3] === '\n' ? 1 : 0), j]);
        }
      }
      if (i === disk.length || disk[i] !== given[j]) break;
      i++;
      j++;
    }
  }
  return false;
}

/**
 * The two texts to compare, or null when the file still says it. Neither an edit
 * to its spacing nor a comment put in or taken out where Claude saw none counts.
 * `cut` says Claude was given only the start of the file, and `after` is all of it.
 */
export function sinceLoaded(text: string, disk: string): { before: string; after: string; cut: boolean } | null {
  const before = comparable(text);
  const after = comparable(disk).replace(FRONTMATTER, (front) => (before.startsWith(front.trim()) ? front : ''));
  const warning = CUT_SHORT.exec(before)?.[0] ?? null;
  const cut = warning !== null;
  let given = squeeze(warning === null ? before : before.slice(0, -warning.length));
  // Cut inside a line only when that one line is over the limit by itself.
  if (warning !== null && /first \d+ characters of line/.test(warning)) given = given.slice(0, -1);
  return isLessComments(squeeze(after), given, cut) ? null : { before, after, cut };
}

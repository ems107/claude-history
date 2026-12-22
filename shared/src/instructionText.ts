/**
 * Whether an instruction file still says what a session was given, and what to
 * set against what when it does not.
 *
 * Shared because two things ask: the server, for the state it puts on the row,
 * and the panel, for the diff. What Claude is given is not the file as it is on
 * disk, so both have to undo the same differences (AI_TRANSCRIPTS.md, "What a
 * session was given").
 */

/** Outer blanks and line endings, which no reader would call a change. */
function comparable(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
}

const FRONTMATTER = /^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/;
const COMMENT = /<!--[\s\S]*?-->/g;
/** Stands where a comment was: no text file holds one. */
const HOLE = '\0';

/** The blank lines around what was taken out, down to one. */
const closeGaps = (text: string): string => text.replace(/\n(?:[ \t]*\n){2,}/g, '\n\n').trim();

/**
 * The file as Claude would have been given it: without its frontmatter, and
 * without the HTML comments Claude Code keeps from the model.
 *
 * Which comments those are depends on where Markdown puts each one — inside a
 * line, a list, a code block — so it is not worked out here: the ones it left in
 * are there to be read in what was given, and the rest are the ones it took out.
 */
function asGiven(disk: string, given: string): string {
  const kept = new Set(given.match(COMMENT));
  return disk
    .replace(FRONTMATTER, (front) => (given.startsWith(front.trim()) ? front : ''))
    .replace(COMMENT, (comment) => (kept.has(comment) ? comment : HOLE))
    .split('\n')
    .filter((line) => !line.includes(HOLE) || line.replaceAll(HOLE, '').trim() !== '')
    .join('\n')
    .replaceAll(HOLE, '');
}

/**
 * What a reader would call the text: no comments, no blank lines. Taking a
 * comment out can take the blank line after it too, and one that is there twice
 * can have been left in once, so neither says that anybody edited anything.
 */
const wording = (text: string): string =>
  text
    .replace(COMMENT, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '')
    .join('\n');

/** What Claude Code writes under a memory index it cut short, in place of the rest. */
const CUT_SHORT = /\n+> WARNING: MEMORY\.md is [^\n]*$/;

/**
 * The two texts to compare, or null when nothing changed. `raw` is the file as
 * it was read, which the transcript keeps for some of those it altered.
 */
export function sinceLoaded(text: string, raw: string | null, disk: string): { before: string; after: string } | null {
  if (raw !== null) {
    const before = comparable(raw);
    const after = comparable(disk);
    return before === after ? null : { before, after };
  }
  const given = comparable(text);
  const now = comparable(disk);
  if (given === now) return null;
  const whole = given.replace(CUT_SHORT, '');
  const before = closeGaps(whole);
  let after = closeGaps(asGiven(now, given));
  // Only the part Claude was given can have changed for it.
  if (whole !== given) after = after.split('\n').slice(0, before.split('\n').length).join('\n').trim();
  const seen: string[] = before.match(COMMENT) ?? [];
  return wording(before) === wording(after) && seen.every((comment) => now.includes(comment)) ? null : { before, after };
}

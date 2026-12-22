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

/**
 * A file without the parts Claude Code keeps from the model: its frontmatter,
 * and every HTML comment that starts a line of its own, with the blank lines
 * after it. One inside a line or inside a code block stays, as it does there.
 */
function asGiven(text: string): string {
  const lines = comparable(text)
    .replace(/^---\n(?:[\s\S]*?\n)?---(?:\n|$)/, '')
    .split('\n');
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
      out.push(line);
      continue;
    }
    if (mark) fence = mark;
    if (!/^ {0,3}<!--/.test(line)) {
      out.push(line);
      continue;
    }
    let end = i;
    while (end < lines.length && !lines[end].includes('-->')) end++;
    // Never closed: it is not a comment, and what follows is not part of one.
    if (end === lines.length) {
      out.push(line);
      continue;
    }
    const after = lines[end].slice(lines[end].indexOf('-->') + 3);
    if (after.trim() !== '') out.push(after);
    while (end + 1 < lines.length && lines[end + 1].trim() === '') end++;
    i = end;
  }
  return out.join('\n').trim();
}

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
  if (given === comparable(disk)) return null;
  const before = given.replace(CUT_SHORT, '');
  let after = asGiven(disk);
  if (before !== given) {
    // Only the part Claude was given can have changed for it.
    if (after.startsWith(before)) return null;
    after = after.split('\n').slice(0, before.split('\n').length).join('\n');
  }
  return before === after ? null : { before, after };
}

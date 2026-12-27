/**
 * Source text as one row per line, the shape everything that can WRAP needs.
 *
 * A gutter in a column of its own is lined up with the code by arithmetic — so
 * many pixels a line — and the first line to wrap puts every number under it
 * against the wrong code. In a row, a number is beside its line however tall the
 * line gets.
 *
 * What wraps comes back under the code and not under the margin, and that is done
 * with an indent (`.code-line` in `styles.css`) and not by giving the leading
 * blanks a box beside it: two boxes are two lines to whoever copies them.
 */

/** The blanks a line starts with, and how many columns they are drawn as. */
export const TAB_WIDTH = 4;

export function leadOf(text: string): { lead: string; columns: number } {
  const lead = /^[ \t]*/.exec(text)?.[0] ?? '';
  let columns = 0;
  for (const c of lead) columns += c === '\t' ? TAB_WIDTH - (columns % TAB_WIDTH) : 1;
  return { lead, columns };
}

/** As much of a line's markup as can hold its bullet and the tags around it. */
const HANG_WITHIN = 160;

/**
 * How far a line's own second row steps in: past the bullet, for a list item.
 * Prose is what wraps most, and a bullet is what a reader finds the next item by.
 */
export function hangOf(rest: string): number {
  return /^(?:[-*+]|\d{1,3}[.)]) /.exec(rest)?.[0].length ?? 0;
}

/** What `.code-line` indents by, or nothing for a line that starts at the margin. */
export function lineIndent(columns: number, hang: number): { '--lead': number; '--hang': number } | null {
  return columns > 0 || hang > 0 ? { '--lead': columns, '--hang': hang } : null;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
export const escapeHtml = (text: string): string => text.replace(/[&<>]/g, (c) => ESCAPES[c]);

/**
 * Highlighted markup cut at its newlines, every piece balanced.
 *
 * A token can run over several lines — a block comment, a template literal — so
 * cutting the string leaves an opening tag in one piece and its closing one three
 * pieces later. Whatever is open at a newline is closed there and opened again on
 * the next line, which draws the same and stands on its own.
 */
export function splitMarkup(html: string): string[] {
  const out: string[] = [];
  const open: string[] = [];
  let line = '';
  let from = 0;
  for (const m of html.matchAll(/<\/?span[^>]*>|\n/g)) {
    line += html.slice(from, m.index);
    from = m.index + m[0].length;
    if (m[0] === '\n') {
      out.push(line + '</span>'.repeat(open.length));
      line = open.join('');
      continue;
    }
    line += m[0];
    if (m[0][1] === '/') open.pop();
    else open.push(m[0]);
  }
  out.push(line + html.slice(from) + '</span>'.repeat(open.length));
  return out;
}

/**
 * The rows themselves, as markup: `styles.css` draws them (`.code-rows`).
 *
 * One string and not one element per line, because a file runs to tens of
 * thousands of them. The number is an attribute, never text, and every line
 * keeps its newline: a remark on a passage is two offsets into this box's text,
 * and that text has to go on being the file.
 */
export function codeRows(markup: string[], target: number | null, targetEnd: number | null): string {
  let out = '';
  for (let i = 0; i < markup.length; i++) {
    const n = i + 1;
    // The blanks may be inside the tokens that open the line, and look the same
    // outside them.
    const m = /^((?:<span[^>]*>)*)([ \t]+)/.exec(markup[i]);
    const lead = m?.[2] ?? '';
    const rest = m ? m[1] + markup[i].slice(m[0].length) : markup[i];
    // Asked of the words: a bullet is a token of its own in highlighted markdown.
    const style = lineIndent(leadOf(lead).columns, hangOf(rest.slice(0, HANG_WITHIN).replace(/<[^>]*>/g, '')));
    const marked = target !== null && n >= target && n <= (targetEnd ?? target);
    out += `<div data-n="${String(n)}"${marked ? ' data-target' : ''}><code class="code-line"${
      style ? ` style="--lead:${String(style['--lead'])};--hang:${String(style['--hang'])}"` : ''
    }>${lead && `<b>${lead}</b>`}${rest}${i < markup.length - 1 ? '\n' : ''}</code></div>`;
  }
  return out;
}

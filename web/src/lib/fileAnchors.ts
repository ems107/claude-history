import { rangeOf, renderedText } from './anchors.ts';

/**
 * Where a remark on a FILE points, and — as much to the point — what it does
 * not do when the answer is nothing.
 *
 * `resolveAnchor` (`planAnchors.ts`) re-finds a moved passage by its own words,
 * and is right to: a plan is frozen in an append-only transcript line, so a
 * quote that has shifted has shifted because this app's markdown rendering
 * changed under it, and the words are still the same words in the same
 * document.
 *
 * A file is not that. It is read from disk on every open, it is being edited by
 * the very session whose panel this is, and `return null;` occurs in it forty
 * times. Re-finding a quote in a rewritten file would paint a remark over a
 * passage nobody pointed at — which is worse than not painting it, because it
 * is wrong instead of merely missing.
 *
 * So the offsets are believed only where the words at them are still the ones
 * quoted, and otherwise the passage goes unpainted. Either way the remark is
 * untouched: it was frozen the moment it was written, and what it says — the
 * path, the lines, the quote, the note — is what gets copied out.
 *
 * The second try is for remarks from when a file nobody coloured was drawn with
 * its CRLFs: their offsets count a character more for every line before them.
 */
export function resolveFileAnchor(
  root: HTMLElement,
  comment: { start: number; end: number; quote: string },
): Range | null {
  if (comment.start < 0 || comment.end <= comment.start) return null;
  const quoted = (range: Range | null) =>
    // Only its beginning: what is stored is cut to a length.
    range && range.toString().replaceAll('\r', '').trim().startsWith(comment.quote.replaceAll('\r', '').trim()) ? range : null;
  const there = quoted(rangeOf(root, comment.start, comment.end));
  if (there) return there;
  const text = renderedText(root);
  return quoted(rangeOf(root, withoutReturns(text, comment.start), withoutReturns(text, comment.end)));
}

/** An offset that counted every newline as two characters, in a text where it is one. */
function withoutReturns(text: string, offset: number): number {
  let counted = 0;
  let i = 0;
  while (i < text.length && counted < offset) counted += text[i++] === '\n' ? 2 : 1;
  return i;
}

/**
 * The 1-based line an offset falls on, counted in the file's own text.
 *
 * Off the TEXT and not off the DOM, which it can be because the viewer's code
 * column renders either hljs's markup — which adds no characters, only tags —
 * or the text in a single node. So an offset into the rendered text is an
 * offset into the file, and the line is however many newlines precede it.
 */
export function lineAt(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) if (text[i] === '\n') line++;
  return line;
}

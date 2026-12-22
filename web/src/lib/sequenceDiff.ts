export interface SequenceStep {
  /** In both, only in the first, only in the second. */
  kind: ' ' | '-' | '+';
  text: string;
}

/**
 * Two lists of tokens as one walk: what both share, in order, and what each side
 * has between. A removal goes before the addition that replaces it.
 *
 * The one longest-common-subsequence here — lines for a diff nobody recorded
 * (`lineDiff`), words for the marks inside a changed line (`wordDiff`), which
 * are drawn on top of each other and may not disagree. Quadratic, so each caller
 * sets the cap that suits it.
 */
export function sequenceDiff(a: readonly string[], b: readonly string[]): SequenceStep[] {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const out: SequenceStep[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ kind: ' ', text: a[i++] });
      j++;
    } else if (j >= b.length || (i < a.length && table[(i + 1) * width + j] >= table[i * width + j + 1])) {
      out.push({ kind: '-', text: a[i++] });
    } else {
      out.push({ kind: '+', text: b[j++] });
    }
  }
  return out;
}

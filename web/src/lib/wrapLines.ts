import { useCallback, useState } from 'react';

/**
 * Whether code is broken to fit the column it is read in, or scrolls sideways.
 *
 * One answer for every column beside the conversation — what changed in a file,
 * the file itself, a branch's diff — because it is about how somebody reads and
 * not about what: they are one tab away from each other. On unless it was turned
 * off, since half of what a session changes is prose, and a paragraph is one
 * line there.
 */
const KEY = 'wrapLines';

export function useWrapLines(): [boolean, () => void] {
  const [wrap, setWrap] = useState(() => localStorage.getItem(KEY) !== '0');
  const toggle = useCallback(() => {
    const next = !wrap;
    localStorage.setItem(KEY, next ? '1' : '0');
    setWrap(next);
  }, [wrap]);
  return [wrap, toggle];
}

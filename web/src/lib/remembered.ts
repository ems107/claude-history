import { useCallback, useState } from 'react';

/**
 * State that outlives the component drawing it, for as long as the page does.
 *
 * A panel unmounts the moment another one is opened from the rail, and a tree
 * somebody has walked four folders into would come back shut. In memory and not
 * in `localStorage`: which folders were open is a place in what you are doing,
 * not a preference.
 *
 * `key` is read once, as `useState`'s own argument is: whoever draws the
 * component keys it on whatever `key` is made of.
 */
const kept = new Map<string, unknown>();

export function useRemembered<T>(key: string, initial: T): [T, (next: (prev: T) => T) => void] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const update = useCallback(
    (next: (prev: T) => T) => {
      setValue((prev) => {
        const v = next(prev);
        kept.set(key, v);
        return v;
      });
    },
    [key],
  );
  return [value, update];
}

/** The same for a set of open things, which is most of what is worth keeping. */
export function useRememberedSet(key: string): [ReadonlySet<string>, (item: string) => void] {
  const [open, setOpen] = useRemembered<ReadonlySet<string>>(key, new Set<string>());
  const toggle = useCallback(
    (item: string) =>
      setOpen((prev) => {
        const next = new Set(prev);
        if (!next.delete(item)) next.add(item);
        return next;
      }),
    [setOpen],
  );
  return [open, toggle];
}

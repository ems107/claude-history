import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { FilePlace } from '../../lib/filePlaces.ts';
import { placeLabel } from '../../lib/filePlaces.ts';
import { toggleClass } from '../controlClass.ts';
import { Facts, FileKindIcon, FileName, Segmented } from './fileRows.tsx';

/**
 * What the columns that show a file are made of: the file itself, what the
 * session changed in it, and its part of a branch review. They take each other's
 * place in one slot, so the name, the ways between them and the ✕ may not move
 * when they do.
 */

export function ColumnHeader({
  place,
  title,
  marks,
  facts = [],
  right,
  onClose,
}: {
  place: FilePlace;
  /** The whole path. */
  title: string;
  marks?: ReactNode;
  facts?: ReactNode[];
  right?: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-b border-[var(--border)] px-4 py-2 max-md:px-3">
      <FileKindIcon name={place.name} />
      <span className="min-w-0 flex-1" title={title}>
        <span className="flex min-w-0 items-baseline">
          <FileName name={place.name} />
          {marks}
        </span>
        {/* Clipped, and not only the folder in it: at the narrowest a column goes
            the rest of the line reached the buttons. */}
        <span className="block overflow-hidden">
          <Facts dir={placeLabel(place)} facts={facts} />
        </span>
      </span>
      {right}
      <button
        type="button"
        onClick={onClose}
        title="Close (Esc)"
        aria-label="Close"
        className="shrink-0 cursor-pointer rounded px-2 py-0.5 text-[var(--text-dim)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] max-md:min-h-10 max-md:px-3 max-md:text-lg"
      >
        ✕
      </button>
    </div>
  );
}

/** The row under it: how this is being looked at. */
export function ColumnBar({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--border)] px-4 py-1.5 text-[11px] text-[var(--text-dim)] max-md:gap-x-2 max-md:px-3">
      {children}
    </div>
  );
}

/**
 * The two sides of a file the session changed. Tabs and not a button on one of
 * them: opening the file from its changes used to leave no way back to them but
 * finding the row in the list again.
 */
export function FileTabs({
  view,
  changes,
  onShow,
}: {
  view: 'changes' | 'file';
  changes: number;
  onShow: (view: 'changes' | 'file') => void;
}) {
  return (
    <Segmented
      value={view}
      onChange={(next) => {
        if (next !== view) onShow(next);
      }}
      options={[
        {
          key: 'changes',
          label: (
            <>
              Changes <span className="tabular-nums opacity-70">{changes}</span>
            </>
          ),
          title: 'What this session changed in it, in order',
        },
        { key: 'file', label: 'File', title: 'The file as it is on disk now, at the change you were reading' },
      ]}
    />
  );
}

/** How long something is held in place, in frames. */
const SETTLE_FRAMES = 12;

/**
 * Scrolls `box` until `el` is `y` pixels from its top, and keeps it there for a
 * moment. What is off the screen has only a guessed height until it is drawn
 * (`content-visibility`), so the place moves as the scroll arrives at it. What
 * `el` is in is drawn for as long as it is held: skipped, it would have no place
 * to be put at, and the scroll that followed would leave it behind for good.
 *
 * Returns how to let go of it early.
 */
export function holdAt(box: HTMLElement, el: Element, y: number, done?: () => void): () => void {
  const block = el.closest<HTMLElement>('[data-file-change], [data-n]');
  const release = () => block?.style.removeProperty('content-visibility');
  block?.style.setProperty('content-visibility', 'visible');
  let held = true;
  let frames = 0;
  const align = () => {
    if (!held) return;
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - y;
    if (++frames < SETTLE_FRAMES) {
      requestAnimationFrame(align);
      return;
    }
    release();
    done?.();
  };
  align();
  return () => {
    if (held) release();
    held = false;
  };
}

/** A line of code, in whichever of the two ways it is drawn. */
const LINE = '[data-line-index], [data-n]';
/** How far down to look for one: past a "88 unchanged lines", or a change that has none. */
const LOOK_WITHIN = 160;

/**
 * The line being read, which is the first one clear of a header that stays in
 * view (`data-stays`), and how far down it is. A tall one may have started under
 * that header, and is said to be at its foot: shorter, it would be gone.
 */
function lineAtTop(box: HTMLElement): { line: Element; y: number } | null {
  const { left, top } = box.getBoundingClientRect();
  const at = (y: number) => document.elementFromPoint(left + 24, top + y);
  const header = at(2)?.closest('[data-stays]');
  const clear = header ? header.getBoundingClientRect().bottom - top : 0;
  for (let y = clear + 2; y < clear + LOOK_WITHIN; y += 9) {
    const line = at(y)?.closest(LINE);
    if (line && box.contains(line)) return { line, y: Math.max(line.getBoundingClientRect().top - top, clear) };
  }
  return null;
}

/**
 * Lines that wrap are taller, all of them above included, so the same scroll is
 * another place entirely. What is held is the line being read.
 */
function holdingLine(box: HTMLElement | null, change: () => void): void {
  const at = box && lineAtTop(box);
  if (!at) {
    change();
    return;
  }
  flushSync(change);
  holdAt(box, at.line, at.y);
}

export function WrapButton({
  wrap,
  onToggle,
  scroller,
}: {
  wrap: boolean;
  onToggle: () => void;
  scroller: RefObject<HTMLElement | null>;
}) {
  return (
    <button
      type="button"
      onClick={() => holdingLine(scroller.current, onToggle)}
      aria-pressed={wrap}
      title={wrap ? 'Lines are broken to fit — press to scroll sideways instead' : 'Break long lines to fit the column'}
      className={`${toggleClass(wrap)} ml-auto shrink-0`}
    >
      Wrap
    </button>
  );
}

/**
 * Where a reader is in a run of things: which one, and the line of it at the top.
 * A line before a distance, because by the time they come back the column may be
 * another width, or no longer wrap, and every height in it with that. The
 * distance is for where there is no line of it at the top: a change drawn as the
 * plain strings of its call, or the last of one with the next already in view.
 */
export interface StopPlace {
  index: number;
  /** How far past its start the top of the column is. */
  offset: number;
  line: { selector: string; y: number } | null;
}

/**
 * Walking a scroller from one thing in it to the next.
 *
 * Which one is current is read off the scroll, so the wheel and the buttons
 * agree. Two exceptions, both at the foot: the last ones may not have enough
 * under them to reach the top, so a jump says where it went until the reader
 * scrolls again, and the very end is always the last.
 */
export function useStops(
  scroller: RefObject<HTMLElement | null>,
  selector: string,
  count: number,
  from: StopPlace | null = null,
): { at: number; go: (index: number, place?: StopPlace) => void; place: () => StopPlace } {
  const [at, setAt] = useState(from?.index ?? 0);
  /** Lets go of the jump that is still settling, if there is one. */
  const jumping = useRef<(() => void) | null>(null);
  const stops = useCallback(() => [...(scroller.current?.querySelectorAll<HTMLElement>(selector) ?? [])], [scroller, selector]);

  const go = useCallback(
    (index: number, place?: StopPlace) => {
      const box = scroller.current;
      const stop = stops()[index];
      if (!box || !stop) return;
      setAt(index);
      jumping.current?.();
      const line = place?.line && stop.querySelector(place.line.selector);
      jumping.current = holdAt(box, line ?? stop, line && place?.line ? place.line.y : -(place?.offset ?? 0), () => {
        jumping.current = null;
      });
    },
    [scroller, stops],
  );

  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const onScroll = () => {
      if (jumping.current) return;
      const top = box.getBoundingClientRect().top + 1;
      const all = stops();
      const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 1 && box.scrollTop > 0;
      let current = end ? all.length - 1 : 0;
      if (!end) while (current + 1 < all.length && all[current + 1].getBoundingClientRect().top <= top) current++;
      setAt(current);
    };
    // A hand on it ends a jump that is still settling.
    const onHand = () => {
      jumping.current?.();
      jumping.current = null;
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    box.addEventListener('wheel', onHand, { passive: true });
    box.addEventListener('pointerdown', onHand, { passive: true });
    return () => {
      box.removeEventListener('scroll', onScroll);
      box.removeEventListener('wheel', onHand);
      box.removeEventListener('pointerdown', onHand);
    };
  }, [scroller, stops, count]);

  useEffect(() => {
    if (from) go(from.index, from);
  }, []);

  const place = useCallback((): StopPlace => {
    const box = scroller.current;
    const stop = stops()[at];
    if (!box || !stop) return { index: at, offset: 0, line: null };
    const offset = box.getBoundingClientRect().top - stop.getBoundingClientRect().top;
    const top = lineAtTop(box);
    if (!(top?.line instanceof HTMLElement) || !stop.contains(top.line)) return { index: at, offset, line: null };
    const { hunkIndex, lineIndex } = top.line.dataset;
    return {
      index: at,
      offset,
      line: { selector: `[data-hunk-index="${String(hunkIndex)}"][data-line-index="${String(lineIndex)}"]`, y: top.y },
    };
  }, [at, scroller, stops]);

  return { at, go, place };
}

export function StepNav({ at, count, what, onGo }: { at: number; count: number; what: string; onGo: (index: number) => void }) {
  if (count < 2) return null;
  const step =
    'inline-flex cursor-pointer items-center justify-center rounded border border-[var(--border)] px-2 py-0.5 text-xs hover:border-[var(--text-dim)] hover:text-[var(--text)] disabled:cursor-default disabled:opacity-40 max-md:size-10 max-md:p-0 max-md:text-base';
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <button type="button" disabled={at <= 0} onClick={() => onGo(at - 1)} title={`Previous ${what}`} aria-label={`Previous ${what}`} className={step}>
        ‹
      </button>
      <span className="min-w-10 text-center tabular-nums">
        {at + 1}/{count}
      </span>
      <button type="button" disabled={at >= count - 1} onClick={() => onGo(at + 1)} title={`Next ${what}`} aria-label={`Next ${what}`} className={step}>
        ›
      </button>
    </span>
  );
}

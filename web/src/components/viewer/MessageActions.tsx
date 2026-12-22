import type { ContentBlock, MessageItem } from '@claude-history/shared';
import { type ReactNode, type RefObject, useState } from 'react';
import { copyPlain, copyRich, renderedCopy } from '../../lib/clipboard.ts';
import { blocksMarkdown, type ExportOptions } from '../../lib/exportMarkdown.ts';
import { useMessageLink } from './MessageLinkContext.ts';
import { useStars } from './StarContext.ts';

/**
 * What a copy takes: the bubble's own content. Tool runs live outside it (and
 * would drop megabytes of JSON on the clipboard), the images are already
 * megabytes of base64, and the system rows are not part of any message.
 * Thinking rides along because the caller only passes the blocks it actually
 * rendered — if it is on screen it gets copied.
 */
const COPY_OPTS: ExportOptions = {
  includeTools: false,
  includeThinking: true,
  includeSystem: false,
  includeImages: false,
};

/** How long a copy button says it copied — the plan panel's borrows it. */
export const FLASH_MS = 1500;

// `hidden`, not `opacity-0`: invisible buttons still take their width, and
// here that left a permanent gap in the header. It sits on each button rather
// than on the row, because the star stays visible once it is set.
// `max-md:inline-block` because Tailwind v4 compiles `hover:` inside
// `@media (hover: hover)`: on a phone `group-hover/bubble` never fires, so
// these were not merely hard to find, they were `display: none` for good —
// and they are the only way to copy a message. Drawn always there instead, at
// a size a thumb can hit.
const COPY_BUTTON =
  'hidden shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-normal tracking-normal text-[var(--text-dim)] normal-case group-hover/bubble:inline-block hover:bg-[var(--bg-hover)] hover:text-[var(--text)] max-md:inline-block max-md:px-2 max-md:py-1 max-md:text-xs';

/**
 * The copy buttons, the link and the star on a message, revealed on hover like the
 * rename/pin buttons in the session header.
 *
 * "Copy" reads the HTML back out of the DOM node that is already on screen,
 * rather than re-rendering the markdown through a second pipeline: what lands
 * in Word is then exactly what the viewer shows, and there is no second
 * renderer to drift from the first — minus the chrome drawn inside it, which
 * is what `renderedCopy` is for.
 */
export function MessageActions({
  item,
  blocks,
  body,
  children,
}: {
  item: MessageItem;
  /** The blocks the bubble rendered — not necessarily all of the item's. */
  blocks: readonly ContentBlock[];
  /** The bubble's content node, for the formatted copy. */
  body: RefObject<HTMLDivElement | null>;
  /** The left half of the header — role, date, chips — which the buttons float over. */
  children: ReactNode;
}) {
  return (
    <>
      {/* The copy buttons FLOAT over the left half of the header rather than
          taking room in it. Three of them are wider than what a bubble has left
          once a column is open beside the conversation, and in the flow they
          wrapped the date and the model the moment the pointer arrived: the
          header grew a line and the thread jumped. Where there is no room they
          cover the date, hence the bubble's own colour behind them, and
          `max-w-full` makes them wrap before they can leave the bubble by a
          side nothing scrolls to. On a phone they are always drawn, so there
          both halves dissolve into the header's own wrapping row. */}
      <span className="relative flex flex-auto items-center gap-2 max-md:contents">
        {children}
        <span className="absolute top-0 right-0 max-w-full bg-[var(--bubble-bg)] max-md:static">
          <CopyActions wrap markdown={() => blocksMarkdown(item, blocks, COPY_OPTS)} body={body}>
            {/* A bubble that is all thinking exists only while thinking is
                shown, so a link to it would usually land on nothing. */}
            {blocks.some((b) => b.kind !== 'thinking') && <LinkButton uuid={item.proseUuid ?? item.uuid} />}
          </CopyActions>
        </span>
      </span>
      {/* In the flow, unlike the rest: a set star is always drawn and may not
          sit on top of anything. */}
      <span className="flex h-[1lh] items-center max-md:h-auto" onClick={(e) => e.stopPropagation()}>
        <StarButton item={item} />
      </span>
    </>
  );
}

/**
 * The message's own address. Opening it lands on the message and leaves it
 * selected; pasted to Claude it names the session and the transcript line, both
 * of which are on this disk.
 */
function LinkButton({ uuid }: { uuid: string }) {
  const link = useMessageLink();
  const [done, setDone] = useState(false);
  if (!link) return null;
  return (
    <button
      type="button"
      className={COPY_BUTTON}
      title="Copy a link that opens this conversation at this message (or paste it to Claude to say which message you mean)"
      onClick={() =>
        void copyPlain(link(uuid)).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), FLASH_MS);
        })
      }
    >
      {done ? 'Copied ✓' : '⧉ Copy link'}
    </button>
  );
}

/**
 * The star, which is the one button here that stays visible with the pointer
 * elsewhere: a starred message has to say so while you are scrolling past it.
 *
 * Nothing is drawn to the bubble itself. Recolouring its outline means
 * recolouring `[data-bubble-tail]` too — a separate element with its own opaque
 * fill and its own keyframes — and `match-flash` already animates that same
 * border for 2.5 s, so the two would fight over a deep link's arrival.
 *
 * Absent context means there is nothing to star against (the subagent drawer,
 * whose uuids belong to another transcript), and then there is no button.
 */
function StarButton({ item }: { item: MessageItem }) {
  const stars = useStars();
  if (!stars) return null;
  const starred = stars.isStarred(item);
  const busy = stars.busy === item.uuid;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => stars.toggle(item)}
      // `hidden` rather than `opacity-0` (which is what the session header's pin
      // uses): an invisible button still takes its width, and here that left a
      // permanent gap in the header row.
      className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-normal tracking-normal normal-case ${
        busy ? 'cursor-default opacity-60' : 'cursor-pointer'
      } ${
        starred
          ? 'text-amber-400 hover:bg-[var(--bg-hover)] hover:text-amber-300'
          : 'hidden text-[var(--text-dim)] group-hover/bubble:inline-block hover:bg-[var(--bg-hover)] hover:text-amber-400 max-md:inline-block'
      }`}
      title={starred ? 'Remove from Starred' : 'Star this message (kept locally, with a copy of its text)'}
      aria-pressed={starred}
    >
      {starred ? '★' : '☆'}
    </button>
  );
}

/**
 * The buttons themselves, for anything with a body worth copying — a bubble, or
 * the summary a compaction wrote. `markdown` is a thunk so nothing builds a
 * 17,000-character string on every render of a panel nobody clicked.
 */
export function CopyActions({
  markdown,
  body,
  wrap = false,
  children,
}: {
  /** The source form, for the Markdown button. */
  markdown: () => string;
  /** The rendered node, whose HTML the formatted copy takes. */
  body: RefObject<HTMLDivElement | null>;
  /** Break into lines instead of overflowing, where the row floats and its height is free. */
  wrap?: boolean;
  /** Anything that belongs in the same toolbar, drawn after the buttons. */
  children?: ReactNode;
}) {
  const [done, setDone] = useState<'rich' | 'md' | null>(null);
  const flash = (which: 'rich' | 'md') => {
    setDone(which);
    setTimeout(() => setDone(null), FLASH_MS);
  };

  return (
    // `h-[1lh]` is what stops the thread trembling under the pointer. The row
    // is a hover toolbar inside a line of 10 px text, and its tallest item —
    // the star, at `text-xs`, whose 16 px line box beats the header's 15 px —
    // used to grow the header by a pixel the moment the pointer arrived. One
    // pixel is enough: every bubble below jumped as the mouse swept down them,
    // and at a bubble's edge the growth moved the boundary out from under the
    // pointer and back, which flickers. Pinning the row to exactly ONE line of
    // whatever the header is set in makes its content unable to say anything
    // about the header's height. The buttons keep painting their full padding,
    // 2 px over the row on each side, as they did under `-my-0.5`.
    //
    // The click never belongs to whatever is underneath: a folded bubble
    // unfolds its turn.
    // `h-[1lh]` is off on a phone: it exists to stop a hover toolbar changing
    // the header's height, and there the buttons are always drawn, so the
    // height is settled before anybody touches anything. Held to it, the row
    // would instead clip a 12px label into one line of 10px text.
    <span
      className={`flex items-center gap-0.5 max-md:h-auto ${wrap ? 'min-h-[1lh] flex-wrap justify-end max-md:justify-start' : 'h-[1lh]'}`}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={COPY_BUTTON}
        title="Copy this message with its formatting (paste into Word, Outlook, Jira…)"
        onClick={() => {
          const node = body.current;
          if (!node) return;
          // Through `renderedCopy` rather than off the node itself: a code block
          // draws a bar inside this very node, and its language and its button
          // have no business in a paste into Word.
          const { html, text } = renderedCopy(node);
          void copyRich(html, text).then(() => flash('rich'));
        }}
      >
        {done === 'rich' ? 'Copied ✓' : '⧉ Copy'}
      </button>
      <button
        type="button"
        className={COPY_BUTTON}
        title="Copy this message as Markdown source"
        onClick={() => void copyPlain(markdown()).then(() => flash('md'))}
      >
        {done === 'md' ? 'Copied ✓' : '⧉ Copy as Markdown'}
      </button>
      {children}
    </span>
  );
}

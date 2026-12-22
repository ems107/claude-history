import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LiveInfo, SessionDetailResponse } from '@claude-history/shared';
import { api } from '../../api/client.ts';
import { busyFromLive, cacheClockOf, CloseSessionDialog, closingNeedsAsking } from './CloseSessionDialog.tsx';
import { useBackDismiss, useIsMobile, useMedia } from '../../lib/mobile.ts';
import { selectionText } from '../../lib/selection.ts';
import {
  clamp,
  HEIGHT_KEY,
  readHeight,
  TERMINAL_FONT_DEFAULT,
  TERMINAL_FONT_MAX,
  TERMINAL_FONT_MIN,
} from '../../lib/terminalPrefs.ts';
import { BlockedBar } from './BlockedBar.tsx';
import { PILL_CORNER_PX } from './FollowBottom.tsx';
import { StartTerminalFooter, TerminalFooter } from './TerminalFooter.tsx';
import { PasteBox, SHIFT_ENTER_KITTY, TerminalKeys, useTerminalScreen } from './terminalScreen.tsx';

/**
 * A long path with its middle taken out, rather than its end.
 *
 * The cwd of a session started from the app is a temp folder six segments deep,
 * and the only two anybody reads are the first (which drive) and the last
 * (which project). Cut by SEGMENT rather than by character count, so what is
 * left is still a path. If it is still too wide the box truncates it, and that
 * truncation eats the front — see `truncate-start` in `styles.css`.
 */
function elidePath(path: string): string {
  const parts = path.split(/[\\/]/);
  if (parts.length <= 5) return path;
  const sep = path.includes('\\') ? '\\' : '/';
  return [parts[0], parts[1], '…', parts[parts.length - 2], parts[parts.length - 1]].join(sep);
}

/**
 * The Claude Code CLI, running in the page.
 *
 * It sits exactly where the composer would, and inherits everything that slot
 * imposes — the sticky wrapper, `footerRef`, `data-sticky-bottom` and the click
 * that must not deselect — from `SessionViewPage`, which owns them for both.
 *
 * The pseudo-terminal itself belongs to the SERVER. This component is a view of
 * it: mounting attaches and replays what was missed, unmounting detaches and
 * nothing more. Closing the tab loses the picture, never the process.
 */
export function SessionTerminal({
  sessionId,
  columnWidth,
  /** Called once a terminal has really started, so `/new` can begin waiting for a transcript. */
  onStarted,
  /**
   * Start it without being asked, and put the cursor in it.
   *
   * `/new` only, and that is the whole of it: a session being started from the
   * app has no other reason to exist, so a bar asking whether to start the thing
   * that was just asked for is a click that means nothing — the folder was the
   * question, and it has been answered. Everywhere else the button stays,
   * because opening a conversation to READ it must never spawn a CLI.
   */
  autoStart,
  /**
   * With `autoStart`, start it with administrator rights.
   *
   * `/new`'s checkbox, read once at the start like `autoStart` itself. If
   * elevation is not available the start bar is left on screen with both
   * buttons rather than starting an ordinary terminal instead: somebody who
   * asked for an administrator CLI and silently got the other kind would find
   * out from an "Access is denied" half way through the work.
   */
  autoStartElevated,
  /**
   * Take the keys on MOUNT, not only after a start of this component's own.
   *
   * One caller, and it is the handover: `/new` navigates to `/session/<id>` as
   * soon as the transcript appears, which remounts this and rebuilds the xterm
   * — so somebody who has just typed their first prompt into it would find the
   * next keystroke going nowhere and the panel needing a click. It is the same
   * focus they had a second earlier, which is the only case where taking it is
   * not taking it from somebody who was reading.
   */
  autoFocus,
  /**
   * Where this panel ends, which the page needs: the follow pill floats in the
   * corner it fills, and the header has to be on screen above a full one.
   * Measured off the root, not added up from the parts, because an arithmetic
   * answer would be wrong the day a padding changes.
   */
  onLayout,
  /** What Claude is doing, for the footer a phone draws. `/new` has nothing to say yet. */
  live = null,
  /**
   * Changes when the page goes to something in the conversation. The terminal is
   * drawn over it, so it stops filling the page: otherwise a link in one of the
   * panels beside it would go somewhere nobody can see.
   */
  yieldTo,
}: {
  sessionId: string;
  /** A CSS length, not a number — `min(896px, 100vw)` and the like. */
  columnWidth?: string;
  onStarted?: () => void;
  autoStart?: boolean;
  autoStartElevated?: boolean;
  autoFocus?: boolean;
  onLayout?: (layout: { full: boolean; open: boolean; height: number; rightGap: number }) => void;
  live?: LiveInfo | null;
  yieldTo?: string;
}) {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['terminal', sessionId], queryFn: () => api.terminalStatus(sessionId) });
  const open = status.data?.open ?? false;
  const [height, setHeight] = useState(readHeight);
  /**
   * A phone, where the panel is the window and the keys a terminal needs are
   * not on the keyboard.
   */
  const mobile = useIsMobile();
  /** Asked to fill the page, on a desktop: a phone has no say in it ([fullNow]). */
  const [full, setFull] = useState(false);
  /** The paste box is open. See [PasteBox] for why one is needed at all. */
  const [pasting, setPasting] = useState(false);
  /**
   * Collapsed to its title bar. The CLI keeps running and the socket stays
   * attached — this is a panel getting out of the way of the conversation, not a
   * session being closed, which is the distinction the × button owns.
   *
   * **NOT remembered, anywhere, on purpose.** Opening a conversation is READING
   * it, so the terminal starts out of the way and the focus decides the rest:
   * clicking the bar opens it, the focus leaving it puts it away again
   * ([collapseOnFocusOut]). A remembered flag was answering a question nobody
   * had asked — "how did you leave this one?" — and the answer only ever showed
   * up as a panel that came up hiding itself.
   *
   * The one exception is a session being STARTED (`autoStart`/`autoFocus`, i.e.
   * `/new` and the handover that follows it): the folder was the question, the
   * terminal is the answer, and it comes up open with the cursor in it.
   */
  const [minimised, setMinimised] = useState(!(autoStart || autoFocus));
  /**
   * Is it filling the page: all of it but the headers, and the rail beside it?
   *
   * **On a phone, open and full are one fact**, so it is worked out here and
   * never stored: 380px of panel under two headers is about eight rows, which is
   * not a terminal. Stored, every way of ending up open had to remember to set
   * it as well, and the two that did not — the handover from `/new`, which is a
   * fresh mount, and a window made narrow with the panel open — left the phone
   * in a state it does not have.
   *
   * Never while collapsed, where the host is hidden and the page would be
   * blank, nor with no terminal: Back would have an invisible layer to close.
   */
  const fullNow = open && !minimised && (mobile || full);
  /** Where leaving full screen goes back to. See [enterFull]. */
  const [backToBar, setBackToBar] = useState(false);
  /**
   * A phone on its side is wide enough to be a desktop, and turning it is not
   * asking for a smaller terminal: one that filled the page goes on filling it.
   * One that was a panel before the window was made narrow is a panel again.
   *
   * Set while rendering and not in an effect: a frame in between with the
   * terminal not full is Back losing the layer it closes.
   */
  const [width, setWidth] = useState({ mobile, panel: false });
  if (width.mobile !== mobile) {
    setWidth({ mobile, panel: mobile && !minimised && !full });
    if (!mobile && !minimised && !width.panel) {
      setFull(true);
      setBackToBar(true);
    }
  } else if (width.panel && minimised) {
    setWidth({ mobile, panel: false });
  }

  // A terminal filling a phone's screen is the top layer of the page, so Back
  // has to mean "out of this" before it means "out of the session" — otherwise
  // the one control every Android user reaches for first would leave the
  // conversation while a terminal was covering it. It does exactly what the
  // footer's own ▾ does: puts it away, still running. Through a
  // ref because `leaveFull` is declared with the rest of the callbacks, far
  // below, and this has to be registered with the other layers.
  const leaveFullRef = useRef<() => void>(() => undefined);
  const touch = useMedia('(pointer: coarse)');
  useBackDismiss(fullNow, () => leaveFullRef.current(), touch);

  /**
   * Held open on purpose: the one way to switch the focus rule off.
   *
   * The rule is right for reading and wrong for watching — a turn you want to
   * see arrive while you scroll back through the conversation is a panel that
   * must not tuck itself away the moment you click a message. So the pin is an
   * ANSWER to that rule rather than an exception to it: nothing else changes,
   * the bar still opens it, the × still closes it, and the focus simply stops
   * being what puts it away ([collapseOnFocusOut]).
   *
   * **Not remembered either**, and for the same reason as the rest of this
   * panel: a session is opened to be read, so it opens as a title bar, unpinned.
   * Held open until you leave the conversation, not until you take it back.
   */
  const [pinned, setPinned] = useState(false);
  // The route is `/session/:id` for every session, so going from one to another
  // keeps this component mounted: the next session is one being read, whatever
  // this one was left doing — pin included, since a pin is something done to the
  // conversation you were in. A session being STARTED is never reached this way:
  // `/new` is another page, so its handover is a fresh mount.
  const firstSession = useRef(sessionId);
  useEffect(() => {
    if (firstSession.current === sessionId) return;
    firstSession.current = sessionId;
    setMinimised(true);
    setPinned(false);
  }, [sessionId]);
  const [error, setError] = useState<string | null>(null);
  /**
   * Closing is asked about only when there is something to lose by it — a warm
   * cache, or a turn in flight ([CloseSessionDialog]). A terminal holding a dead
   * process's screen, or a live one whose hour is already up, closes on the
   * first click: a dialog whose own text says it does not matter is what teaches
   * people to click through the one that does.
   */
  const [confirmClose, setConfirmClose] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);

  const running = status.data?.running ?? false;
  const blocked = status.data?.blockedReason ?? null;
  /** Null when the shield can be pressed; `blocked` is part of it. */
  const elevatedBlocked = status.data?.elevatedBlockedReason ?? null;
  /** The terminal on screen (or the dead one kept for its screen) runs elevated. */
  const elevated = status.data?.elevated ?? false;
  const exit = status.data?.exit ?? null;
  const cwd = status.data?.cwd ?? null;

  const { hostRef, termRef, focusOnOpen, refit, mods, armMod, fontSize, zoomBy, send } = useTerminalScreen({
    active: open,
    path: `/api/sessions/${sessionId}/terminal/ws`,
    mobile,
    autoFocus: autoFocus ?? false,
    shiftEnter: SHIFT_ENTER_KITTY,
    onError: setError,
    onStale: () => void queryClient.invalidateQueries({ queryKey: ['terminal', sessionId] }),
  });

  // `minimised` among them: coming back from a hidden host means xterm has been
  // measuring a box of zero, and nothing else would tell it otherwise.
  useEffect(refit, [height, fullNow, minimised, refit]);
  /**
   * The cursor lands in the terminal only once it has been MEASURED.
   *
   * Declared after the refit above so it runs after it in the same commit: the
   * host was `display: none`, so xterm's idea of the console is a box of zero
   * until `fit()` has had a look, and a CLI told its real size a moment after
   * being typed into repaints over what was typed.
   *
   * `fullNow` is in here with the other two because filling the window is one of
   * the three ways a terminal becomes the thing you are using, and it is the one
   * that changes neither of them: going full screen from an already open panel
   * moves nothing else this effect could watch.
   */
  useEffect(() => {
    if (minimised || !focusOnOpen.current) return;
    const term = termRef.current;
    if (!term) return;
    focusOnOpen.current = false;
    term.focus();
  }, [minimised, open, fullNow]);

  /**
   * Open it, which is the only thing the title bar does now.
   *
   * The focus goes with it, always: the bar is not a switch, it is the way in —
   * and the way out is the focus leaving ([collapseOnFocusOut]), so a panel
   * opened without the cursor in it would be a panel that closes on the next
   * click for no reason anyone could see.
   */
  const expand = useCallback(() => {
    setMinimised(false);
    // Either there is an xterm to focus — the ordinary case, since the panel is
    // open — or the effect that builds one takes the focus when it does.
    focusOnOpen.current = true;
    if (termRef.current && !minimised) {
      focusOnOpen.current = false;
      termRef.current.focus();
    }
  }, [minimised]);

  /**
   * A press anywhere in this panel means the terminal, and keeps the focus in it.
   *
   * `preventDefault` is the load-bearing half. None of the title bar, the drag
   * handle or the padding is focusable, so a press on any of them moves the
   * focus to `body` — which puts the panel away mid-gesture, in the middle of
   * the very drag that was resizing it. (It also used to leave the focus
   * nowhere, so the next click outside had no `focusout` to fire and the panel
   * stayed open for good; the presses are watched directly now
   * ([collapseOnRelease]), so that half is answered twice over.)
   *
   * Two things are left alone: a button, which owns its own click and its own
   * focus, and the xterm host, where a press is a cursor being placed or a
   * selection being dragged and the terminal does both itself.
   *
   * The LEFT button only. A right-click is asking for a menu and a middle one is
   * a paste on the platforms that have it; neither is a way into a terminal, and
   * opening the panel on either would be a click doing two things.
   */
  const takeFocus = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0 || confirmClose) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('button')) return;
      if (hostRef.current?.contains(target)) return;
      e.preventDefault();
      expand();
    },
    [confirmClose, expand],
  );

  /**
   * The collapse itself, once whatever took the focus away has finished.
   *
   * `document.hasFocus()` is what tells a click on the conversation apart from
   * alt-tabbing away: leaving the BROWSER says nothing about this panel, and
   * coming back to find it collapsed would be an answer to a question nobody
   * asked. `body` counts as outside, because the commonest move of all — a click
   * on a paragraph — lands the focus exactly nowhere.
   */
  const collapseIfOutside = useCallback(() => {
    const root = rootRef.current;
    if (!root || !document.hasFocus()) return;
    const active = document.activeElement;
    if (active && active !== document.body && root.contains(active)) return;
    setMinimised(true);
  }, []);
  /**
   * A press outside the panel whose meaning is not settled yet: it is a click if
   * it is let go of where it went down, and a selection if it is dragged
   * ([collapseOnRelease]). Cleared by the decision itself rather than by the
   * release, so the `focusout`'s own tick — always the earlier of the two, since
   * it is queued at the press — finds it still up and stands aside.
   */
  const pendingRelease = useRef(false);
  /**
   * What was highlighted when that press went down, so the release can be asked
   * whether the gesture selected anything or merely happened while something was.
   */
  const selectionAtPress = useRef('');

  /**
   * The focus leaving puts the panel away again, which is the other half of the
   * bar being the way in — and the whole reason nothing has to be remembered.
   *
   * Watched on the ROOT and not on the xterm: the title bar's buttons, the drag
   * handle and the close dialog are all in here, and taking the focus off the
   * terminal is not what any of them means.
   *
   * Deferred by a tick and then asked of `document.activeElement`
   * ([collapseIfOutside]), because `relatedTarget` is null for the commonest
   * move there is — a click on a paragraph of the conversation, which nothing
   * can focus.
   *
   * Full screen is exempt: there is one way out of it and it is its own button,
   * and a `fixed inset-0` panel with a hidden host is a blank window. So is a
   * panel somebody has pinned, which is the whole of what the pin does. And so
   * is a press that turns out to be a SELECTION rather than a click
   * ([collapseOnRelease]), which is the one exception the rule itself carries.
   */
  const collapseOnFocusOut = useCallback(() => {
    // Never on a phone: opening or closing the on-screen keyboard takes the
    // focus, and the panel would fold to its title bar under the user, mid
    // command. See the press rule below, which is exempt for the same reason.
    if (mobile) return;
    if (full || minimised || confirmClose || pinned) return;
    window.setTimeout(() => {
      // A button still held is a gesture still being made: what it meant is
      // known when it is let go of, and until then nothing may move.
      if (pendingRelease.current) return;
      collapseIfOutside();
    }, 0);
  }, [mobile, full, minimised, confirmClose, pinned, collapseIfOutside]);

  /**
   * Reading text out of the conversation is the exception to that rule, and the
   * press is not what says so — the RELEASE is.
   *
   * A press outside means "I am done with the terminal", and for a click that is
   * exactly what it means. A drag is the same press meaning the opposite: the
   * conversation is being read with the panel in plain sight, and what it used
   * to get was the panel folding to its bar on `mousedown`, under a held button,
   * halfway through the gesture — the sticky slot losing 350 px, the whole
   * conversation sliding down under a pointer that went on selecting, and the
   * highlighted text ending up somewhere below the words it was drawn across.
   *
   * So the decision waits for the button to come up, which is the first moment
   * the two can be told apart: a gesture that left NEW text highlighted holds
   * the panel open, and one that left none collapses it exactly as before. A
   * click still puts the terminal away; it just does it a gesture later.
   *
   * **New text, not merely text**, which is the difference between an exception
   * and a second pin. Whether anything is highlighted at all is the wrong
   * question: a selection made and let go of is still standing when the next
   * press lands somewhere that is not text — a button in the header does not
   * clear it — and a panel that read that as "still selecting" would never
   * close again. So the press remembers what was highlighted underneath it and
   * the release compares.
   *
   * **The press arms it, not the `focusout`**, which is what keeps the rule
   * alive after the exception has fired once. By then the focus is already on
   * `body`, so no further `focusout` is ever coming — the panel would sit open
   * until it had been clicked into and out of again. Watching
   * the presses themselves means every later one outside gets the same question
   * asked of it, and the click that follows the reading still folds the panel.
   *
   * Installed only while the panel is subject to the rule, so a pinned, full or
   * collapsed one arms nothing.
   */
  useEffect(() => {
    // Never on a phone, for the reason on `collapseOnFocusOut`. There the panel
    // is full screen with its own ✕ and Android's Back — two ways out that mean
    // it, rather than one the keyboard triggers by accident.
    if (mobile) return;
    if (full || minimised || confirmClose || pinned) return;
    const armRelease = (e: MouseEvent) => {
      // The LEFT button only, and only outside the panel: a press inside is the
      // terminal being used ([takeFocus]), and the other buttons are a menu and
      // a paste rather than a way out of anything.
      const target = e.target;
      const outside = e.button === 0 && target instanceof Node && rootRef.current?.contains(target) === false;
      pendingRelease.current = outside;
      // Read on the CAPTURE phase, so this is the selection as the press found
      // it: nothing has placed a caret or collapsed anything yet.
      selectionAtPress.current = outside ? selectionText() : '';
    };
    const collapseOnRelease = () => {
      if (!pendingRelease.current) return;
      // A tick, for the same reason the `focusout` needs one: what a release
      // did to the selection is the mouseup's DEFAULT ACTION, and that happens
      // after every handler it has. Measured — a click landing inside the words
      // just highlighted is held as a possible drag-and-drop and only collapsed
      // to a caret once this had already read it as "still selected", so the
      // panel stayed open for a click that meant the opposite.
      window.setTimeout(() => {
        pendingRelease.current = false;
        const selected = selectionText();
        if (selected && selected !== selectionAtPress.current) return;
        collapseIfOutside();
      }, 0);
    };
    document.addEventListener('mousedown', armRelease, true);
    // On the WINDOW, so a drag let go of over the browser's own chrome still
    // answers. One let go of outside the window is not heard at all, and the
    // panel simply stays open until the next press — the safe way round.
    window.addEventListener('mouseup', collapseOnRelease, true);
    return () => {
      document.removeEventListener('mousedown', armRelease, true);
      window.removeEventListener('mouseup', collapseOnRelease, true);
      pendingRelease.current = false;
    };
  }, [mobile, full, minimised, confirmClose, pinned, collapseIfOutside]);

  const start = useMutation({
    mutationFn: async (elevated: boolean) => {
      // The size the CLI is born into decides its layout, and the panel is
      // already on screen at its real height — so measure first and start with
      // the answer, rather than starting at a default and resizing after.
      const term = termRef.current;
      const cols = term?.cols ?? 100;
      const rows = term?.rows ?? 24;
      return api.terminalStart(sessionId, { cols, rows, elevated });
    },
    onSuccess: () => {
      setError(null);
      // Starting one is asking to SEE it: a terminal that comes up as a title
      // bar the moment it was asked for is the one behaviour nobody could
      // explain. Pressing the button is the same statement `/new` makes by
      // existing, so it gets the same answer — open, with the cursor in it.
      setMinimised(false);
      // Either the xterm is there already — "start again" on a panel keeping a
      // dead process's screen — or it is about to be built, and the effect that
      // builds it takes the focus then.
      if (termRef.current) termRef.current.focus();
      else focusOnOpen.current = true;
      onStarted?.();
      void queryClient.invalidateQueries({ queryKey: ['terminal', sessionId] });
    },
    onError: (err: Error) => setError(err.message),
  });

  /**
   * `autoStart`: once per session, and only from a state that can be started.
   *
   * Guarded by the id and not by a boolean, because this component survives a
   * navigation from one session to another and "already tried" has to mean this
   * one. A refusal is never retried — `blocked` is a sentence in the bar, and a
   * loop of POSTs against it would be a spinner nobody can stop.
   */
  const autoStarted = useRef<string | null>(null);
  useEffect(() => {
    if (!autoStart || !status.data || open || blocked) return;
    if (autoStarted.current === sessionId) return;
    autoStarted.current = sessionId;
    // Asked for elevated and cannot have it: say so, and start nothing.
    if (autoStartElevated && elevatedBlocked) {
      setError(elevatedBlocked);
      return;
    }
    start.mutate(autoStartElevated === true);
  }, [autoStart, autoStartElevated, status.data, open, blocked, elevatedBlocked, sessionId, start]);

  const close = useMutation({
    mutationFn: () => api.terminalStop(sessionId),
    onSuccess: () => {
      setError(null);
      termRef.current?.clear();
      void queryClient.invalidateQueries({ queryKey: ['terminal', sessionId] });
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  /**
   * The room this panel has to be tall IN: the scroller it is stuck to the
   * bottom of, or the window if it is not in one. That is the only ceiling the
   * height has — [terminalPrefs] holds why it is a measurement rather than a
   * number — and it is measured on demand rather than kept, because it changes
   * with the window alone and both callers ask at a moment they can measure at.
   */
  const roomFor = useCallback((root: HTMLElement | null): number => {
    const scroller = root?.closest('[data-conversation-scroller]');
    return scroller instanceof HTMLElement ? scroller.clientHeight : window.innerHeight;
  }, []);

  // Dragging the TOP edge, because the bottom one is the window. Same shape as
  // the session list's sidebar handle, turned on its side — and on the same
  // POINTER events, so the one drag in this panel is reachable with a finger.
  const startResize = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const grip = e.currentTarget as HTMLElement;
      const id = e.pointerId;
      const startY = e.clientY;
      // Once, here: nobody resizes the window in the middle of a drag, and a
      // ceiling that moved under the pointer would make the panel fight it.
      const room = roomFor(rootRef.current);
      const from = clamp(readHeight(), room);
      try {
        grip.setPointerCapture(id);
      } catch {
        // The pointer has already gone; the listeners below still tidy up.
      }
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        const next = clamp(from + startY - ev.clientY, room);
        setHeight(next);
        localStorage.setItem(HEIGHT_KEY, String(next));
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', onUp);
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
      document.addEventListener('pointercancel', onUp);
    },
    [roomFor],
  );

  /**
   * One measurement, three answers, because all of them are about where this
   * panel ends.
   *
   * The height comes first because it is the one that can go wrong on its own:
   * the stored number was dragged to in whatever window it was dragged in, and a
   * panel taller than the scroller loses its own title bar off the top. So it is
   * re-clamped against the room there is now, every time that room changes —
   * from `readHeight()` rather than from the state, so the number that was
   * dragged to survives a small window and comes back with a tall one. Only the
   * drag writes `localStorage`; being squeezed by a window is not a preference.
   *
   * `bleed` stretches the drag handle across the whole scroller instead of the
   * column: a resize bar the width of the panel reads as part of the panel, and
   * one that runs edge to edge reads as the seam between two things, which is
   * what it is. The width is measured rather than written as `100vw` — the
   * scroller reserves a scrollbar gutter on both edges and pads itself, so a
   * viewport-wide child would hang outside its padding box and earn the page a
   * horizontal scrollbar. `clientWidth` is exactly the box that cannot overflow.
   *
   * `rightGap` is how much room is left between this panel and the scroller's
   * right edge, which is the only thing that decides whether the follow pill has
   * anywhere to sit beside it. Reported rather than acted on here: the pill
   * belongs to the page.
   */
  const [bleed, setBleed] = useState<{ width: number; marginLeft: number } | null>(null);
  /**
   * What the panel took at the foot of the conversation before filling the page.
   * Still taken while it does, or the conversation underneath would shrink and
   * come back scrolled somewhere else.
   */
  const footHeight = useRef(0);
  // A layout effect: the page answers it, and a frame in between shows both.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const scroller = root.closest('[data-conversation-scroller]');
    const measure = (): void => {
      setHeight(clamp(readHeight(), roomFor(root)));
      if (!fullNow) footHeight.current = root.offsetHeight;
      const rootBox = root.getBoundingClientRect();
      if (!(scroller instanceof HTMLElement)) {
        setBleed(null);
        onLayout?.({ full: fullNow, open, height: root.offsetHeight, rightGap: 0 });
        return;
      }
      const scrollerBox = scroller.getBoundingClientRect();
      setBleed(
        open && !fullNow
          ? {
              width: scroller.clientWidth,
              marginLeft: Math.round(scrollerBox.left + scroller.clientLeft - rootBox.left),
            }
          : null,
      );
      onLayout?.({
        full: fullNow,
        open,
        height: root.offsetHeight,
        rightGap: Math.round(scrollerBox.right - rootBox.right),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (scroller instanceof HTMLElement) observer.observe(scroller);
    observer.observe(root);
    return () => observer.disconnect();
  }, [open, fullNow, onLayout, roomFor]);

  /**
   * Full screen is the one thing about this panel that IS remembered — and only
   * for as long as it lasts.
   *
   * Filling the window has to open the panel (the host is hidden while collapsed,
   * and a full screen with a hidden host is a blank window), so leaving it has to
   * put back whatever that opening interrupted: sent full screen from a title bar,
   * the panel comes back a title bar. It is the same reasoning as everything else
   * here — going full screen is a look at the terminal, not a statement about what
   * the conversation should look like afterwards.
   *
   * **It takes the focus into the terminal, and NOTHING here answers Escape.** A
   * terminal filling the window is a terminal being used, so the keys are the
   * CLI's, all of them: Escape closes its menus and cancels its turn, and a page
   * that took that one key would be a page reaching into a program somebody is
   * typing into for the sake of a shortcut its own button already offers. There
   * was a `keydown` listener here doing exactly that, and it only ever worked
   * while the cursor was NOT in the terminal — the state that no longer exists.
   */
  const enterFull = useCallback(() => {
    setBackToBar(minimised);
    setMinimised(false);
    setFull(true);
    // The panel may be a hidden host this instant, so the intention waits for
    // the effect that focuses after the refit rather than being acted on here.
    focusOnOpen.current = true;
  }, [minimised]);
  const leaveFull = useCallback(() => {
    setFull(false);
    // **On a phone there are only two states: filling the window, or a title
    // bar.** An inline panel there is eight rows under a header and a chip
    // strip, which is not a terminal you can work in — so the way out of full
    // screen is the way back to the bar, and the way out of the terminal is the
    // × on that bar. The desktop keeps its third state and its own rule: full
    // screen puts back whatever opening it interrupted.
    if (!mobile && !backToBar) return;
    setBackToBar(false);
    setMinimised(true);
  }, [mobile, backToBar]);
  // What Android's Back calls. See the registration far above.
  leaveFullRef.current = leaveFull;
  const yieldedTo = useRef(yieldTo);
  useEffect(() => {
    if (yieldedTo.current === yieldTo) return;
    yieldedTo.current = yieldTo;
    if (fullNow) leaveFull();
  }, [yieldTo, fullNow, leaveFull]);

  // What went WRONG, and nothing else: a `blocked` session takes the place of
  // the start bar instead ([BlockedBar]), because a greyed-out button with a
  // sentence over it is two rows saying one thing.
  const notice = error && (
    <div
      className={`border border-red-900/60 bg-red-950/30 px-3 py-1.5 text-[11px] text-red-300 max-md:text-xs ${
        mobile || fullNow ? 'shrink-0 border-x-0' : 'mb-1.5 rounded-lg'
      }`}
    >
      {error}
    </div>
  );
  const askToClose = () => {
    if (running && closingNeedsAsking(queryClient, sessionId)) setConfirmClose(true);
    else close.mutate();
  };

  const screen = (
    <div
      // Read by the page's keyboard handlers, which stand aside for anything
      // born in here: with the focus in a terminal, Ctrl+F is the CLI's and
      // Escape is the CLI's.
      data-terminal
      className={`flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg)] ${
        mobile || fullNow ? '' : 'rounded-lg border border-[var(--border)]'
      }`}
    >
      {/* The bar IS the way in, so there is no button to press: a click on it
          opens the panel and puts the cursor in the terminal, and the focus
          leaving is what puts it away again. `cursor-pointer` only while
          collapsed — open, the bar is a label and the click is a no-op that
          merely keeps the focus where it already is. */}
      {!mobile && (
      <div
        // **Never wrapped**, and that is the fix rather than the preference:
        // with `flex-wrap` on, a long cwd does not fit after the `❯` at its
        // full content width, so it is placed on the NEXT line and shrunk
        // there — leaving a first row holding one glyph and nothing else. It
        // truncates on one line instead, which is what the ellipsis was for.
        className={`flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-dim)] ${
          minimised ? 'cursor-pointer hover:text-[var(--text)]' : ''
        }`}
        title={minimised ? 'Click to open the terminal' : undefined}
      >
        <span className="shrink-0 text-[var(--accent)]">❯</span>
        <span className="shrink-0">
          {running ? 'claude' : exit ? `claude exited (code ${exit.code ?? 'killed'})` : 'claude'}
        </span>
        {/* Said on the bar, where it is seen while typing, and in words: a
            colour alone would be a state you have to have been told about. */}
        {elevated && <span className="shrink-0 rounded bg-amber-500/15 px-1 text-amber-300">🛡 Administrator</span>}
        {/* The folder, with its middle taken out and — if it STILL does not fit
            — its front. Which end survives is the whole point: every session
            started from the app lives six segments down the same temp folder,
            so the first half of the path is the half that says nothing. */}
        {cwd && (
          <span className="truncate-start min-w-0 flex-1 truncate opacity-80" title={cwd}>
            {elidePath(cwd)}
          </span>
        )}
        {status.data?.pid ? <span className="shrink-0">pid {status.data.pid}</span> : null}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {!running && (
            <button
              type="button"
              // The same kind it was: a dead administrator CLI comes back as one.
              onClick={() => start.mutate(elevated)}
              disabled={start.isPending || !!(elevated ? elevatedBlocked : blocked)}
              className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
            >
              {start.isPending ? 'starting…' : '❯ start again'}
            </button>
          )}
          {/* The text size — two buttons, and the number lives in the tooltip.
              A reading on the bar would be a third control on a row that is
              right-aligned, so every press would slide the buttons beside it
              out from under the pointer doing the pressing.

              On an OPEN panel, full screen INCLUDED, which is where it differs
              from the pin: a title bar has no text to size, and a terminal
              filling the window is the one most worth sizing. The pin is absent
              there because it answers a focus rule full screen is not subject
              to; this answers nothing but the eyes.

              And it is not this panel's setting: it is every terminal's
              ([terminalPrefs]), which is why the button holds no state of its
              own and the tooltip says so.

              The tooltip carries the default beside the size, because there is
              no Reset here and a bare number cannot tell you how far from
              ordinary you have got — 8 px means nothing until you know it
              started at 12. Two presses back is the reset, and knowing which
              way is all it takes. */}
          {!minimised && (
            <>
              <button
                type="button"
                onClick={() => zoomBy(-1)}
                disabled={fontSize <= TERMINAL_FONT_MIN}
                title={`Smaller text, in every terminal (now ${String(fontSize)} px, default ${String(TERMINAL_FONT_DEFAULT)})`}
                className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
              >
                A−
              </button>
              <button
                type="button"
                onClick={() => zoomBy(1)}
                disabled={fontSize >= TERMINAL_FONT_MAX}
                title={`Bigger text, in every terminal (now ${String(fontSize)} px, default ${String(TERMINAL_FONT_DEFAULT)})`}
                className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
              >
                A+
              </button>
            </>
          )}
          {/* Only on an OPEN panel, and never in full screen: the pin answers
              the focus rule, and neither a title bar nor a window-filling
              terminal is subject to it. */}
          {!fullNow && !minimised && (
            <button
              type="button"
              aria-pressed={pinned}
              onClick={() => setPinned((v) => !v)}
              title={
                pinned
                  ? 'Pinned open — click to let the focus put it away again'
                  : 'Keep it open even when the focus goes elsewhere'
              }
              // Pressed, it keeps the lit background rather than borrowing the
              // hover one: a state you have to point at to see is a state that
              // is invisible from where the panel is being read.
              className={`flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] ${
                pinned ? 'bg-[var(--bg-hover)] text-[var(--accent)]' : 'hover:text-[var(--text)]'
              }`}
            >
              {/* A tack: the wide cap a thumb presses, the body under it, and
                  the needle. The silhouette is what has to survive 12 px, so it
                  is the shape that carries the icon and the detail inside it is
                  allowed to close up — a circle on a stick was the first attempt
                  and read as a balloon, which is a different symbol entirely.
                  The FILL is the state, pressed in while it is holding the panel
                  open, and the word beside it never changes: the buttons are
                  right-aligned, so a label that grew would slide the icon out
                  from under the pointer that was clicking it. */}
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="size-3 shrink-0"
                fill={pinned ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
                <path d="M12 17v5" fill="none" />
              </svg>
              pin
            </button>
          )}
          <button
            type="button"
            // Opens the panel on the way in, puts it back on the way out, and
            // takes the focus into the terminal ([enterFull]).
            onClick={fullNow ? leaveFull : enterFull}
            // It never says "close": one word for two different things is how a
            // button that gives the conversation back gets read as the one that
            // ends a CLI mid-turn.
            title={fullNow ? 'Back to a panel under the conversation — the terminal is not closed' : 'Fill the page'}
            className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          >
            {fullNow ? '⤡ restore' : '⤢ maximise'}
          </button>
          {/* Not offered while the panel is filling the window. Ending the CLI
              is not a way out of a view, and the only × on a screen with nothing
              else on it is the one that gets pressed to get out of it — beside a
              button that used to say *close* about something else entirely. Come
              back first; it is one click either way, and only one of them is
              irreversible. */}
          {!fullNow && (
            <button
              type="button"
              onClick={askToClose}
              title={running ? 'Stop Claude and close this terminal' : 'Close this terminal'}
              className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            >
              ×
            </button>
          )}
        </div>
      </div>
      )}
      {fullNow && notice}
      {/* The xterm host. `min-h-0` so it can be smaller than its content, which
          is what lets the flex column own the height instead of the terminal
          growing the page. */}
      {/* Hidden, never unmounted: xterm is attached to this div, so taking it
          out of the tree would take the terminal's whole DOM with it — the same
          trap the full-screen class avoids. */}
      <div ref={hostRef} className={minimised ? 'hidden' : 'min-h-0 flex-1 overflow-hidden px-1 py-0.5'} />
      {/* Inside the panel, so it comes full screen with it and sits directly on
          the on-screen keyboard rather than behind it. */}
      {mobile && !minimised && !pasting && (
        <TerminalKeys
          onKey={send}
          mods={mods}
          onMod={armMod}
          onPaste={() => setPasting(true)}
        />
      )}
      {mobile && !minimised && pasting && (
        <PasteBox
          onCancel={() => setPasting(false)}
          onSend={(text) => {
            setPasting(false);
            // Through `send` like every key of the bar, so it takes the same path
            // up the socket. Not through xterm's `paste()`, which would wrap it
            // in bracketed-paste markers a second time.
            send(text);
            termRef.current?.focus();
          }}
        />
      )}
      {mobile && (
        <TerminalFooter
          full={fullNow}
          running={running}
          exitCode={exit?.code ?? null}
          elevated={elevated}
          cwd={cwd}
          startedAt={status.data?.startedAt ?? null}
          live={live}
          fontSize={fontSize}
          onZoom={zoomBy}
          onOpen={expand}
          onHide={leaveFull}
          onClose={askToClose}
          // The same kind it was: a dead administrator CLI comes back as one.
          onRestart={running || (elevated ? elevatedBlocked : blocked) ? undefined : () => start.mutate(elevated)}
          restarting={start.isPending}
        />
      )}
    </div>
  );

  return (
    // The page's own background, so the conversation scrolls UNDER this rather
    // than through it — which it literally does: this is stuck to the bottom of
    // the scroller the turns are in. `relative` is what the fade below hangs on.
    //
    // The two halves of "the panel is open while you are in it" hang here, on
    // the whole thing rather than on the terminal: a press anywhere inside means
    // the terminal ([takeFocus]), and the focus reaching anything outside means
    // the conversation ([collapseOnFocusOut]).
    <div
      ref={rootRef}
      onMouseDown={takeFocus}
      onBlur={collapseOnFocusOut}
      // Not `relative` while it fills the page: the panel is placed against the
      // page's own box, and this one is smaller.
      className={`shrink-0 bg-[var(--bg)] ${mobile ? '-mx-2' : 'pt-1 pb-3'} ${fullNow ? '' : 'relative'}`}
      style={fullNow && footHeight.current ? { height: footHeight.current } : undefined}
    >
      {confirmClose && (
        <CloseSessionDialog
          // From the cache the page already holds: a dialog is no reason to go
          // and re-read a whole transcript.
          cache={cacheClockOf(queryClient.getQueryData<SessionDetailResponse>(['session', sessionId]))}
          // The CLI's own `status`, which is what makes "that turn will be cut
          // off" a fact rather than a guess. Read at render, right after the
          // click that opened this.
          busy={busyFromLive(queryClient, sessionId)}
          onCancel={() => setConfirmClose(false)}
          onConfirm={() => {
            setConfirmClose(false);
            close.mutate();
          }}
        />
      )}
      {!fullNow && notice}
      {/* The fade over the gap the sticky wrapper leaves, exactly as the
          composer draws it: the last message stops above the strip instead of
          dissolving into it. Outside the flow, so it takes no space. */}
      {!fullNow && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-6 h-6 bg-gradient-to-b from-transparent to-[var(--bg)]"
        />
      )}
      {open && (
        <>
          {fullNow || minimised ? null : (
            // The grab area straddles the panel's top edge instead of floating
            // above it: 8 px tall with a negative margin of half that, so the
            // hairline sits exactly ON the border and there is something to
            // catch on either side of it. A 1 px target four pixels clear of
            // the thing it resizes is a target you have to aim at.
            <div
              className="group relative -mb-1 h-2 cursor-row-resize touch-none max-md:h-4"
              style={bleed ? { width: bleed.width, marginLeft: bleed.marginLeft } : undefined}
              onPointerDown={startResize}
              title="Drag to resize"
            >
              <div className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded transition-colors group-hover:bg-[var(--accent-dim)]" />
            </div>
          )}
          {/*
            ONE element, in one place, whatever `full` is doing — and that is not
            a simplification, it is the whole trick. xterm is attached to the host
            div below by `term.open()`, so moving the panel into a portal unmounts
            that div and takes the terminal's entire DOM with it: measured, and
            what it looks like is a full screen with nothing in it. So full screen
            is a class on this element rather than a different place to render it.
          */}
          <div
            className={
              // Over the conversation and under everything that opens over the
              // page: the header's menus, a phone's sheets.
              fullNow ? 'absolute inset-0 z-20 flex flex-col bg-[var(--bg)]' : 'flex flex-col'
            }
            // What takes the slot around this out of the way ([SessionViewPage]).
            data-terminal-full={fullNow || undefined}
            // Nothing but the height — and none at all when collapsed, so the
            // box is exactly its own title bar. The follow pill floats over this corner
            // and the composer answers that by keeping `Send` out of it — but a
            // terminal has no spare corner to give: every cell is content, and
            // reserving the pill's width just makes the panel narrower than the
            // conversation above it for no reason anyone can see. The pill moves
            // up instead; the page does it, from the height reported above.
            style={fullNow || minimised ? undefined : { height }}
          >
            {screen}
          </div>
        </>
      )}
      {/* Blocked replaces the start bar rather than disabling its button: there
          is nothing to press, and the reason is the row. */}
      {!open && blocked && <BlockedBar reason={blocked} columnWidth={columnWidth} strip={mobile} />}
      {!open && !blocked && mobile && (
        <StartTerminalFooter
          cwd={cwd}
          starting={start.isPending}
          onStart={() => start.mutate(false)}
          onStartElevated={elevatedBlocked ? undefined : () => start.mutate(true)}
        />
      )}
      {!open && !blocked && !mobile && (
        <div
          className="flex items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2 text-xs"
          style={{
            // The follow pill floats in this corner; give it back where the
            // column reaches the window's edge. Same `max()` the composer does.
            paddingRight: columnWidth
              ? `max(0.75rem, calc(${String(PILL_CORNER_PX)}px - var(--conv-box, 100vw) / 2 + ${columnWidth} / 2))`
              : undefined,
          }}
        >
          <button
            type="button"
            onClick={() => start.mutate(false)}
            disabled={start.isPending}
            className="rounded-lg border border-[var(--border)] px-2 py-1 text-[var(--text)] hover:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {start.isPending && start.variables === false ? 'starting…' : '❯ Start an embedded terminal here'}
          </button>
          {/* Only where it can work. Administrator terminals are off until
              somebody turns them on, and a dead shield on every start bar of
              every session would be a second thing on a bar that says one —
              for a feature most people will never switch on. Settings is where
              its state is told. */}
          {!elevatedBlocked && (
            <button
              type="button"
              onClick={() => start.mutate(true)}
              disabled={start.isPending}
              className="rounded-lg border border-amber-500/50 px-2 py-1 text-amber-300 hover:border-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {start.isPending && start.variables === true ? 'starting…' : '🛡 as administrator'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

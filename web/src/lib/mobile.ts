import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * The one threshold that says "this is a phone", and the three things that read it.
 *
 * Three consumers, and they must never disagree: the markup, which says so with
 * Tailwind's `max-md:` variant; the stylesheet, which has a handful of rules no
 * utility can express; and the code, which has to swap whole components — three
 * columns do not become one with a class. So all three are written in the SAME
 * units as the variant Tailwind emits, `48rem`, rather than in the 768px that
 * happens to be its size today: a `rem` threshold and a `px` one drift the
 * moment anybody sets a root font size, and the symptom would be a band a few
 * pixels wide where the markup thinks it is a phone and the components do not.
 *
 * `styles.css` spells it the same way, and `max-md:` is the only mobile variant
 * used anywhere in the app. **Above the line nothing in this app changes at
 * all**: every rule added for the phone is inside a `max-` variant, a `(width <
 * 48rem)` block or a `useIsMobile()` branch, so the desktop layout is the same
 * code it always was.
 *
 * It is a WIDTH and not `pointer: coarse`, on purpose. What breaks at 360px is
 * the arithmetic of the layout — a 72px rail plus a 320px floor does not fit in
 * 360 — and that is just as true of a narrow window on a desktop. Touch is a
 * separate question answered per control: `hover:` in Tailwind v4 already
 * carries its own `@media (hover: hover)`, so anything revealed on hover is
 * invisible on a phone whatever this says, and each of those has to be given a
 * tap of its own rather than a global rule.
 */
export const MOBILE_QUERY = '(width < 48rem)';

/**
 * Short and wide — a phone held sideways, where the height is what is scarce.
 *
 * 500px because a phone on its side at the stock density is 284px tall: a
 * header, a bottom bar and a composer leave nothing for the conversation.
 * Anything that costs permanent vertical space answers this as well as
 * `MOBILE_QUERY`, and the pairing matters — turn the density down and the same
 * device in landscape is 1012px wide, which is a DESKTOP by the only rule this
 * app has, so none of these rules apply to it at all.
 */
const SHORT_QUERY = '(height < 500px)';

/**
 * Is a terminal being typed into?
 *
 * Asked of the terminal and not of the fields around it, which go away while they
 * are focused, and no event tells that.
 */
function useTerminalFocused(which = '[data-terminal]'): boolean {
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    // Never with the button down: what answers this moves everything under it, and the
    // press would end on another line of the terminal, or on another button.
    let pressed = false;
    const update = () => {
      if (!pressed) setFocused(!!document.activeElement?.closest(which));
    };
    const onPress = () => {
      pressed = true;
    };
    // A task later, which is after the click.
    const onRelease = () => {
      pressed = false;
      setTimeout(update, 0);
    };
    // As in [useIsTyping]: read once the next element has the focus.
    const onOut = () => requestAnimationFrame(update);
    window.addEventListener('mousedown', onPress, true);
    window.addEventListener('mouseup', onRelease, true);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', onOut);
    update();
    return () => {
      window.removeEventListener('mousedown', onPress, true);
      window.removeEventListener('mouseup', onRelease, true);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', onOut);
    };
  }, [which]);
  return focused;
}

/**
 * Should a page's header make room for the terminal under it?
 *
 * Where the window is short and wider than tall: a phone on its side, or a small
 * one with its keyboard up. A big one with its keyboard up is short too, but
 * still upright, and has the rows. And only while the terminal has the focus: the
 * keyboard comes up for a field in the header as well, the session's name for one.
 */
export function useTerminalNeedsRoom(): boolean {
  const short = useIsShort();
  const landscape = useMedia('(orientation: landscape)');
  const focused = useTerminalFocused();
  return short && landscape && focused;
}

/** Is the focus somewhere the on-screen keyboard comes up for? */
function inEditable(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

/** More than the browser's own bar, which comes and goes, and less than any keyboard. */
const KEYBOARD_PX = 120;
/**
 * The window as it was last seen, and what is known of the keyboard from it.
 *
 * `open` is how tall the window is at each width with no keyboard. That changes,
 * Android can split the screen, so it is learnt again whenever the keyboard cannot
 * be up, with nothing to type into, and whenever it has just gone, which is the
 * window growing by a keyboard. A phone turned with its keyboard up leaves it
 * unknown, and `up` null with it.
 *
 * `putAway` is stricter than not being up: it was SEEN going, and nothing has been
 * typed on it since. A keyboard that covers the window without shrinking it never
 * is, and neither is a Bluetooth one. One made to float looks as if it had gone,
 * until it types.
 */
const seen = {
  width: 0,
  height: 0,
  open: new Map<number, number>(),
  up: false as boolean | null,
  putAway: false,
};
function readKeyboard(): typeof seen {
  const { innerWidth: width, innerHeight: height } = window;
  if (width === seen.width && height === seen.height) return seen;
  const gone = width === seen.width && height - seen.height > KEYBOARD_PX;
  const turned = width !== seen.width && seen.up === false;
  if (gone || turned || !inEditable() || height > (seen.open.get(width) ?? Infinity)) seen.open.set(width, height);
  const open = seen.open.get(width);
  seen.width = width;
  seen.height = height;
  seen.up = open === undefined ? null : open - height > KEYBOARD_PX;
  if (gone) seen.putAway = true;
  else if (seen.up) seen.putAway = false;
  return seen;
}

if (typeof document !== 'undefined') {
  document.addEventListener(
    'keydown',
    (e) => {
      // 229 is what an on-screen keyboard's keys come as, and a real one's never.
      if (e.keyCode === 229) seen.putAway = false;
    },
    true,
  );
}

/** Longer than Android takes to answer a tap that has ended. */
const TAP_ANSWERED_MS = 400;
/** The field that asks for no keyboard, for as long as any of these fingers is down and a while after. */
const quiet = { field: null as HTMLElement | null, fingers: new Set<number>(), timer: 0 };
function onFingerUp(e: PointerEvent): void {
  quiet.fingers.delete(e.pointerId);
  if (quiet.fingers.size > 0) return;
  window.removeEventListener('pointerup', onFingerUp, true);
  window.removeEventListener('pointercancel', onFingerUp, true);
  quiet.timer = window.setTimeout(() => {
    if (quiet.field) quiet.field.inputMode = '';
    quiet.field = null;
  }, TAP_ANSWERED_MS);
}
/**
 * On the way down of a button beside a terminal: leave the keyboard as it is, and
 * the focus in the terminal.
 *
 * Put away, the keyboard leaves the focus where it was, and Android brings it back
 * for a tap anywhere on the page while it is there. So for as long as the tap lasts
 * the field asks for none. One tap can start before the last one is answered.
 */
export function keepKeyboard(e: { pointerId: number; preventDefault: () => void }): void {
  e.preventDefault();
  if (!readKeyboard().putAway || !inEditable()) return;
  window.clearTimeout(quiet.timer);
  quiet.field = document.activeElement as HTMLElement;
  quiet.field.inputMode = 'none';
  quiet.fingers.add(e.pointerId);
  window.addEventListener('pointerup', onFingerUp, true);
  window.addEventListener('pointercancel', onFingerUp, true);
}

/**
 * Is a phone's keyboard up for the terminal, on a window it leaves short?
 *
 * Read off the window having got shorter, because the focus does not tell:
 * Android's Back puts the keyboard away and leaves the focus where it was.
 * `which` is a selector, for whoever cares about one terminal of the two there can
 * be on a tablet.
 */
export function useTerminalKeyboard(which?: string): boolean {
  const short = useIsShort();
  const touch = useMedia('(pointer: coarse)');
  const focused = useTerminalFocused(which);
  const [up, setUp] = useState(() => readKeyboard().up === true);
  useEffect(() => {
    const update = () => setUp(readKeyboard().up === true);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return touch && short && focused && up;
}

/**
 * One subscriber per query, for the life of the module.
 *
 * `useSyncExternalStore` compares the function it was given by IDENTITY and
 * re-subscribes whenever it changes, so building the closure inside the hook
 * meant tearing down and rebuilding a `matchMedia` listener on every render of
 * every component that asks — and some of them render on every scroll. The
 * queries are known at module load, and there are three of them: the two above
 * and `(display-mode: standalone)`, which the settings page asks to find out
 * whether this window IS the installed app. That last one is not a phone
 * question, and `useMedia` is exported for it rather than copied — the
 * subscriber bookkeeping is the part worth having once.
 */
const subscribers = new Map<string, (onChange: () => void) => () => void>();
function subscribe(query: string) {
  let existing = subscribers.get(query);
  if (!existing) {
    existing = (onChange: () => void) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    };
    subscribers.set(query, existing);
  }
  return existing;
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    subscribe(query),
    () => window.matchMedia(query).matches,
    // No server render here, but `useSyncExternalStore` insists on the third
    // argument the moment the first paint could disagree with the store — and
    // "assume desktop" is the answer that renders today's layout unchanged.
    () => false,
  );
}

/** Is the viewport narrow enough that the desktop frame does not fit? */
export function useIsMobile(): boolean {
  return useMedia(MOBILE_QUERY);
}

/** Is it also too short to spend rows on chrome? */
export function useIsShort(): boolean {
  return useMedia(SHORT_QUERY);
}

/**
 * How much of the window the on-screen keyboard is covering, as a CSS variable.
 *
 * `web/index.html` asks for `interactive-widget=resizes-content`, and where that
 * is honoured (Chrome 108+, which is every browser this runs on) the LAYOUT
 * viewport shrinks when the keyboard opens: `100dvh` gets shorter, a `fixed`
 * bottom bar lands above the keys, and nothing here has any work to do. So this
 * exists for the case where it is NOT honoured — an older WebView, a browser
 * that only resizes the visual viewport — and it reports the difference between
 * the two viewports, which is exactly zero in the good case.
 *
 * Written to the document element rather than returned, because the things that
 * need it (the composer, the terminal, the bottom bar) are in three different
 * trees and none of them should re-render sixty times a second while a keyboard
 * animates in. `env(safe-area-inset-bottom)` is a separate quantity and stays in
 * CSS: one is the keyboard, the other is the gesture bar, and a phone can have
 * both.
 *
 * Mounted once, by `App`. Calling it twice would be harmless but pointless.
 */
export function useKeyboardInset(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!vv) return;
    const apply = () => {
      // `offsetTop` matters as well as the height: a page scrolled inside the
      // visual viewport reports a shorter height that is not the keyboard.
      const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      // Under a couple of pixels is rounding, not a keyboard.
      root.style.setProperty('--kb-inset', covered > 2 ? `${Math.round(covered)}px` : '0px');
    };
    apply();
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
    return () => {
      vv.removeEventListener('resize', apply);
      vv.removeEventListener('scroll', apply);
      root.style.removeProperty('--kb-inset');
    };
  }, []);
}

/**
 * Publish an element's height as a CSS variable on `:root`.
 *
 * For the app's own frame — the header and the bottom bar — so that anything
 * drawn OVER a page can stop short of them. A sheet used to be `inset-0` and
 * covered the lot: open the branches on a phone and the app header was gone,
 * with the bell, the gear and the way home in it, for as long as you were
 * looking at a list of branches. It is a layer over the PAGE, not over the app,
 * and this is what lets it say so without every sheet knowing how tall a
 * header is.
 *
 * A variable rather than a returned number because the readers are `fixed`
 * boxes in other trees, and none of them should re-render because a usage
 * widget grew a line. A **callback ref**, so an element that unmounts — the bar
 * hides itself while you type, the header stands aside in landscape — writes
 * its own `0px` on the way out; the observer alone would not, since a box that
 * no longer exists reports nothing.
 */
export function usePublishedHeight(name: string): (el: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null);
  return useCallback(
    (el: HTMLElement | null) => {
      stop.current?.();
      stop.current = null;
      const root = document.documentElement;
      if (!el) {
        root.style.setProperty(name, '0px');
        return;
      }
      const write = () => root.style.setProperty(name, `${Math.round(el.getBoundingClientRect().height)}px`);
      write();
      const observer = new ResizeObserver(write);
      observer.observe(el);
      stop.current = () => {
        observer.disconnect();
        root.style.setProperty(name, '0px');
      };
    },
    [name],
  );
}

/** Above this much scroll the header is always shown: the top of a list is not
 * somewhere anybody is trying to see more of. */
const REVEAL_ABOVE_PX = 48;
/** How far you must scroll DOWN, without changing your mind, to put it away. */
const HIDE_AFTER_PX = 40;
/** And back UP to get it again. Smaller: asking for it should feel immediate. */
const SHOW_AFTER_PX = 24;
/**
 * How long the tally ignores the scroller after folding or unfolding.
 *
 * **Folding the header makes the scroller taller, and a scroller pinned to the
 * bottom answers that by moving.** That move is a scroll event, which the rule
 * below reads as somebody scrolling, which folds or unfolds again: measured on
 * the DT50 as a header oscillating around −8px for as long as the session
 * stayed live. Longer than the 200ms transition, so what is ignored is the
 * whole of the movement the fold itself caused.
 *
 * **The movement it was written for is gone**, since the caller hands the
 * header's pixels back at the top of the scroller (see below): the content
 * grows by exactly what the box grew by, the maximum scroll does not move, and
 * a pinned scroller has nothing to answer. It stays as the guard — nothing else
 * that folding can shake is worth finding out about from a bug report.
 */
const SETTLE_MS = 350;

/**
 * The header steps aside while you read downwards, and comes back the moment
 * you scroll up.
 *
 * A phone reading a conversation has about 500px of window, and a session's
 * header is 80 of them — permanently, for a name you have already read and
 * facts you looked at once. Every app on the device does this, which is the
 * other half of the argument: it is the behaviour a thumb already expects.
 *
 * It measures ACCUMULATED movement in one direction rather than each event's
 * delta, so a momentum scroll that wobbles a pixel the other way does not flap
 * the header in and out. Above `REVEAL_ABOVE_PX` it is always shown: at the top
 * of a conversation there is nothing being scrolled away from.
 *
 * Returns the flag, the handler to put on the scroller, and a way to ask for
 * the header back — something inside it taking the focus, say. The caller owns
 * how "hidden" is drawn; here it is a negative margin, which lets the
 * conversation grow into the space instead of sliding under a floating bar.
 *
 * **And whoever draws it owes the conversation those pixels back at the top of
 * the scroller**, or the fold moves the page under the reader: the scroll
 * offset does not change, but the box it is measured from rises by the header's
 * height. `SessionViewPage` pays it with a `margin-top` on the scroller's
 * content, transitioned in step with this one, and the note there is the whole
 * of why it may not be a spacer box instead.
 */
export function useHideOnScroll(active: boolean): {
  hidden: boolean;
  onScroll: (e: { currentTarget: HTMLElement }) => void;
  reveal: () => void;
} {
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);
  const run = useRef(0);
  /** Until when the scroller is the fold's own doing rather than a reader's. */
  const settled = useRef(0);
  useEffect(() => {
    if (!active) setHidden(false);
  }, [active]);
  useEffect(() => {
    settled.current = Date.now() + SETTLE_MS;
  }, [hidden]);
  const onScroll = useCallback(
    (e: { currentTarget: HTMLElement }) => {
      const y = e.currentTarget.scrollTop;
      const dy = y - lastY.current;
      lastY.current = y;
      if (!active) return;
      // Still settling after the last change of mind: the movement being
      // reported is the one the fold made, so it decides nothing.
      if (Date.now() < settled.current) {
        run.current = 0;
        return;
      }
      if (y <= REVEAL_ABOVE_PX) {
        run.current = 0;
        setHidden(false);
        return;
      }
      // A change of direction starts the tally again, which is what makes one
      // decisive flick enough and a jittery one not enough.
      if (dy > 0 !== run.current > 0) run.current = 0;
      run.current += dy;
      if (run.current > HIDE_AFTER_PX) setHidden(true);
      else if (run.current < -SHOW_AFTER_PX) setHidden(false);
    },
    [active],
  );
  // Whatever asked for it also resets the tally: otherwise the next flick
  // downwards would arrive with a run already banked and hide it at once.
  const reveal = useCallback(() => {
    run.current = 0;
    setHidden(false);
  }, []);
  return { hidden, onScroll, reveal };
}

/**
 * Is the caret in something you type into?
 *
 * Which is the only reliable way to ask "is the on-screen keyboard up".
 * `--kb-inset` cannot answer it: where `interactive-widget=resizes-content` is
 * honoured the layout viewport shrinks instead, so the two viewports agree and
 * the inset is correctly 0 — the keyboard is there and nothing measures it.
 *
 * What it is for is the bottom bar. With the keyboard open the window is barely
 * 300px tall, and a row of navigation between the field and the keys is 56px of
 * the wrong thing: nobody reaches for another tab in the middle of typing a
 * search. `focusin`/`focusout` on the document rather than a React handler
 * because the fields are in a dozen components and the bar is in none of them.
 */
export function useIsTyping(): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const update = () => setTyping(inEditable());
    // `focusout` fires before the new element has focus, so the answer is read
    // on the next frame — otherwise every move from one field to the next would
    // flash the bar back for a frame.
    const onOut = () => requestAnimationFrame(update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', onOut);
    update();
    return () => {
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', onOut);
    };
  }, []);
  return typing;
}

/**
 * The hardware Back button closes the sheet that is open, instead of leaving
 * the page.
 *
 * **Every layer that CAN be a route is one** — `/more`, the session's own file
 * and subagent columns, which live in the URL already. Back needs nothing
 * invented for those. This is for the rest: a filter sheet, a notifications
 * sheet, a dialog — layers whose state is a `useState` and which have no
 * business in anybody's history or in a shared link.
 *
 * What it does is push a MARKER onto the entry we are already standing on: same
 * URL, same router state object with one key added, so react-router's own index
 * bookkeeping is untouched and no navigation happens. Back then pops the marker,
 * `popstate` fires and the sheet closes; nothing else in the app notices,
 * because the location never changed.
 *
 * Two ways out and both are handled. Closed with its own ✕: the marker is still
 * the entry we stand on, so the cleanup takes it off with `history.back()`.
 * Closed by NAVIGATING from inside it — tapping a notification, say: something
 * has pushed on top of the marker, `history.state` is no longer ours, and going
 * back would undo that navigation, so the cleanup leaves it alone. The buried
 * marker then behaves exactly like the entry beneath it — same URL — so the
 * worst it can cost is one Back press that appears to do nothing, on a path
 * where the alternative was undoing the tap the user had just made.
 *
 * A no-op above the phone breakpoint, where sheets are panels and Escape is
 * already the way out. Unless `wideToo`: a phone on its side is above it, and
 * what covers the page there still has Back to answer to.
 */
/**
 * The layers currently holding a marker, innermost last.
 *
 * A stack and not a listener each, because several can be open at once — a file
 * over a subagent's transcript over the inspector — and one Back must close ONE
 * of them. With a `popstate` listener per layer, every open layer answered the
 * same event and a single press closed the lot.
 *
 * Module scope rather than a context: there is one history object, so there is
 * one stack, and a provider would only be a way of accidentally having two.
 */
const sheetStack: Array<{ key: string; dismiss: () => void; rearm: () => void; owe: () => void }> = [];

/**
 * Are we inside the task of a user gesture right now?
 *
 * Chrome's back-button-trap defence marks a same-document history entry
 * skippable unless it was pushed **during** a gesture's own dispatch, and
 * `navigator.userActivation.isActive` is NOT that question: it stays true for
 * seconds afterwards, so a push from a promise callback passes the check and is
 * skipped anyway. That was the terminal: it fills the window when its start
 * request comes back, the marker went on the stack, `isActive` said yes, and
 * Back stepped over the entry and left the session with a terminal covering it.
 *
 * So the answer is kept here instead, from the events themselves. React flushes
 * a discrete event synchronously — handler, render and layout effects all inside
 * the dispatch — so a sheet opened by a tap sees a depth above zero, and one
 * opened by anything else sees zero and waits for the next touch to carry it.
 *
 * `click` as well as `pointerdown` because that is the one React treats as
 * discrete.
 *
 * **The credit outlives the dispatch by `GESTURE_CREDIT_MS`, and that is the
 * correction that cost a bug.** It used to be given back from a task of its
 * own — "the first moment the dispatch is certainly over" — which is stricter
 * than anything Chrome asks for, and it broke every layer whose openness lives
 * in the URL: `setSearchParams` lands in a router transition, so the render and
 * its layout effects run in a LATER task, find the depth back at zero, and wait
 * for a gesture that never comes. On the device, Back then left the Git tab for
 * the session list instead of closing the commit that was open.
 *
 * What Chrome actually does was measured on the DT50 rather than reasoned
 * about: a marker pushed 0 ms, 16 ms and 120 ms after a real tap was **honoured
 * every time** — the entry is skippable for want of user ACTIVATION, not for
 * being a task late. The paragraph above still holds for the case it was
 * written for, because that one is seconds late, not milliseconds.
 */
let gestureDepth = 0;

/**
 * How long a tap goes on counting as the thing that opened a layer.
 *
 * Long enough for a router transition to render on this device, and far short
 * of the case the waiting path exists for — the embedded terminal, which fills
 * the window when its `start` request comes back seconds later and must still
 * ride the next touch.
 */
const GESTURE_CREDIT_MS = 400;

/**
 * Counted from module load, and that is the part that has to be right: a
 * listener installed from inside the effect is installed DURING the gesture
 * that opened the layer, so it has already missed it, and the first sheet of
 * every page would sit there waiting for a second touch that never comes.
 */
if (typeof document !== 'undefined') {
  const mark = () => {
    gestureDepth++;
    setTimeout(() => {
      gestureDepth--;
    }, GESTURE_CREDIT_MS);
  };
  // **`click`, not `pointerdown`**, and that is the second thing this had to
  // learn. Chrome grants the activation on the click — for a tap, at the point
  // the finger lifts — so a marker pushed from a `pointerdown` listener is
  // pushed BEFORE the gesture counts, and is skipped exactly like one pushed
  // from a timer. Measured on the DT50: the entry was there, `history.length`
  // grew, and the system Back stepped over it every time.
  document.addEventListener('click', mark, true);
  document.addEventListener('keyup', mark, true);
  // One listener for the life of the page, rather than one attached while
  // layers are open. It has to outlive the stack, because the stack going empty
  // is exactly when this module takes a marker off with `history.back()` — and
  // that press has to be swallowed rather than acted on.
  window.addEventListener('popstate', popTopSheet);
}

/**
 * Pops this module caused itself, which must dismiss nothing.
 *
 * A layer closed by its own ✕ takes its marker off with `history.back()`, and
 * that fires `popstate` like any other. Without this the press we made
 * ourselves would close the layer UNDERNEATH — the inspector vanishing because
 * the menu on top of it was tidying up after itself.
 */
let selfPops = 0;

/**
 * Take off the marker we are standing on if no layer owns it any more.
 *
 * One is left buried when a layer opens in the same gesture another closes in,
 * which is what tapping a panel inside the session sheet does. It would be a
 * press of Back that appears to do nothing; the entry underneath carries the
 * same URL by construction, so nothing on screen changes. There can be several,
 * one under another, and each pop asks again ([popTopSheet]).
 */
function spendOrphans() {
  if (selfPops > 0) return;
  const { chSheet } = (window.history.state ?? {}) as { chSheet?: string };
  if (!chSheet || sheetStack.some((layer) => layer.key === chSheet)) return;
  selfPops++;
  window.history.back();
}

function popTopSheet() {
  if (selfPops > 0) selfPops--;
  else sheetStack.pop()?.dismiss();
  spendOrphans();
  payOwed();
}

/**
 * Markers a tap has already paid for, that could not be pushed there and then:
 * a pop of ours was still on its way, and a push would have landed in the middle
 * of it. Pushed when it lands, if the tap still counts by then; if not, each
 * layer is waiting for the next one anyway.
 *
 * Nor while a page is waiting to be replaced (`replaceUnderSheets`): it tells
 * that it has landed by not standing on a marker, and one pushed first would
 * leave it waiting for the next Back.
 */
const owed = new Set<() => void>();
let replacing = 0;
function payOwed() {
  if (selfPops > 0 || replacing > 0) return;
  const pushes = [...owed];
  owed.clear();
  if (gestureDepth > 0) for (const push of pushes) push();
}

/**
 * Replace the PAGE, with a layer open over it.
 *
 * A replace works on the entry we are standing on, and with a layer open that is
 * its marker: the page underneath would survive, and Back would go to it. So the
 * markers come off first, and the replace waits for that to land. A layer of the
 * app's own outlives the page, and gets another marker on the next gesture.
 *
 * `staying`: the page is the same one after it, and so are the layers, so they
 * get their markers back from the tap that asked for this.
 */
export function replaceUnderSheets(replace: () => void, staying = false): void {
  const layers = sheetStack.splice(0);
  if (layers.length === 0) {
    replace();
    return;
  }
  for (const layer of layers) layer.rearm();
  selfPops++;
  replacing++;
  window.addEventListener('popstate', function landed() {
    // Still on a marker: an orphan, being spent.
    if (onMarker()) return;
    window.removeEventListener('popstate', landed);
    replacing--;
    replace();
    if (staying) for (const layer of layers) layer.owe();
    payOwed();
  });
  window.history.go(-layers.length);
}

/**
 * A layer whose openness is in the URL, and which PUSHED the entry it is on.
 *
 * It needs no marker: Back pops that entry and the router closes the layer. But
 * it does have to be counted, because every press of Back closes the top of the
 * stack — and with this one missing from it, the press that took a file away
 * took the panel under it as well.
 */
export function useRouteLayer(active: boolean): void {
  // At every width: the entry is in the history of a phone turned on its side
  // too, and there it is a terminal's layer that would be taken for the top.
  useLayoutEffect(() => {
    if (!active) return;
    const entry = { key: '', dismiss: () => {}, rearm: () => {}, owe: () => {} };
    sheetStack.push(entry);
    return () => {
      const at = sheetStack.indexOf(entry);
      if (at !== -1) sheetStack.splice(at, 1);
    };
  }, [active]);
}

/** Whether the entry we are standing on is some layer's marker. */
export function onMarker(): boolean {
  return !!(window.history.state as { chSheet?: string } | null)?.chSheet;
}

/**
 * `covered`: something this layer is UNDER is up, and it is not a layer of this
 * hook's. A marker that has not been pushed yet waits until it is gone. Pushed
 * over what covers it, Back would close the layer nobody can see and leave the
 * one they are looking at — and a waiting marker is pushed by the next tap,
 * which is very likely the one on the cover's own ✕.
 */
export function useBackDismiss(active: boolean, onDismiss: () => void, wideToo = false, covered = false): void {
  const hasBack = useIsMobile() || wideToo;
  const latest = useRef(onDismiss);
  latest.current = onDismiss;
  const under = useRef(covered);
  under.current = covered;
  const uncovered = useRef(() => {});
  // **A LAYOUT effect, and that is not a detail.** Chrome on Android skips
  // history entries a page pushed without a user gesture — its defence against
  // back-button traps — and a passive `useEffect` runs in a later task, by
  // which time the credit for the tap has expired. The entry is still there
  // (`history.back()` from script finds it) but the system Back button steps
  // straight over it, which looked exactly like the sheet ignoring Back and
  // leaving the page. A click is a discrete event, so React flushes the render
  // and the layout effects inside the same task as the tap; the push lands with
  // the gesture still counted and the entry stops being skippable.
  useLayoutEffect(() => {
    if (!hasBack || !active) return;
    const key = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const entry = {
      key,
      dismiss: () => latest.current(),
      // On top of whatever the new page opened with: this one is drawn over it.
      // Both ride the same gesture, so this one takes its turn a task later.
      rearm: () => {
        pushed = false;
        onGesture = () => {
          if (under.current) return;
          stopWaiting();
          setTimeout(() => {
            if (!closed) push();
          }, 0);
        };
        waitForGesture();
      },
      owe: () => owed.add(pushOwed),
    };
    let pushed = false;
    let closed = false;

    const push = () => {
      if (pushed) return;
      pushed = true;
      const under = window.history.state as Record<string, unknown> | null;
      window.history.pushState({ ...under, chSheet: key }, '');
      sheetStack.push(entry);
      stopWaiting();
    };

    const pushOwed = () => {
      if (!closed && !under.current) push();
    };

    // **Some layers do not open on a tap**, and those are the ones that made
    // this necessary: the embedded terminal fills the window when its `start`
    // request comes back, seconds after the button was pressed. A marker pushed
    // there is pushed outside any gesture's dispatch, and Chrome skips it — so
    // it waits for a gesture it can ride instead, which in practice is the
    // first tap into the terminal. That is what somebody does with a terminal.
    let onGesture = () => {
      if (!under.current) push();
    };
    const stopWaiting = () => {
      document.removeEventListener('click', onGesture, true);
      document.removeEventListener('keyup', onGesture, true);
    };
    const waitForGesture = () => {
      document.addEventListener('click', onGesture, true);
      document.addEventListener('keyup', onGesture, true);
    };
    if (gestureDepth > 0 && !under.current) push();
    else waitForGesture();
    // The tap that took the cover away counts for this one.
    uncovered.current = () => {
      entry.owe();
      payOwed();
    };

    return () => {
      closed = true;
      owed.delete(pushOwed);
      uncovered.current = () => {};
      stopWaiting();
      if (!pushed) return;
      const at = sheetStack.indexOf(entry);
      if (at !== -1) sheetStack.splice(at, 1);
      /**
       * Closed by its own control rather than by Back: the marker is still the
       * entry we stand on, so take it off. Not if something has pushed on top of
       * it — going back would undo that navigation.
       *
       * **A task later, and that is not tidiness.** A layer can open in the very
       * gesture that closes this one — tapping a panel in the session sheet
       * closes the sheet and opens the panel — and the new layer pushes its
       * marker AFTER this cleanup runs, on top of ours. Taking ours off then
       * would take theirs instead, and the panel would open and vanish. Read a
       * task later, the state says whether that happened: a marker with an owner
       * is left alone, ours buried under it included.
       */
      setTimeout(spendOrphans, 0);
    };
  }, [hasBack, active]);
  useLayoutEffect(() => {
    if (!covered) uncovered.current();
  }, [covered]);
}

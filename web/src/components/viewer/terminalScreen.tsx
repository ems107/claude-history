import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PromptBoxStatus, TerminalServerMessage } from '@claude-history/shared';
import { ArrowIcon, EnterIcon, PasteIcon } from '../icons.tsx';
import { mainButton, quietButton } from './TerminalFooter.tsx';
import { ACCENT_EVENT } from '../../lib/appIdentity.ts';
import { bindSoftKeyboard, type SoftKeyboard } from '../../lib/softKeyboard.ts';
import { pressFeedback, stepFeedback } from '../../lib/haptics.ts';
import { keepKeyboard } from '../../lib/mobile.ts';
import { getTerminalFontSize, stepTerminalFontSize, useTerminalFontSize } from '../../lib/terminalPrefs.ts';

/**
 * A pseudo-terminal of the server's, drawn in the page: the xterm, its socket,
 * and the keys a phone does not have.
 *
 * Shared by the embedded Claude terminal and the PowerShells. What each panel
 * does around it — when it opens, collapses or closes — is its own business.
 */

/**
 * The colours xterm is given, read from the page's own custom properties rather
 * than written twice. The ANSI sixteen are xterm's defaults with the app's
 * accent in the two places a CLI actually shows one — anything more would be a
 * second theme to keep in step with the first.
 *
 * Read at construction AND again on `ACCENT_EVENT`, because the accent is a
 * setting now: xterm consults a theme when it is handed one and never
 * afterwards, so an open terminal would otherwise keep the previous colour in
 * its cursor until it was closed and reopened. Every value here has to be
 * something xterm's own parser accepts — which is why `--accent-dim` is a hex
 * and not the `color-mix()` it reads like everywhere else (`dimLogoColor`).
 */
function themeFrom(el: HTMLElement): Record<string, string> {
  const style = getComputedStyle(el);
  const v = (name: string, fallback: string): string => style.getPropertyValue(name).trim() || fallback;
  return {
    background: v('--bg', '#0f1115'),
    foreground: v('--text', '#d7dde6'),
    cursor: v('--accent', '#d97757'),
    cursorAccent: v('--bg', '#0f1115'),
    selectionBackground: v('--accent-dim', '#a05a44'),
  };
}

/**
 * The keys a terminal needs and a phone keyboard does not have.
 *
 * Esc, Tab, Ctrl and the arrows are not conveniences here: without them a CLI
 * cannot be answered at all — no interrupt, no menu dismissed, no history
 * walked, no completion. `|`, `~` and `/` are on the soft keyboard's second page
 * and used constantly, so they are worth a tap each.
 *
 * Everything goes through `term.input()`, which is xterm's own way of saying
 * "this arrived from the user": it fires `onData`, so it takes the same path up
 * the socket as a keystroke, sticky Ctrl and all, and nothing here needs to know
 * a socket exists.
 *
 */
interface Key {
  label: ReactNode;
  data: string;
  title: string;
}

const ESC: Key = { label: 'Esc', data: '\u001b', title: 'Escape' };
const TAB: Key = { label: 'Tab', data: '\t', title: 'Tab — completion, and Shift+Tab cycles the CLI’s modes' };
/** The one that sends: the keyboard's own breaks the line where this is drawn. */
const ENTER: Key = { label: 'Enter', data: '\r', title: 'Enter — sends the prompt, or confirms a menu' };
const UP: Key = { label: <ArrowIcon className="size-[18px]" />, data: '\u001b[A', title: 'Up — the previous command' };
const DOWN: Key = { label: <ArrowIcon className="size-[18px] rotate-180" />, data: '\u001b[B', title: 'Down' };
const LEFT: Key = { label: <ArrowIcon className="size-[18px] -rotate-90" />, data: '\u001b[D', title: 'Left' };
const RIGHT: Key = { label: <ArrowIcon className="size-[18px] rotate-90" />, data: '\u001b[C', title: 'Right' };
const INTERRUPT: Key = { label: '^C', data: '\u0003', title: 'Ctrl+C — interrupt' };
const PIPE: Key = { label: '|', data: '|', title: 'Pipe' };
const TILDE: Key = { label: '~', data: '~', title: 'Tilde' };
const SLASH: Key = { label: '/', data: '/', title: 'Slash — Claude Code’s commands' };

/** The three the bar holds for the next key. See [applyMods]. */
type Mod = 'ctrl' | 'alt' | 'shift';
type Mods = Record<Mod, boolean>;
const NO_MODS: Mods = { ctrl: false, alt: false, shift: false };

/** Shift's own sequence for the keys that have one. */
const SHIFTED: Record<string, string> = {
  '\t': '\u001b[Z', // back-tab
  '\u001b[A': '\u001b[1;2A',
  '\u001b[B': '\u001b[1;2B',
  '\u001b[C': '\u001b[1;2C',
  '\u001b[D': '\u001b[1;2D',
};

/**
 * Enter with shift, which the CLI reads as a newline.
 *
 * The one shifted form that is CONDITIONAL, which is why it is not in [SHIFTED]
 * with the others: it may only be sent while the program has asked to hear
 * about modifiers, because one that has not gets it as text typed into its
 * prompt. Both places a Shift+Enter can come from read it here — a real
 * keyboard's chord, caught before xterm can flatten it to a CR, and the bar's
 * armed Shift on an [ENTER] — and the measurement behind the encoding is where
 * that chord is caught, further down.
 */
export const SHIFT_ENTER_KITTY = '\u001b[13;2u';
/**
 * The same chord for a PowerShell, as win32-input-mode key records (down, up).
 * It is the pseudo-console that asked for modifiers there, not a CLI that reads
 * kitty, and PSReadLine was measured printing the kitty form as text.
 */
export const SHIFT_ENTER_WIN32 = '\u001b[13;28;13;1;16;1_\u001b[13;28;13;0;16;1_';

/**
 * The font xterm is asked for.
 *
 * It is not taste, and the last entry is not decoration either. The CLI draws
 * its logo and its panels out of block and box-drawing characters, and those
 * only line up in a font whose cell the glyphs were cut for — while
 * `ch-terminal-symbols` is 5 KB of Noto Sans Symbols 2 at the END of the
 * stack, holding the handful of glyphs an Android device turns out not to
 * have (`web/src/fonts/README.md`). CSS fallback is per CHARACTER, so it is
 * reached only for a glyph none of the others could draw.
 */
const TERMINAL_FONT =
  "'Cascadia Mono', 'Cascadia Code', Consolas, ui-monospace, 'Courier New', 'ch-terminal-symbols', monospace";

/**
 * Is this `onData` really a KEY?
 *
 * Not everything that leaves xterm is one. With focus tracking on it reports
 * every focus in and out (`ESC [ I` / `ESC [ O`), and with mouse reporting on —
 * which Claude Code turns on — every tap, drag and synthetic wheel goes out as
 * an SGR mouse report. An armed modifier applied to one of those is a modifier
 * silently spent on something the user did not press: measured on the DT50 as
 * Alt arming, the keyboard closing, and the ESC landing on the focus report
 * instead of on the next key.
 */
function isKeystroke(data: string): boolean {
  if (data === '\u001b[I' || data === '\u001b[O') return false;
  return !data.startsWith('\u001b[<') && !data.startsWith('\u001b[M');
}

/**
 * Can this move the program's cursor? A click can, and an arrow, which is also
 * what xterm turns the wheel into for a full-screen program that asked for no
 * mouse. A wheel or a move reported as such cannot.
 */
const movesCursor = (data: string): boolean => /^\u001b(?:\[<\d;|[[O][A-D])/.test(data);

/**
 * What the armed modifiers turn the next keystroke into.
 *
 * A phone keyboard has none of these, and without them a CLI is unusable: no
 * interrupt, no chords, and no Shift+Tab — which in Claude Code is how you
 * cycle its modes, so it is not an edge case. Sticky rather than held, because
 * there is nothing to hold: they arm, the next key goes through changed, and
 * they disarm themselves.
 *
 * Applied in the order a terminal encodes them. **Shift first**, because it
 * changes the key itself — a real back-tab or an arrow with its modifier
 * parameter, a newline for an Enter, and for an ordinary character the capital.
 * **Then Ctrl**, which is the letter's own code with the top three bits
 * cleared, exactly as the keyboard does it. **Then Alt**, which is an ESC in
 * front of whatever came out of the other two, which is how every terminal has
 * sent Meta since before it was called Alt.
 *
 * Anything that is not a single character and has no shifted form of its own
 * passes through untouched, and still disarms them: Ctrl plus an escape
 * sequence is not what a bar like this is for.
 *
 * **The CR is the one that needs an answer from outside**, which is what
 * `shiftEnter` is — null while the program has not asked: Shift+Enter has a
 * sequence of its own and
 * it may only be sent while the program has asked to hear about modifiers, so
 * the answer the server gave us has to reach this far. With that gate shut a
 * shifted CR stays a bare CR and the prompt is submitted, which is exactly what
 * a real keyboard's Shift+Enter does on such a program — the two paths agree by
 * construction rather than by coincidence.
 */
function applyMods(data: string, mods: Mods, shiftEnter: string | null): string {
  let out = data;
  if (mods.shift) {
    // Before the two below, and before them for a reason: a CR is one character
    // long, so without this it reaches the `toUpperCase` and comes out a CR —
    // unchanged, unremarked, and submitting the prompt.
    if (out === '\r' && shiftEnter) out = shiftEnter;
    else if (SHIFTED[out]) out = SHIFTED[out];
    else if (out.length === 1) out = out.toUpperCase();
  }
  if (mods.ctrl && out.length === 1) {
    const code = out.toUpperCase().charCodeAt(0);
    if (code >= 63 && code <= 95) out = String.fromCharCode(code & 31);
  }
  if (mods.alt) out = `\u001b${out}`;
  return out;
}

/**
 * Paste, on a page that cannot read the clipboard.
 *
 * `navigator.clipboard` is `[SecureContext]` and this app is served over plain
 * HTTP on a LAN ([AI_REMOTE_ACCESS.md]), so it does not exist here at all. On a
 * desktop that costs nothing — Ctrl+V is a browser command and xterm's own
 * paste listener takes it — but a phone has no Ctrl+V, and long-pressing the
 * terminal lands on xterm's canvas rather than on a text field.
 *
 * So the paste goes somewhere it CAN happen: a real textarea, which Android's
 * own long-press menu will paste into. What arrives is handed to the terminal
 * the way a paste would be, and the box goes away.
 */
export function PasteBox({ onSend, onCancel }: { onSend: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-[var(--border)] bg-[var(--bg-raised)] p-2">
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        placeholder="Long-press here and choose Paste, then Send"
        className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-dim)] focus:border-[var(--accent-dim)]"
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onPointerDown={pressFeedback}
          onClick={onCancel}
          className={`${quietButton} flex-1`}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={text === ''}
          onPointerDown={pressFeedback}
          onClick={() => onSend(text)}
          className={`${mainButton} flex-1`}
        >
          Send to the terminal
        </button>
      </div>
    </div>
  );
}

/** How long a key is held before it repeats, and how often it does. */
const REPEAT_AFTER_MS = 400;
const REPEAT_EVERY_MS = 60;

/** What a key looks like: what it types, what it does, or the one that sends. */
type Tone = 'types' | 'does' | 'sends';
const TONE: Record<Tone, string> = {
  types: 'bg-[var(--border)] text-[17px] text-[var(--text)]',
  does: 'bg-[var(--bg-hover)] text-xs text-[var(--text)]/80',
  sends: 'bg-[var(--accent)] text-[11px] text-[var(--accent-ink)]',
};

/**
 * One key on the accessory bar.
 *
 * **It fires on the way UP**, with the finger still on it, so a press that lands
 * on the wrong key can be slid off it. The way down leaves the phone's keyboard as
 * it is ([keepKeyboard]). Not a `click`, which a slow press on Android does not end in. A key
 * that `repeats` goes on firing while it is held, as an arrow does on any
 * keyboard.
 */
function TerminalKey({
  children,
  title,
  tone = 'does',
  active = false,
  repeats = false,
  className = 'h-10',
  onPress,
}: {
  children: ReactNode;
  title: string;
  tone?: Tone;
  /** A modifier that is held for the next key. */
  active?: boolean;
  repeats?: boolean;
  className?: string;
  onPress: () => void;
}) {
  const press = useRef<{ id: number; timer?: number; repeated: boolean } | null>(null);
  const [pressed, setPressed] = useState(false);
  const latest = useRef(onPress);
  latest.current = onPress;
  const end = () => {
    window.clearTimeout(press.current?.timer);
    press.current = null;
    setPressed(false);
  };
  useEffect(() => () => window.clearTimeout(press.current?.timer), []);
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active || undefined}
      onPointerDown={(e) => {
        keepKeyboard(e);
        if (e.button !== 0) return;
        end();
        // A mouse let go of outside the key would never be heard otherwise.
        e.currentTarget.setPointerCapture(e.pointerId);
        const mine: NonNullable<typeof press.current> = { id: e.pointerId, repeated: false };
        press.current = mine;
        setPressed(true);
        pressFeedback();
        if (!repeats) return;
        const again = () => {
          mine.repeated = true;
          stepFeedback();
          latest.current();
          mine.timer = window.setTimeout(again, REPEAT_EVERY_MS);
        };
        mine.timer = window.setTimeout(again, REPEAT_AFTER_MS);
      }}
      onPointerMove={(e) => {
        if (press.current?.id !== e.pointerId) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) end();
      }}
      onPointerUp={(e) => {
        const mine = press.current;
        end();
        if (mine?.id === e.pointerId && !mine.repeated) onPress();
      }}
      onPointerCancel={end}
      // Without the capture the release may never be heard, and it would repeat for ever.
      onLostPointerCapture={end}
      onContextMenu={(e) => e.preventDefault()}
      // A press with no pointer: a keyboard's Space on it, a screen reader.
      onClick={(e) => {
        if (e.detail === 0) onPress();
      }}
      className={`flex min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg font-medium shadow-[0_1px_0_rgb(0_0_0/0.4)] select-none ${
        active ? 'bg-[var(--accent)]/25 text-xs text-[var(--accent)]' : TONE[tone]
      } ${pressed ? 'translate-y-px shadow-none brightness-125' : ''} ${className}`}
    >
      {children}
    </button>
  );
}

const MOD_TITLE: Record<Mod, string> = {
  ctrl: 'Ctrl — the next key goes through as a control code',
  alt: 'Alt — the next key is sent with an Escape in front of it, which is what Meta is',
  shift: 'Shift — the next key is sent shifted: Tab becomes back-tab, Enter a newline, an arrow carries the modifier',
};

/**
 * The keys, all of them in sight: two rows of seven, with the arrows where a
 * keyboard has them, and the Enter beside both, because it is the one that sends.
 */
export function TerminalKeys({
  onKey,
  mods,
  onMod,
  onPaste,
}: {
  onKey: (data: string) => void;
  mods: Mods;
  onMod: (mod: Mod) => void;
  onPaste: () => void;
}) {
  const key = (k: Key, tone: Tone = 'does') => (
    <TerminalKey title={k.title} tone={tone} onPress={() => onKey(k.data)}>
      {k.label}
    </TerminalKey>
  );
  const arrow = (k: Key) => (
    <TerminalKey title={k.title} tone="types" repeats onPress={() => onKey(k.data)}>
      {k.label}
    </TerminalKey>
  );
  const mod = (m: Mod, label: string) => (
    <TerminalKey title={MOD_TITLE[m]} active={mods[m]} onPress={() => onMod(m)}>
      {label}
    </TerminalKey>
  );
  return (
    <div className="flex shrink-0 touch-none gap-1.5 border-t border-[var(--border)] bg-[var(--bg-raised)] px-2.5 pt-2 pb-1.5">
      <div className="grid min-w-0 flex-1 grid-cols-7 gap-1.5">
        {key(ESC)}
        {mod('ctrl', 'Ctrl')}
        {mod('alt', 'Alt')}
        {key(SLASH, 'types')}
        {key(PIPE, 'types')}
        {arrow(UP)}
        <TerminalKey
          title="Paste — opens a box to paste into, because a page served over plain HTTP cannot read the clipboard"
          onPress={onPaste}
        >
          <PasteIcon className="size-[18px]" />
        </TerminalKey>
        {key(TAB)}
        {mod('shift', 'Shift')}
        {key(INTERRUPT)}
        {key(TILDE, 'types')}
        {arrow(LEFT)}
        {arrow(DOWN)}
        {arrow(RIGHT)}
      </div>
      <TerminalKey title={ENTER.title} tone="sends" className="w-14 shrink-0" onPress={() => onKey(ENTER.data)}>
        <EnterIcon className="size-[22px]" />
        {ENTER.label}
      </TerminalKey>
    </div>
  );
}

export interface TerminalScreenOptions {
  /** There is a terminal to draw. False disposes the xterm. */
  active: boolean;
  /** The socket to attach to. */
  path: string;
  /** Changes with the program inside: the server attaches a socket to one, and not to the next. */
  program?: string | null;
  mobile: boolean;
  /** Take the keys as soon as there is an xterm to type into. */
  autoFocus: boolean;
  /** What Shift+Enter is sent as, once the program has asked to hear about modifiers. */
  shiftEnter: string;
  /**
   * The on-screen keyboard's Enter breaks the line, and only the bar's sends. For
   * a program one writes to, and not for a shell, where a line is a command.
   */
  keyboardEnterBreaks?: boolean;
  /** Something to say, or null once it no longer holds. */
  onError: (message: string | null) => void;
  /** The server said this terminal changed: its status has to be read again. */
  onStale: () => void;
  /** What the CLI's prompt box holds, on every change, and null while it is not known. */
  onPromptBox?: (box: PromptBoxStatus | null) => void;
}

/**
 * Stop filling the page when it goes to something in the conversation, which a
 * terminal that fills it covers: a link in a panel, the find bar. `to` changes
 * every time that happens.
 */
export function useGiveWay(to: string | undefined, giveWay: () => void) {
  const last = useRef(to);
  const latest = useRef(giveWay);
  latest.current = giveWay;
  useEffect(() => {
    if (last.current === to) return;
    last.current = to;
    latest.current();
  }, [to]);
}

export function useTerminalScreen({ active, path, program, mobile, autoFocus, shiftEnter, keyboardEnterBreaks = false, onError, onStale, onPromptBox }: TerminalScreenOptions) {
  // Through a ref: a parent that passes a new closure per render must not cost a
  // new socket per render.
  const callbacks = useRef({ onError, onStale, onPromptBox });
  callbacks.current = { onError, onStale, onPromptBox };
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const softKeyboardRef = useRef<SoftKeyboard | null>(null);
  /**
   * The size of the type, which is NOT a panel's to keep.
   *
   * Subscribed rather than held: it is one answer for every terminal in the
   * browser, so the button that changes it is in each panel but the value lives
   * in [terminalPrefs] and every terminal there is redraws off the same store —
   * this tab's, the next tab's, and the one opened tomorrow.
   */
  const fontSize = useTerminalFontSize();
  /**
   * Ctrl, Alt and Shift, held for the next key. See [applyMods] for what each
   * of them does to it.
   *
   * A ref as well as state because the transform happens inside `term.onData`,
   * which is set up once by an effect that must not depend on it.
   */
  const [mods, setMods] = useState<Mods>(NO_MODS);
  const modsRef = useRef<Mods>(NO_MODS);
  const armMod = useCallback((mod: Mod) => {
    const next = { ...modsRef.current, [mod]: !modsRef.current[mod] };
    modsRef.current = next;
    setMods(next);
  }, []);
  /**
   * The keys go to the terminal as soon as there is one to type into.
   *
   * Set by the start that asked for it — the button, or `autoStart` — and never
   * by a mount: arriving at a session that already has one running is READING,
   * and taking the focus there would take Ctrl+F and Escape away from a page
   * somebody is only looking at ([isFromTerminal]). It cannot be done at the
   * moment of the click either, because until the panel is open there is no
   * xterm to focus — so the intention waits here until there is one.
   */
  const focusOnOpen = useRef(autoFocus);
  /**
   * Whether the program inside has asked to be told about modifiers, which is
   * what makes Shift+Enter a key of its own rather than another Enter.
   *
   * Told to us by the SERVER, on attach and whenever it changes: the sequence
   * that asks for it is sent once at startup and the replayed backlog is
   * bounded, so the browser can only read it off the stream on a terminal young
   * enough still to have it — which is a fix that works until the first reload.
   * The reasoning, and the two protocols involved, live where the reading is
   * done ([server/src/core/terminalScreen.ts]).
   */
  const enhancedKeysRef = useRef(false);
  /**
   * Only where the bar is, which has the Enter that sends. A phone on its side is
   * a desktop here and has no bar, so there the keyboard's Enter is the only one.
   *
   * A Bluetooth keyboard's breaks the line too: Chrome gives both keys the same
   * event, `code` included.
   */
  const enterBreaks = keyboardEnterBreaks && mobile && window.matchMedia('(pointer: coarse)').matches;
  const enterBreaksRef = useRef(enterBreaks);
  enterBreaksRef.current = enterBreaks;
  /**
   * The socket comes back on its own, and these two are how.
   *
   * A dropped line is not always somebody leaving — the wifi blinks, the laptop
   * suspends, the phone is locked — and until this the panel simply froze until
   * it was remounted or the page reloaded. That was already a nuisance; with the
   * server closing an unattached terminal on a session that never became a
   * conversation ([UNBORN_GRACE_MINUTES]), it is the difference between a blip
   * and a terminal that is gone when you come back.
   *
   * The count lives in a REF and only the tick is state: resetting the attempt
   * counter through `setState` inside `onopen` would re-run the effect and tear
   * down the socket that had just succeeded.
   */
  const attemptRef = useRef(0);
  const [reconnect, setReconnect] = useState(0);

  /**
   * Build the xterm once and keep it for the life of the component, across
   * reconnects and across the CLI exiting. Tearing it down on every status
   * change would throw away the very screen this feature keeps on purpose.
   */
  useLayoutEffect(() => {
    if (!active || termRef.current || !hostRef.current) return;
    const term = new Terminal({
      allowProposedApi: true,
      convertEol: false,
      cursorBlink: true,
      // The font a Windows terminal actually uses, ahead of the generic stack.
      // It is not taste: the CLI draws its logo and its panels out of block and
      // box-drawing characters, and those only line up in a font whose cell the
      // glyphs were cut for. `customGlyphs` (on by default) draws the box rules
      // geometrically whatever the font does, which is the other half of it.
      fontFamily: TERMINAL_FONT,
      // The GETTER, not the subscribed value, and that is load-bearing: this
      // effect's cleanup disposes the terminal, so a size in its dependency
      // list would tear the whole thing down and build it again on every press
      // — losing the screen this component exists to keep, and leaving the
      // socket, whose dependencies are different, writing into a dead terminal.
      // A live change is applied by the effect below instead.
      fontSize: getTerminalFontSize(),
      // Exactly 1, and this is the logo. The CLI draws it out of half-block
      // characters that are meant to tile edge to edge; any leading at all puts
      // a stripe of background through every row of it. 1.2 reads better for
      // prose and this is not prose.
      lineHeight: 1,
      scrollback: 5_000,
      theme: themeFrom(hostRef.current),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // Emoji and CJK are two cells wide in every terminal written this decade,
    // and one cell wide under the Unicode 6 tables xterm.js defaults to. Get
    // that wrong by one and everything drawn after it on the line is shifted —
    // which is what a panel border landing in a different column each row is.
    const unicode11 = new Unicode11Addon();
    term.loadAddon(unicode11);
    term.unicode.activeVersion = '11';
    term.open(hostRef.current);
    /**
     * Ask the on-screen keyboard not to suggest anything in here.
     *
     * A terminal is not prose: every key has to reach the CLI as it is pressed,
     * and there is nothing for a corrector to correct. xterm sets `autocorrect`
     * and `autocapitalize` off already; these are the other two halves of the
     * same request, and on a keyboard that honours it the suggestion strip goes
     * away — measured on the check device, where it did.
     *
     * Samsung Keyboard predicts regardless, and [softKeyboard] is what copes with it.
     * What is NOT set here is `inputMode`: it did not stop it either, and it cost the
     * comma key, which a prompt written to Claude needs ([AI_MOBILE.md]).
     */
    const ime = term.textarea;
    if (ime) {
      ime.spellcheck = false;
      ime.setAttribute('autocomplete', 'off');
      // By pointer and not by `mobile`, which is a width: a tablet, or a phone on
      // its side, is above that line and types on the same keyboard.
      if (window.matchMedia('(pointer: coarse)').matches) softKeyboardRef.current = bindSoftKeyboard(term);
    }
    // AFTER `open`, which is a requirement of the addon and not a preference.
    //
    // The default DOM renderer draws every cell as a span, so box-drawing and
    // block characters are whatever the font makes of them — and
    // `customGlyphs`, which draws those geometrically so they tile perfectly at
    // any size, is a canvas/WebGL feature that the DOM renderer simply does not
    // have. That is the difference between a logo with stripes through it and
    // the one a real terminal draws.
    //
    // A lost context is not an error worth showing anybody: dispose the addon
    // and xterm falls back to the DOM renderer, which still works.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // No WebGL here (a locked-down browser, a headless run without a GPU).
      // The DOM renderer is the fallback and it is the one we started with.
    }
    fit.fit();
    if (focusOnOpen.current) {
      focusOnOpen.current = false;
      term.focus();
    }
    termRef.current = term;
    fitRef.current = fit;

    /**
     * Make the symbol fallback arrive, and rebuild the atlas when it does.
     *
     * **xterm rasterises each glyph ONCE**, into a texture atlas it never
     * revisits. A webfont that is still downloading when the CLI paints its
     * first frame therefore loses: the box gets cached and stays cached for the
     * life of the terminal, which is exactly what happened — the font reported
     * `loaded`, a canvas drew the glyph perfectly, and the terminal went on
     * showing `□□ accept edits on`.
     *
     * Two things fix it and both are here. `document.fonts.load` is what starts
     * the download at all — nothing in the DOM uses this family, and a canvas
     * drawing text does not ask for a font that has never been requested — and
     * clearing the atlas afterwards throws away whatever was rasterised before
     * it arrived. Resolves immediately once it is cached, so a second terminal
     * pays a repaint and nothing else.
     */
    void document.fonts.load(`${getTerminalFontSize()}px ch-terminal-symbols`, '⏵').then(() => {
      // Disposed while the font was in flight: everything below would throw.
      if (termRef.current !== term) return;
      term.clearTextureAtlas();
      term.refresh(0, term.rows - 1);
    });
    return () => {
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      softKeyboardRef.current = null;
    };
  }, [active]);

  /**
   * A finger dragged over the terminal scrolls it, exactly as a wheel does.
   *
   * Nothing scrolled at all before, and the reason is a layer: xterm builds a
   * `.xterm-viewport` that really is a scrollable div and a `.xterm-screen`
   * that sits ON TOP of it, so a touch lands on the screen and the viewport
   * under it never hears about it. A wheel event is forwarded across that gap
   * by xterm itself. A touch is not.
   *
   * **So the drag is turned into wheel events rather than into scrolling**, and
   * that is the decision worth writing down. `term.scrollLines()` would have
   * been the obvious call and it would have done nothing here: Claude Code runs
   * in the ALTERNATE screen buffer (`buffer.active.type === 'alternate'`), which
   * by definition has no scrollback to move, and it turns full mouse reporting
   * on — so on a desktop the wheel is not scrolling anything either. It is
   * being SENT to the CLI, which scrolls its own transcript. One synthetic
   * wheel per row puts a phone on that same path, and whatever xterm decides to
   * do with it — report it, translate it to cursor keys in an alt buffer with
   * no mouse mode, or scroll a real scrollback — is decided in one place for
   * both kinds of pointer.
   *
   * `deltaMode: DOM_DELTA_LINE` and one event per row, because that is what
   * survives the translation: in pixel mode xterm damps anything under 50px to
   * 30% and carries the remainder, and a mouse report is one notch per event
   * however large the delta.
   *
   * The 8px slop keeps a TAP a tap — `preventDefault` on a touchmove suppresses
   * the compatibility mouse events after it, and those are what put the cursor
   * in the terminal.
   */
  useEffect(() => {
    if (!active || !mobile) return;
    const host = hostRef.current;
    if (!host) return;
    /** Wheel's own units: 0 is pixels, 1 is lines. */
    const DOM_DELTA_LINE = 1;
    /** A flick can cover the window; forwarding all of it would be a burst. */
    const MAX_ROWS_PER_MOVE = 8;
    /** Below this the gesture is still a tap being made slightly untidily. */
    const TAP_SLOP = 8;
    let lastY = 0;
    let carried = 0;
    let travelled = 0;
    let tracking = false;
    const rowHeight = (): number => {
      const term = termRef.current;
      if (!term || term.rows === 0) return 0;
      const screen = host.querySelector('.xterm-screen');
      const px = screen instanceof HTMLElement ? screen.clientHeight : host.clientHeight;
      return px / term.rows;
    };
    const onStart = (e: TouchEvent) => {
      tracking = e.touches.length === 1;
      if (!tracking) return;
      lastY = e.touches[0].clientY;
      carried = 0;
      travelled = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking || e.touches.length !== 1) return;
      const row = rowHeight();
      if (row <= 0) return;
      const touch = e.touches[0];
      // Finger up means read further down, the way a page moves under a hand.
      const dy = lastY - touch.clientY;
      lastY = touch.clientY;
      travelled += Math.abs(dy);
      if (travelled < TAP_SLOP) return;
      e.preventDefault();
      carried += dy;
      const rows = Math.trunc(carried / row);
      if (rows === 0) return;
      carried -= rows * row;
      // On the screen, which is what a mouse would be over: with reporting on,
      // xterm turns the coordinates into the cell the CLI is told about.
      const target = host.querySelector('.xterm-screen') ?? host;
      const step = rows > 0 ? 1 : -1;
      for (let i = 0; i < Math.min(Math.abs(rows), MAX_ROWS_PER_MOVE); i++) {
        target.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: step,
            deltaMode: DOM_DELTA_LINE,
            clientX: touch.clientX,
            clientY: touch.clientY,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    };
    host.addEventListener('touchstart', onStart, { passive: true });
    host.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      host.removeEventListener('touchstart', onStart);
      host.removeEventListener('touchmove', onMove);
    };
  }, [active, mobile]);

  /**
   * One socket per open terminal, and it comes back by itself.
   *
   * It only ever attaches: starting is the POST, so a refusal is a sentence and
   * not a socket that closes again for reasons nobody can read. What it does do
   * on its own is RECONNECT — a line dropped by the network is indistinguishable
   * here from one dropped by a tab closing, and only one of the two means
   * anybody left ([attemptRef]).
   */
  useEffect(() => {
    if (!active) return;
    const term = termRef.current;
    if (!term) return;
    /**
     * An attach is the whole screen, so it starts from an empty one.
     *
     * The server opens every attach with its entire backlog, which is what a
     * fresh mount has always been given — this only makes a RECONNECT behave
     * like one, instead of appending a second copy of the last 256 KB under the
     * first. It is also what keeps two sessions apart in the same panel: the
     * xterm is built once for the life of the component, and `/session/:id` is
     * one route, so without this the next conversation's replay would land
     * under the last one's.
     */
    term.reset();
    const url = new URL(path, window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    /** The cleanup has run: this socket's closing is ours and asks for nothing. */
    let gone = false;
    let retry: number | undefined;

    const decoder = new TextDecoder();
    socket.onmessage = (event) => {
      if (typeof event.data !== 'string') {
        // PTY output. Binary because it is 99% of the traffic and wrapping it
        // in JSON would cost a parse per keystroke echoed back.
        const text = decoder.decode(event.data as ArrayBuffer, { stream: true });
        term.write(text);
        return;
      }
      try {
        const message = JSON.parse(event.data) as TerminalServerMessage;
        // The status goes with it: "no terminal is open for this session" is
        // how a tab that was away finds out its terminal was closed while it
        // was — by the server's own sweep, or from another page — and without
        // this it would sit on a dead screen instead of offering to start one.
        if (message.t === 'error') {
          callbacks.current.onError(message.message);
          callbacks.current.onStale();
        } else if (message.t === 'exit') callbacks.current.onStale();
        // Both frames carry the same fact, from the two moments it can arrive:
        // `ready` is what the terminal was already doing before this browser
        // attached, `keys` is it changing while we watch.
        else if (message.t === 'ready') enhancedKeysRef.current = message.enhancedKeys;
        else if (message.t === 'keys') enhancedKeysRef.current = message.enhanced;
        else if (message.t === 'prompt') callbacks.current.onPromptBox?.(message.box);
      } catch {
        // A control frame we cannot read is a control frame we ignore.
      }
    };
    /**
     * Nothing is said about a dropped line until it has failed to come back.
     *
     * `onerror` used to put the red box up at once, and with a retry behind it
     * that reads as a fault where there was a hiccup — the panel is normally
     * back before anybody has read the sentence. So the error is the CLOSE
     * handler's to raise, and only once the second attempt has failed too.
     */
    socket.onerror = () => undefined;
    socket.onclose = (event) => {
      if (!gone) callbacks.current.onPromptBox?.(null);
      // Ours (the cleanup), or a refusal: 1008 is cross-origin or a session the
      // server does not know, and neither is going to be different in a second.
      if (gone || event.code === 1008) return;
      const wait = Math.min(10_000, 1_000 * 2 ** attemptRef.current);
      attemptRef.current += 1;
      if (attemptRef.current >= 2) callbacks.current.onError('The connection to the terminal was lost — reconnecting…');
      retry = window.setTimeout(() => setReconnect((n) => n + 1), wait);
    };
    /**
     * The two moments a phone comes back, and neither can wait for the backoff:
     * the network returning, and the tab being looked at again. The server gives
     * an unattached terminal a minute when the session never became a
     * conversation, so a browser that dawdles is a terminal that is gone.
     */
    const nudge = (): void => {
      if (gone || document.visibilityState !== 'visible') return;
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) return;
      window.clearTimeout(retry);
      attemptRef.current = 0;
      setReconnect((n) => n + 1);
    };
    window.addEventListener('online', nudge);
    document.addEventListener('visibilitychange', nudge);
    // The FIRST thing said up the socket is how big this panel really is.
    //
    // Two moments need it and neither can be served by the server's own guess.
    // At the start the CLI was spawned before an xterm existed to measure — the
    // panel is a one-line bar until the terminal opens — so it is born at a
    // fallback size and would draw its whole layout for a console nobody has.
    // And on a reconnect the window may be a different one entirely: opened on
    // a laptop, come back to on a monitor. Sending it here also makes the CLI
    // repaint in full, which is what tidies a replayed backlog.
    socket.onopen = () => {
      // The ref, never the state: a `setReconnect` here would re-run this very
      // effect and close the socket that has just come up.
      attemptRef.current = 0;
      callbacks.current.onError(null);
      socket.send(JSON.stringify({ t: 'r', cols: term.cols, rows: term.rows }));
    };

    const input = term.onData((data) => {
      // Whatever the accessory bar is holding, applied to whatever comes next —
      // from the soft keyboard or from the bar itself ([applyMods]).
      let out = data;
      const armed = modsRef.current;
      if ((armed.ctrl || armed.alt || armed.shift) && isKeystroke(data)) {
        modsRef.current = NO_MODS;
        setMods(NO_MODS);
        out = applyMods(data, armed, enhancedKeysRef.current ? shiftEnter : null);
        if (out !== data) softKeyboardRef.current?.lineChanged();
      }
      if (movesCursor(data)) softKeyboardRef.current?.lineChanged();
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'i', d: out }));
      // Lost, while the on-screen keyboard counts it as typed.
      else softKeyboardRef.current?.lineChanged();
    });
    /**
     * Shift+Enter, which is a newline in the CLI and was sending the prompt.
     *
     * A terminal sends a bare CR for Enter and, historically, the same bare CR
     * for Shift+Enter — the modifier has nowhere to go. An enhanced encoding is
     * what gives it one; xterm.js implements none of them, so without this the
     * shift is dropped on the floor and the CLI sees two identical keys.
     *
     * `13;2u` is Enter with shift in the kitty encoding, and the CLI still reads
     * it as a newline even now that it asks for win32-input-mode instead —
     * measured on v2.1.238, against the win32 record for the same key, which it
     * takes for a plain Enter and submits. So the ENCODING is settled by what the
     * program understands and the GATE by what it asked for: sent only while it
     * has asked to hear about modifiers, because otherwise the sequence lands in
     * the prompt as text, which is a worse bug than the one being fixed.
     *
     * This is the CHORD — a real keyboard's, caught before xterm can flatten it
     * to a CR. The other way a Shift+Enter arrives is the phone's, where there
     * is no chord to catch: the bar's Shift is armed and spent by [applyMods],
     * which reads the same `shiftEnter` behind the same gate. Two entry points
     * because there are genuinely two, not because the fact is written twice.
     */
    term.attachCustomKeyEventHandler((e) => {
      /**
       * Ctrl+V pastes, and the way to make it paste is to do nothing.
       *
       * xterm maps every Ctrl+letter to its control code — `\x16` here — and
       * that mapping carries `cancel: true`, so xterm calls `preventDefault`
       * and the browser's own paste command never runs. Its `paste` listener
       * was there all along, bracketed-paste and all; nothing was ever
       * reaching it. Returning false makes `_keyDown` bail before that
       * `cancel`, the browser pastes into the helper textarea as it would
       * anywhere else, and the listener turns it into `ESC[200~ … ESC[201~`.
       *
       * This is the native paste command, not `navigator.clipboard`, so it
       * keeps working from a browser on another machine over plain HTTP, where
       * that API does not exist at all ([AI_REMOTE_ACCESS.md]).
       */
      if ((e.key === 'v' || e.key === 'V') && e.ctrlKey && !e.altKey && !e.metaKey) return false;

      const plainEnter = e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.metaKey;
      const breaksLine = plainEnter && (enterBreaksRef.current || (e.shiftKey && enhancedKeysRef.current));
      if (!breaksLine) return true;
      if (e.type === 'keydown') {
        e.preventDefault();
        // This path never reaches `onData`, so it owes the bar the disarming
        // `onData` would have done. Reachable rather than theoretical: the bar
        // is drawn off a WIDTH query, so a desktop window narrowed under 48rem
        // has both the bar and a real keyboard — and a Shift armed there would
        // otherwise stay lit and shift whatever was pressed next. The field
        // test, not an identity one: `armMod` builds a fresh object every tap.
        const armed = modsRef.current;
        if (armed.ctrl || armed.alt || armed.shift) {
          modsRef.current = NO_MODS;
          setMods(NO_MODS);
        }
        if (socket.readyState === WebSocket.OPEN) {
          // A program that has not asked about modifiers would take the sequence as
          // text. A line feed is Ctrl+J, which breaks the line too.
          socket.send(JSON.stringify({ t: 'i', d: enhancedKeysRef.current ? shiftEnter : '\n' }));
          softKeyboardRef.current?.lineChanged();
        }
      }
      // FALSE FOR THE KEYPRESS TOO, and that line is the fix.
      //
      // Returning false makes xterm's `_keyDown` bail BEFORE it calls its own
      // `cancel()`, so nothing has stopped the browser firing `keypress` — and
      // `_keyPress` asks this same handler again. An earlier version answered
      // only for `keydown` and let the keypress through, so xterm sent `\r`
      // from its char code: the CLI got the sequence AND a carriage return, a
      // newline followed instantly by the prompt being submitted, which is the
      // exact behaviour this exists to remove. Proved by putting it back:
      // Shift+Enter sent `bbb` on its own.
      //
      // `preventDefault` above suppresses the keypress at source, so either
      // line alone is enough in Chrome. Both stay because they fail
      // differently, and this is not a place to be clever.
      return false;
    });
    const resize = term.onResize(({ cols, rows }) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'r', cols, rows }));
    });

    return () => {
      gone = true;
      callbacks.current.onPromptBox?.(null);
      window.clearTimeout(retry);
      window.removeEventListener('online', nudge);
      document.removeEventListener('visibilitychange', nudge);
      input.dispose();
      resize.dispose();
      socket.close();
    };
  }, [active, path, program, shiftEnter, reconnect]);

  // The panel changed shape: re-measure and tell the CLI, which decides its
  // whole layout from the console size.
  const refit = useCallback(() => {
    try {
      fitRef.current?.fit();
    } catch {
      // Measuring a panel that is mid-transition; the next call gets it.
    }
  }, []);
  /**
   * The text got bigger or smaller, which to the CLI is a smaller or bigger
   * CONSOLE: the panel is the same box, so the cells change size and the number
   * of them changes with it. `fit()` is what works that out, and the `onResize`
   * it provokes is what tells the pseudo-terminal — nothing new goes on the wire
   * for this feature.
   *
   * Guarded on the option itself so the mount is a no-op: the constructor above
   * already read the store, and re-setting `fontSize` to what it is would throw
   * away xterm's glyph atlas for nothing.
   *
   * The second `fit()` on the next frame is the belt to that braces. xterm
   * remeasures the cell when the option is set, but if it ever published that a
   * frame late the first `fit()` would have measured with the old cell and
   * NOTHING would come back for it: the host's box has not changed, so the
   * `ResizeObserver` below never fires. A wasted measurement is cheaper than a
   * panel that needs a drag to come right.
   */
  useEffect(() => {
    const term = termRef.current;
    if (!term || term.options.fontSize === fontSize) return;
    term.options.fontSize = fontSize;
    refit();
    const frame = requestAnimationFrame(refit);
    return () => cancelAnimationFrame(frame);
  }, [fontSize, refit]);
  /**
   * The accent changed under a terminal that is already running.
   *
   * Registered once and for the life of the component rather than keyed on the
   * setting, because the event is dispatched by the write itself
   * ([ACCENT_EVENT]) — a terminal watching the settings query would be a child
   * effect reading a property its parent has not written yet. Nothing is
   * re-measured: a theme is colours, and the cell is exactly the size it was.
   */
  useEffect(() => {
    const apply = () => {
      const term = termRef.current;
      if (term && hostRef.current) term.options.theme = themeFrom(hostRef.current);
    };
    window.addEventListener(ACCENT_EVENT, apply);
    return () => window.removeEventListener(ACCENT_EVENT, apply);
  }, []);
  /** A key of the bar's, or a paste: everything sent that was not typed. */
  const send = useCallback((data: string) => {
    termRef.current?.input(data);
    softKeyboardRef.current?.lineChanged();
  }, []);
  /**
   * A step up or down, and the keys go back to the CLI.
   *
   * The press itself moved the focus to the button — nothing collapses for that,
   * since the button is inside the root and that is what [collapseOnFocusOut]
   * asks about — but the next thing anybody does after making the text readable
   * is type into it, and a terminal you have to click back into first is one
   * that took the keyboard for a decoration.
   */
  const zoomBy = useCallback((dir: 1 | -1) => {
    stepTerminalFontSize(dir);
    termRef.current?.focus();
  }, []);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new ResizeObserver(refit);
    observer.observe(host);
    return () => observer.disconnect();
  }, [active, refit]);
  return { hostRef, termRef, focusOnOpen, refit, mods, armMod, fontSize, zoomBy, send };
}

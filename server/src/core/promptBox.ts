import addonUnicode11 from '@xterm/addon-unicode11';
import headless from '@xterm/headless';
import type { IBufferLine, Terminal } from '@xterm/headless';
import type { PromptBoxStatus } from '@claude-history/shared';
import type { TerminalScreen } from './terminalScreen.ts';

/** What Claude Code's prompt box holds, read off the screen. */
export interface PromptBoxReading {
  /** What was typed, one line per row it takes: a long line arrives broken where the box broke it. */
  text: string;
  /** Nothing typed: what the box shows then is a dim suggestion of the CLI's. */
  empty: boolean;
  /** Taller than the box is allowed to be: only its end is on screen. */
  scrolled: boolean;
  /** A draft is already set aside (Ctrl+S), and the CLI keeps only one. */
  stashed: boolean;
}

const RULE = '─';
/** Where the text starts, after the `❯` and its space. */
const TEXT_COL = 2;

/**
 * Finds the prompt box: the rows between two rules with the cursor in them, whose
 * first one starts with `❯`, or with the `!` of shell mode.
 *
 * Null is "not there" and also "not recognised", which must never be told apart
 * by guessing: nothing is typed into a screen this cannot read. The pid file
 * cannot answer instead, because the detailed transcript (Ctrl+O) and the prompt
 * search (Ctrl+R) take the box away with the session still `idle`.
 */
export function readPromptBox(term: Pick<Terminal, 'buffer' | 'cols' | 'rows'>, cursorShown: boolean): PromptBoxReading | null {
  if (!cursorShown) return null;
  const buffer = term.buffer.active;
  const line = (y: number): IBufferLine | undefined => buffer.getLine(buffer.baseY + y);
  const ruleAt = (y: number, x: number): boolean => line(y)?.getCell(x)?.getChars() === RULE;

  // The upper rule carries how much is hidden above and the session's name, which
  // on a narrow screen can take all of it but its last cell.
  let top = buffer.cursorY - 1;
  while (top >= 0 && !ruleAt(top, term.cols - 1)) top--;
  let bottom = buffer.cursorY;
  while (bottom < term.rows && !(ruleAt(bottom, 0) && ruleAt(bottom, term.cols - 1))) bottom++;
  if (top < 0 || bottom >= term.rows || bottom === buffer.cursorY) return null;

  const scrolled = /↑ \d+ more/.test(line(top)?.translateToString() ?? '');
  const mark = line(top + 1)?.getCell(0)?.getChars() ?? '';
  if (!scrolled && mark !== '❯' && mark !== '!') return null;

  const rows: string[] = [];
  for (let y = top + 1; y < bottom; y++) rows.push(typedIn(line(y), term.cols));
  const text = rows.join('\n').trim();
  return {
    text: mark === '!' ? `!${text}` : text,
    // An empty shell mode is not an empty box: what is pasted there is run. Nor
    // is one with only spaces or blank lines in it.
    empty: mark === '❯' && text === '' && rows.length === 1 && buffer.cursorX === TEXT_COL,
    scrolled,
    // Said beside the box, above it or below it depending on the CLI's renderer.
    // Anywhere else those words are the conversation's.
    stashed: [top - 1, ...Array.from({ length: term.rows - bottom }, (_, i) => bottom + i)].some((y) =>
      line(y)?.translateToString().includes('draft stashed'),
    ),
  };
}

/** The text of a row of the box without its margin, nor the dim text the CLI suggests in it. */
function typedIn(row: IBufferLine | undefined, cols: number): string {
  let out = '';
  for (let x = TEXT_COL; x < cols; x++) {
    const cell = row?.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    out += cell.isDim() ? ' ' : cell.getChars() || ' ';
  }
  return out.trimEnd();
}

/** What stands in the box for something too long, or for an image. */
const TOKEN_RE = /\[(?:Pasted\s+text|Image)\s+#\d+[^\]]*\]/g;
/** Letters and digits: all of a prompt that a terminal draws as it was written. */
const bare = (s: string): string => s.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '');

/** Is `text` what the box holds? Its spaces, breaks and symbols are not compared. */
export function holdsPrompt(box: PromptBoxReading, text: string): boolean {
  if (box.empty) return false;
  const wanted = bare(text);
  const pieces = box.text.split(TOKEN_RE).map(bare);
  if (pieces.length === 1) {
    const shown = pieces[0] ?? '';
    // It can hold more than was sent: a command is followed by what it takes
    // (`/model  [model]`), drawn like any other text.
    return box.scrolled ? shown !== '' && wanted.endsWith(shown) : shown.startsWith(wanted);
  }
  let at = 0;
  for (const piece of pieces) {
    const found = wanted.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  return true;
}

/** Is `text` all the box holds, to the last symbol? A mark for a paste, or a box that hides its start, cannot say. */
function holdsExactly(box: PromptBoxReading, text: string): boolean {
  const solid = (s: string): string => s.normalize('NFC').replace(/\s+/g, '');
  return !box.scrolled && box.text.search(TOKEN_RE) < 0 && solid(box.text) === solid(text);
}

/** What can end the CLI when it is sent: any command, and the words that are one without the `/`. */
const CAN_END_IT_RE = /^(?:\/|(?:exit|quit|:w?q!?)$)/i;

/**
 * What is safe to paste: no control character but the tab and the line break. An
 * escape could close the paste early, and what followed would be typed as keys.
 */
export function pasteable(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
    .trim();
}

/** How often the screen is read while the CLI is drawing. */
const READ_EVERY_MS = 100;
/** How often it is read while a prompt of ours is on its way in. */
const POLL_MS = 25;
/** How long each step of a send waits for the CLI to draw it. */
const STEP_MS = 4_000;
/** How long a box that is not there is given to come back: the CLI may be half way through a frame. */
const BLINK_MS = 600;

/**
 * A CLI that has drawn something and then nothing for this long is not on its way
 * to the prompt: it is asking something first, like whether to trust the folder.
 */
const START_QUIET_MS = 4_000;
/** The most a CLI is waited for, a long conversation to resume included. */
const START_MS = 60_000;

const SET_ASIDE = '\u0013';

const NOT_THERE = 'The terminal is not at the prompt. Open it to see what it is showing.';
const HAS_DRAFT = 'There is already text written in the terminal.';

/**
 * The prompt box of one Claude Code terminal: whether it can be written in, and
 * the writing.
 *
 * It keeps a screen of its own, drawn from the same bytes the browsers get, so
 * the answer is the same with the panel collapsed, from a phone, and with nobody
 * attached.
 */
export class PromptBox {
  private readonly term: Terminal;
  private published: PromptBoxStatus = { state: 'starting', stashed: false };
  /** The last reading that differed from what is published ([refresh]). */
  private candidate: PromptBoxStatus | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Neither drawn yet nor given up on. */
  private starting = true;
  private quiet: NodeJS.Timeout | null = null;
  private sending = false;
  /** What was typed in a browser while a prompt was on its way in, or null while none is. */
  private held: string[] | null = null;
  /** A prompt of ours that stayed in the box, and what the box said then. */
  private left: { text: string; shown: string } | null = null;

  constructor(
    private readonly screen: TerminalScreen,
    private readonly onChange: (status: PromptBoxStatus) => void,
  ) {
    this.term = new headless.Terminal({ ...screen.size, scrollback: 0, allowProposedApi: true });
    // The widths the browser's terminal uses, or a row with an emoji in it ends
    // in another column here.
    this.term.loadAddon(new addonUnicode11.Unicode11Addon());
    this.term.unicode.activeVersion = '11';
    screen.onOutput = (data) => {
      this.term.write(data, () => this.schedule());
      if (!this.starting) return;
      if (this.quiet) clearTimeout(this.quiet);
      this.quiet = setTimeout(() => {
        this.started();
        this.schedule();
      }, START_QUIET_MS);
    };
    screen.onResize = ({ cols, rows }) => {
      this.term.resize(cols, rows);
      this.schedule();
    };
  }

  get status(): PromptBoxStatus {
    return this.published;
  }

  /** Keys from a browser: held while a prompt is on its way in, or they would land in the middle of it. */
  type(data: string): void {
    if (this.held) this.held.push(data);
    else this.screen.write(data);
  }

  /**
   * Writes a prompt and sends it, or throws the reason it did not.
   *
   * Enter is pressed only once the text is seen in the box. A dialog that opens
   * half way through takes the box away, so the Enter that would have answered it
   * is never sent; and one that opens with the text already in the box leaves the
   * keys to the box (measured on 2.1.358), so there Enter sends the text.
   */
  async send(text: string, setAside: boolean): Promise<void> {
    if (this.sending) throw new Error('Another message is being sent to this terminal.');
    this.sending = true;
    try {
      // One that is still starting is waited for: this can be what started it. The
      // keys are not held meanwhile, or nobody could answer what it asks first.
      if (this.starting) await this.until((box) => box !== null || !this.starting, START_MS);
      this.held = [];
      await this.until((box) => box !== null, BLINK_MS);
      const before = this.read();
      if (!before) throw new Error(NOT_THERE);
      const left = this.left;
      this.left = null;
      // Already written there: it only needs the Enter. Set aside, it would come
      // back as a second copy. One that ends in a `\` needs the space it is pasted with.
      if ((holdsExactly(before, text) && !text.endsWith('\\')) || (left?.text === text && left.shown === before.text)) {
        await this.enter(text);
        return;
      }
      if (!before.empty) {
        if (!setAside) throw new Error(HAS_DRAFT);
        // A second one would replace the first, and nothing brings that back.
        if (before.stashed) throw new Error('The terminal already has a draft set aside, and it only keeps one.');
        this.screen.write(SET_ASIDE);
        if (!(await this.until((box) => box?.empty === true, STEP_MS))) {
          throw new Error('The text in the terminal could not be set aside. Open it to see what it is showing.');
        }
      }
      // Line breaks go as CR, like a paste in any terminal. The space is because
      // the CLI reads a `\` right before Enter as a line break.
      const pasted = text.endsWith('\\') ? `${text} ` : text;
      this.screen.write(`\u001b[200~${pasted.replace(/\n/g, '\r')}\u001b[201~`);
      if (!(await this.until((box) => box !== null && holdsPrompt(box, text), STEP_MS))) {
        throw new Error('The message could not be seen in the terminal, so it was not sent. Open it to check.');
      }
      await this.enter(text);
    } finally {
      this.sending = false;
      const held = this.held ?? [];
      this.held = null;
      for (const data of held) this.screen.write(data);
    }
  }

  /**
   * Presses Enter and waits for the CLI to take what is in the box, or throws.
   *
   * With a draft set aside, the draft coming back is what says so: it can be a
   * `[Pasted text]` that nothing tells from what was sent. And a box that goes away
   * has to stay away, or it was only half drawn.
   */
  private async enter(text: string): Promise<void> {
    const stashed = this.read()?.stashed ?? false;
    this.screen.write('\r');
    const deadline = Date.now() + STEP_MS;
    let goneSince: number | null = null;
    let shown = '';
    while (Date.now() < deadline || goneSince !== null) {
      if (!this.screen.running) {
        if (CAN_END_IT_RE.test(text) && this.screen.exit?.code === 0) return;
        throw new Error('Claude ended before it took the message.');
      }
      const box = this.read();
      if (box) {
        goneSince = null;
        if (!holdsPrompt(box, text) || (stashed && !box.stashed)) return;
        shown = box.text;
      } else {
        goneSince ??= Date.now();
        if (Date.now() - goneSince >= BLINK_MS) return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    // What was just checked, and not a new reading: by now it can be somebody
    // else's draft, back in its place.
    if (shown) this.left = { text, shown };
    throw new Error('The message is written in the terminal, but it was not sent. Open it to send it.');
  }

  dispose(): void {
    this.screen.onOutput = null;
    this.screen.onResize = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.started();
    this.term.dispose();
  }

  private read(): PromptBoxReading | null {
    const box = this.screen.running ? readPromptBox(this.term, this.screen.cursorShown) : null;
    if (box) this.started();
    return box;
  }

  private started(): void {
    this.starting = false;
    if (this.quiet) clearTimeout(this.quiet);
    this.quiet = null;
  }

  /** Waits for the box to be as asked, and says whether it ever was. */
  private async until(test: (box: PromptBoxReading | null) => boolean, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    for (;;) {
      if (test(this.read())) return true;
      if (Date.now() >= deadline || !this.screen.running) return false;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  private schedule(): void {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.refresh();
    }, READ_EVERY_MS);
  }

  /** A change counts once two readings in a row agree on it: one may be of a frame half drawn. */
  private refresh(): void {
    const box = this.read();
    const now: PromptBoxStatus = {
      state: box ? (box.empty ? 'empty' : 'draft') : this.starting ? 'starting' : 'absent',
      stashed: box?.stashed ?? false,
    };
    if (same(now, this.published)) {
      this.candidate = null;
      return;
    }
    if (!this.candidate || !same(now, this.candidate)) {
      this.candidate = now;
      this.schedule();
      return;
    }
    this.candidate = null;
    this.published = now;
    this.onChange(now);
  }
}

function same(a: PromptBoxStatus, b: PromptBoxStatus): boolean {
  return a.state === b.state && a.stashed === b.stashed;
}

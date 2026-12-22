import type { Terminal } from '@xterm/xterm';

/**
 * What an on-screen keyboard finds after the cursor.
 *
 * It opens with a newline so that, to the keyboard, the cursor stands at the end
 * of a line: with a space there instead, one that adds a space after a suggestion
 * could take it as already added. The length is a drag's worth and no more: a
 * keyboard may read how far it can go once, when the drag starts.
 *
 * The rest is em spaces because no keyboard types one. A keyboard can delete
 * forwards, and what is left of the room must never pass for typed text.
 */
const ROOM = `\n${'\u2003'.repeat(255)}`;
const ROOM_OR_ITS_REST = /\n?\u2003*$/;

/**
 * What ends the word before the cursor once the program's cursor is elsewhere.
 * Two characters, so that a room without its newline does not take this one's.
 */
const BREAK = '\n ';
/** Longer than the gap between two arrows of one drag, which it must not disturb. */
const BREAK_AFTER_MS = 150;

const DEL = '\u007f';

/** What a program deletes with one Backspace each: an emoji can be seven characters. */
const graphemes = (text: string): string[] =>
  // Not in every browser this app loads in, and this module loads with it.
  'Segmenter' in Intl ? [...new Intl.Segmenter().segment(text)].map((g) => g.segment) : [...text];

export interface SoftKeyboard {
  /** Something other than typing changed the program's line, or where its cursor is. */
  lineChanged: () => void;
}

/**
 * Type into a terminal from an on-screen keyboard.
 *
 * Such a keyboard edits a text field: it adds a letter, but it also replaces the
 * word it is correcting and holds the one being typed as provisional. A terminal
 * only takes keys. So after every edit the difference is sent, as the Backspaces
 * and the text that turn the old field into the new one.
 *
 * **xterm is kept out of it**, because its own way loses letters and repeats
 * words. It compares the field in a timer set by the `keydown`, while Chrome
 * delivers the text in a message of its own: a letter that arrives after the
 * timer is never sent, and a word replaced in two steps is sent twice, with the
 * old one still there. It also holds a provisional word back until it is final.
 *
 * **The field has to be what the program has before its cursor**, or the
 * Backspaces delete something else. An arrow or a Tab breaks that, and nothing
 * here can know what the line is now, so what was typed is closed off as a line
 * of its own ([BREAK]): the keyboard then has no word left to correct.
 *
 * And the field has [ROOM] after the caret. Samsung Keyboard turns a drag along
 * the space bar into arrow keys and only sends the ones the field has room for;
 * the caret is always at the end, so to the right there was never any. xterm
 * reads and writes this `value` too, hence it answering without the room.
 */
export function bindSoftKeyboard(term: Terminal): SoftKeyboard | null {
  const field = term.textarea;
  const native = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  if (!field || !term.element || !native?.get || !native.set) return null;
  const { get, set } = native;

  /** The field as the program last heard of it. */
  let sent = '';
  /** Where the text still open to correction starts: what is before it was closed off. */
  let open = 0;
  /**
   * Where the edit under way starts, so that what it typed is read off the field:
   * browsers do not agree on how many events tell of it, nor in what order. Good
   * for one edit, because not every edit is announced.
   */
  let editFrom: number | null = null;
  /**
   * xterm put the terminal's selection in the field, all of it selected, to be
   * copied. Nobody typed it, so it goes as soon as it is not what is selected.
   */
  let borrowed = false;
  /** A composition's caret is the keyboard's to place. */
  let composing = false;

  const put = (text: string, openFrom = 0) => {
    sent = text;
    open = openFrom;
    borrowed = false;
    // Writing to the field ends a composition, and Chrome does not report it.
    composing = false;
    set.call(field, text + ROOM);
    // xterm empties the field when it loses the focus, and in WebKit placing the
    // caret takes the focus back.
    if (document.activeElement === field) field.setSelectionRange(text.length, text.length);
  };
  Object.defineProperty(field, 'value', {
    configurable: true,
    get: (): string => (get.call(field) as string).replace(ROOM_OR_ITS_REST, ''),
    set(text: string) {
      put(text);
      borrowed = text !== '';
    },
  });
  // xterm selects the field on a long press, to offer Copy. The room is not part
  // of what there is to copy.
  field.select = () => field.setSelectionRange(0, field.value.length);

  let breakTimer: number | undefined;
  const breakNow = () => {
    window.clearTimeout(breakTimer);
    breakTimer = undefined;
    const text = field.value;
    if (borrowed) put('');
    else if (text !== '' && (open < text.length || !text.endsWith(BREAK))) put(text + BREAK, text.length + BREAK.length);
  };
  const lineChanged = () => {
    window.clearTimeout(breakTimer);
    breakTimer = window.setTimeout(breakNow, BREAK_AFTER_MS);
  };

  const sendEdit = () => {
    const text = field.value;
    const from = editFrom;
    editFrom = null;
    if (borrowed) {
      borrowed = false;
      sent = text;
      term.input(text || DEL);
      return;
    }
    if (text === sent) return;
    let same = 0;
    while (same < sent.length && text[same] === sent[same]) same++;
    // Two emoji can share their first half.
    if (/[\ud800-\udbff]/.test(text[same - 1] ?? '')) same--;
    if (same < open) {
      // What was closed off is not what the program's cursor has before it: a
      // whole word deleted there is worth one Backspace, whatever its length.
      const typed = text.slice(from ?? same);
      term.input(DEL.repeat(graphemes(sent.slice(open)).length + 1) + typed);
      open = text.length - typed.length;
      if (typed === '') lineChanged();
    } else {
      term.input(DEL.repeat(graphemes(sent.slice(same)).length) + text.slice(same));
    }
    sent = text;
  };

  /**
   * Some keyboards move the caret themselves instead of sending arrows (Gboard),
   * and a caret left inside the room has them delete from the room.
   */
  const keepOutOfRoom = () => {
    // Not without the focus, for WebKit's sake again: a caret's move is reported
    // late, and by then the user may be typing somewhere else.
    if (composing || document.activeElement !== field) return;
    if (!(get.call(field) as string).endsWith(ROOM)) put(field.value, open);
    const { selectionStart: from, selectionEnd: to } = field;
    if (borrowed && from === to) put('');
    const end = field.value.length;
    if (from === to ? from !== end : to > end) field.setSelectionRange(from === to ? end : Math.min(from, end), end);
  };
  field.addEventListener('focus', () => {
    // xterm lends the text, then takes the focus, and only then selects it.
    if (!borrowed) keepOutOfRoom();
  });
  field.addEventListener('selectionchange', keepOutOfRoom);

  // On the element around the field and on the way down, which is before xterm.
  const before = <K extends keyof HTMLElementEventMap>(type: K, handle: (e: HTMLElementEventMap[K]) => void) =>
    term.element?.addEventListener(type, handle, true);
  before('keydown', (e) => {
    // 229 is "the keyboard is editing the field": the edit itself comes as `input`.
    if (e.keyCode !== 229) return;
    e.stopPropagation();
    if (breakTimer !== undefined && !composing) breakNow();
    keepOutOfRoom();
  });
  before('beforeinput', () => {
    if (borrowed && (field.selectionStart > 0 || field.selectionEnd < field.value.length)) put('');
    editFrom = field.selectionStart;
  });
  before('input', (e) => {
    e.stopPropagation();
    const { inputType } = e as InputEvent;
    // xterm has sent the paste already, and lets the browser paste it as well.
    if (inputType === 'insertFromPaste' || (borrowed && inputType === 'deleteByCut')) put('');
    else sendEdit();
  });
  before('compositionstart', (e) => {
    e.stopPropagation();
    composing = true;
  });
  before('compositionupdate', (e) => e.stopPropagation());
  before('compositionend', (e) => {
    e.stopPropagation();
    composing = false;
    sendEdit();
  });

  // A key xterm did handle, which it cancels: the field never heard of it.
  term.onKey(({ key }) => {
    const text = field.value;
    if (borrowed) put('');
    else if (key !== DEL) lineChanged();
    else if (text.length > open) put(graphemes(text).slice(0, -1).join(''), open);
  });

  put('');
  return { lineChanged };
}

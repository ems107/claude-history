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
 * Let an on-screen keyboard move a terminal's cursor to the right.
 *
 * Samsung Keyboard turns a drag along the space bar into arrow keys, and only
 * sends the ones the text field has room for. xterm's field is a buffer of what
 * was typed and not the line being edited: xterm cancels every arrow, so its
 * caret never leaves the end, and to the keyboard there is never anything on the
 * right. So it is given something there.
 *
 * **xterm must not see it.** It finds out what was typed by comparing the field
 * before and after, which only works while the caret is at the end of the text,
 * and anything behind the caret would be sent to the program. Hence the `value`
 * of this one element answering without the room, instead of the room being
 * taken out and put back around every key.
 *
 * Some keyboards move the caret themselves instead of sending arrows (Gboard).
 * Text typed wherever they left it breaks that same comparison, and the whole
 * line is sent again; a caret left inside the room has them delete from the room
 * instead of sending a Backspace. So it goes back as soon as it moves, and once
 * more on the key itself, for a browser that does not report the move.
 */
export function giveKeyboardRoom(field: HTMLTextAreaElement): void {
  const native = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  if (!native?.get || !native.set) return;
  const { get, set } = native;
  Object.defineProperty(field, 'value', {
    configurable: true,
    get: (): string => (get.call(field) as string).replace(ROOM_OR_ITS_REST, ''),
    set(text: string) {
      set.call(field, text + ROOM);
      // xterm empties the field when it loses the focus, and in WebKit placing
      // the caret takes the focus back.
      if (document.activeElement === field) field.setSelectionRange(text.length, text.length);
    },
  });
  // xterm selects the field on a long press, to offer Copy. The room is not part
  // of what there is to copy.
  field.select = () => field.setSelectionRange(0, field.value.length);

  /** A composition's caret is the keyboard's to place. */
  let composing = false;
  field.addEventListener('compositionstart', () => (composing = true));
  field.addEventListener('compositionend', () => (composing = false));

  const keepOutOfRoom = () => {
    // Not without the focus, for WebKit's sake again: a caret's move is reported
    // late, and by then the user may be typing somewhere else.
    if (composing || document.activeElement !== field) return;
    if (!(get.call(field) as string).endsWith(ROOM)) field.value = field.value;
    const { selectionStart: from, selectionEnd: to } = field;
    const end = field.value.length;
    if (from === to ? from !== end : to > end) field.setSelectionRange(from === to ? end : Math.min(from, end), end);
  };
  field.addEventListener('focus', keepOutOfRoom);
  field.addEventListener('selectionchange', keepOutOfRoom);
  field.addEventListener('keydown', keepOutOfRoom, true);
  field.value = '';
}

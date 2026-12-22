/** A key going down. Long enough to be felt, and short of being a buzz. */
const PRESS_MS = 10;
/** Each step of a key that is held, as a keyboard does while the cursor moves. */
const STEP_MS = 5;

/**
 * Shake the phone, where there is something to shake.
 *
 * The browser refuses until the page has been touched once, and says so in the
 * console, so it is not asked before. It needs no HTTPS, which a phone on the
 * network does not have here.
 */
function vibrate(ms: number): void {
  if ('vibrate' in navigator && navigator.userActivation?.hasBeenActive) navigator.vibrate(ms);
}

export const pressFeedback = (): void => vibrate(PRESS_MS);
export const stepFeedback = (): void => vibrate(STEP_MS);

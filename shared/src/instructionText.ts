/**
 * An instruction file's text as it can be compared: what Claude Code loads has
 * its outer blanks trimmed and keeps whatever line endings the file had, so a
 * raw comparison calls an untouched file changed. Measured on the 32 files here
 * that nobody has written to since a session loaded them: all 32 equal, once
 * both sides go through this.
 *
 * Shared because two things ask: the server, whether the file has changed since,
 * and the panel, which lines did.
 */
export function comparableInstructions(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
}

import { EventEmitter } from 'node:events';
import type { SessionIndex } from './index.ts';
import type { SessionDetails } from './sessionDetails.ts';

/**
 * Which sessions have been READ, and how much of each — what the count on a
 * list row is measured against.
 *
 * ## Why this is here and not in the browser
 *
 * It was a module store in the page first, and that was wrong for one plain
 * reason: **a reload lost it**. The bell it is meant to sit beside does not
 * behave that way — `/api/notifications` is served from this process, so F5
 * redraws every row it holds — and two marks side by side on the same row, one
 * surviving a refresh and one not, is not a design, it is a bug with a
 * rationalisation. So this lives exactly where the bell lives: in memory, in the
 * server, for as long as the server runs.
 *
 * It is also the truer place. "I have read this session" is a fact about the
 * PERSON, not about a browser tab: reading it here and coming back to the list
 * in another window is the same act, and a phone on the far end of
 * [remote access](../../../docs/AI_REMOTE_ACCESS.md) is the same person too. The
 * one thing that stays per window is the FOCUS test that decides when a reading
 * has happened (`web/src/lib/windowFocus.ts`), which is a fact about a window
 * and is answered there.
 *
 * ## And why it is still not persisted
 *
 * The bell's own argument, one layer along: a restart empties both. A mark
 * written to disk would claim, after a machine came back tomorrow, to know what
 * somebody had read — while the only thing that ever made the claim true was
 * this process watching it happen. Emptying is the honest behaviour, and it
 * costs nothing anybody can name: every session simply reads as "nothing new"
 * until it is opened again.
 *
 * ## One ruler
 *
 * A mark is the `tally` of a conversation, and the browser subtracts it from the
 * `messageTally` of a summary. Both are counted by `messageCounter`: measured
 * with one ruler and drawn with another, a count is off by whatever the two
 * disagree about.
 */
export class ReadMarksService {
  readonly events = new EventEmitter();

  /** sessionId → the tally that session held when it was last read. */
  private readonly marks = new Map<string, number>();

  constructor(
    private readonly index: SessionIndex,
    private readonly details: SessionDetails,
  ) {
    this.events.setMaxListeners(100); // one listener per SSE client
  }

  /**
   * "I have read this session."
   *
   * The tally is taken HERE rather than sent by the caller: a browser posting a
   * number is a browser that can post any number, and this process knows what it
   * sent. That is the figure, and not the summary's: a big session at work is
   * enriched seconds after it is drawn, and a mark taken from there would call
   * unread, on the way back to the list, what was just on screen.
   *
   * A process that has sent nothing yet reads the conversation to know: after a
   * restart, a page back from the browser's cache says this without asking for
   * it again.
   *
   * Silent when nothing moves: the session view says this on every growth of the
   * conversation it is showing, and an event per line would have every open
   * window refetch for nothing.
   */
  async read(sessionId: string): Promise<boolean> {
    if (this.details.tallyShown(sessionId) === null) await this.details.read(sessionId);
    const tally = this.details.tallyShown(sessionId);
    if (tally === null || this.marks.get(sessionId) === tally) return false;
    this.marks.set(sessionId, tally);
    this.changed();
    return true;
  }

  /**
   * Every mark, as the browser wants them: an object keyed by session id.
   *
   * Sessions the index no longer knows are dropped on the way out — a transcript
   * swept by `cleanupPeriodDays` leaves a number behind that can never be read
   * again, and this is the one place that notices.
   */
  list(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [sessionId, tally] of this.marks) {
      if (!this.index.get(sessionId)) {
        this.marks.delete(sessionId);
        continue;
      }
      out[sessionId] = tally;
    }
    return out;
  }

  private changed(): void {
    this.events.emit('read-marks-changed');
  }
}

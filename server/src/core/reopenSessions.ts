import fs from 'node:fs';
import type { NotReopened } from '@claude-history/shared';
import type { SessionIndex } from './index.ts';
import { createLogger, localIso } from './logger.ts';
import { UUID_RE } from './scanner.ts';
import type { SessionTerminalService } from './sessionTerminal.ts';

const log = createLogger('terminal');

/**
 * How long the list is good for. The update helper gives up after ten minutes,
 * so a server starting later than that was started by somebody, for something
 * else, and opening yesterday's sessions would be a surprise.
 */
const MAX_AGE_MS = 10 * 60_000;

/**
 * How long one has to stay up to count as reopened. Starting it only proves
 * that there is a console: a CLI that cannot run, or refuses the session, ends
 * a moment later.
 */
const SETTLE_MS = 10_000;

/** A terminal as it was, and all it takes to start it again. */
export interface SessionToReopen {
  sessionId: string;
  elevated: boolean;
  cols: number;
  rows: number;
}

interface ReopenFile {
  savedAt: string;
  sessions: SessionToReopen[];
}

/** Leaves the list for the process that comes next. Never throws: this one still has to exit. */
export function saveSessionsToReopen(file: string, sessions: SessionToReopen[]): void {
  if (sessions.length === 0) return;
  const content: ReopenFile = { savedAt: new Date().toISOString(), sessions };
  try {
    fs.writeFileSync(file, JSON.stringify(content, null, 2));
    log.info(`${sessions.length} session(s) left for the next start to reopen: ${idsOf(sessions)}`);
  } catch (err) {
    log.error(`the sessions to reopen could not be written to ${file}: ${idsOf(sessions)}`, err);
  }
}

/**
 * Starts the sessions the previous process left behind. Answers with the ones
 * that would not start, or null when there is nothing to say.
 */
export async function reopenSessions(
  file: string,
  terminals: SessionTerminalService,
  index: SessionIndex,
): Promise<NotReopened | null> {
  const sessions = takeList(file);
  if (sessions.length === 0) return null;
  log.info(`reopening ${sessions.length} session(s): ${idsOf(sessions)}`);
  const outcomes = await Promise.all(
    sessions.map(async ({ sessionId, cols, rows, elevated }) => {
      try {
        await terminals.open(sessionId, cols, rows, elevated, true);
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
        const { open, running, exit } = terminals.status(sessionId);
        // Not open is somebody having closed it, which is not a failure.
        if (open && !running) throw new Error(`Claude Code ended as soon as it started (code ${exit?.code ?? 'unknown'}).`);
        return null;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        log.warn(`${sessionId} could not be reopened: ${reason}`);
        const summary = index.get(sessionId);
        return { sessionId, projectName: summary?.projectName ?? null, title: summary?.title ?? null, reason };
      }
    }),
  );
  const failed = outcomes.filter((o) => o !== null);
  return failed.length > 0 ? { at: localIso(new Date()), sessions: failed } : null;
}

/**
 * Reads the list and deletes it, in that order and before anything is started:
 * if starting them brought this process down, the next one must not try again.
 */
function takeList(file: string): SessionToReopen[] {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
    fs.rmSync(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn(`${file} could not be taken`, err);
    return [];
  }
  try {
    const content = JSON.parse(raw) as ReopenFile;
    const age = Date.now() - Date.parse(content.savedAt);
    if (!(age < MAX_AGE_MS)) {
      log.info(`not reopening what was left at ${content.savedAt}: that was too long ago`);
      return [];
    }
    return content.sessions.filter((s) => UUID_RE.test(s.sessionId));
  } catch (err) {
    log.warn(`the list of sessions to reopen could not be read`, err);
    return [];
  }
}

function idsOf(sessions: SessionToReopen[]): string {
  return sessions.map((s) => s.sessionId).join(', ');
}

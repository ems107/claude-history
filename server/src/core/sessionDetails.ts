import fsp from 'node:fs/promises';
import type { SessionDetail } from '@claude-history/shared';
import type { SessionIndex } from './index.ts';
import { linkWorkflowCalls, loadSubagents, type ParsedTranscript, parseTranscript } from './parser.ts';

/** How long a conversation nobody asks for again stays in memory. */
const KEEP_MS = 5 * 60_000;
/** The biggest one here is 22 MB as JSON, so this is a bound on memory. */
const MAX_KEPT = 4;

interface Running {
  key: string;
  parsed: Promise<ParsedTranscript>;
}

interface Kept {
  key: string;
  parsed: ParsedTranscript;
  expiry: NodeJS.Timeout;
}

/**
 * The conversations the viewer opens, each read once per change of its file.
 *
 * A transcript is read whole every time, over a second for the biggest, and a
 * session at work is asked for twice per line it writes by every tab showing it.
 * Unshared, those reads outran the writes and piled up, and everything else this
 * process answers waited behind them.
 *
 * So one session has ONE read at a time. Whoever arrives during it with the file
 * already changed waits for the next, which is one for all of them however many
 * lines were written meanwhile.
 */
export class SessionDetails {
  private readonly running = new Map<string, Running>();
  private readonly kept = new Map<string, Kept>();
  /** How many messages each conversation had when it was last sent. */
  private readonly tallies = new Map<string, number>();

  constructor(
    private readonly index: SessionIndex,
    private readonly projectsDir: string,
  ) {}

  /** The whole conversation, or null for a session the index does not have. */
  async read(id: string): Promise<SessionDetail | null> {
    for (let waited = false; ; waited = true) {
      const scanned = this.index.getScanned(id);
      if (!scanned) return null;
      const subagents = await loadSubagents(scanned.sessionDir);
      // Workflow agents have no call of their own yet — `linkWorkflowCalls` gives
      // them the run's, which must not make that call open one of them.
      const agentIdByToolUse = new Map(subagents.filter((a) => a.toolUseId).map((a) => [a.toolUseId, a.agentId]));
      // Taken before reading, so a line written during the read makes the next
      // request read again rather than believe this one had it. The agents are
      // part of it because the parse draws each one on the call that ran it.
      const { size, mtimeMs } = await fsp.stat(scanned.filePath);
      const key = JSON.stringify([scanned.filePath, size, mtimeMs, [...agentIdByToolUse]]);

      let parsed = this.fromMemory(id, key);
      if (!parsed) {
        const running = this.running.get(id);
        // After one wait, whatever is running began after this request arrived,
        // so it holds all this request came for even if the file moved again.
        // Without that, a session that never stops writing would never be drawn.
        if (running && running.key !== key && !waited) {
          await running.parsed.catch(() => undefined);
          continue;
        }
        parsed = await (running?.parsed ?? this.start(id, key, scanned.filePath, agentIdByToolUse));
      }

      const summary = this.index.get(id);
      if (!summary) return null;
      linkWorkflowCalls(subagents, parsed.turns);
      this.tallies.set(id, parsed.tally);
      const { forkedFrom, prLinks, ...conversation } = parsed;
      return {
        ...conversation,
        summary,
        subagents,
        ancestry: {
          // The enrichment may not have run yet; the parse just read the same field.
          forkedFrom: summary.enrichment?.forkedFrom ?? forkedFrom,
          descendants: summary.descendants,
        },
        prLinks: prLinks.length > 0 ? prLinks : (summary.enrichment?.prLinks ?? []),
      };
    }
  }

  /** What a reader of this session has been shown, or null when nobody has opened it. */
  tallyShown(id: string): number | null {
    return this.tallies.get(id) ?? null;
  }

  private start(id: string, key: string, filePath: string, agentIdByToolUse: Map<string, string>): Promise<ParsedTranscript> {
    const parsed = parseTranscript(filePath, agentIdByToolUse, this.projectsDir);
    this.running.set(id, { key, parsed });
    // Attached before anybody can await it, so it has run by the time they go on.
    parsed.then(
      (result) => {
        this.running.delete(id);
        this.keep(id, key, result);
      },
      () => this.running.delete(id),
    );
    return parsed;
  }

  private fromMemory(id: string, key: string): ParsedTranscript | null {
    const kept = this.kept.get(id);
    if (kept?.key !== key) return null;
    this.keep(id, key, kept.parsed);
    return kept.parsed;
  }

  /** Last in the map is the most recently used, so the first is what goes. */
  private keep(id: string, key: string, parsed: ParsedTranscript): void {
    this.drop(id);
    const expiry = setTimeout(() => this.drop(id), KEEP_MS);
    expiry.unref();
    this.kept.set(id, { key, parsed, expiry });
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= MAX_KEPT) break;
      this.drop(oldest);
    }
  }

  private drop(id: string): void {
    const kept = this.kept.get(id);
    if (!kept) return;
    clearTimeout(kept.expiry);
    this.kept.delete(id);
  }
}

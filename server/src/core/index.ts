import { EventEmitter } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import type {
  AppSettings,
  ToneChoice,
  FileCommentRecord,
  FileReviewRecord,
  IndexState,
  LiveSessionEntry,
  PlanCommentRecord,
  PlanReviewRecord,
  PriceTable,
  ProjectInfo,
  RevisionCommentRecord,
  RevisionReviewRecord,
  SessionEnrichment,
  SessionSummary,
  StarredMessage,
} from '@claude-history/shared';
import {
  APP_NAME_MAX,
  AUTO_RELOAD_MESSAGE_MAX,
  ACTIVE_SESSIONS_MAX,
  ACTIVE_SESSIONS_MIN,
  CLAUDE_EFFORTS,
  CLAUDE_MODELS,
  DEFAULT_PRICES,
  DEFAULT_SETTINGS,
  defaultSettings,
  flipOf,
  GIT_FETCH_MODES,
  offeredChatMode,
  GIT_MERGE_MODES,
  GIT_PULL_MODES,
  GIT_PUSH_MODES,
  LIVE_BUSY,
  LIVE_WAITING,
  LOG_LEVEL_CHOICES,
  MIN_LOG_RETENTION_DAYS,
  MIN_USAGE_INTERVAL_SECONDS,
  MIN_USAGE_RATE_LIMIT_SECONDS,
  NOTIFICATION_TONE_IDS,
  NOTIFY_VOICE_NAME_MAX,
  NOTIFY_VOLUME_MAX,
  NOTIFY_VOLUME_MIN,
  normalizeLogoColor,
  TONE_INHERIT,
} from '@claude-history/shared';
import type { AppConfig } from '../config.ts';
import { CACHE_VERSION, DiskCache, readJsonFileOrQuarantine, writeJsonAtomic, type CacheKey } from './cache.ts';
import { UserdataBackups, type UserdataCounts } from './userdataBackups.ts';
import type { AuthConfig } from './auth.ts';
import { enrichSession, type SearchBlock } from './enricher.ts';
import type { GitStoredPath } from './gitRepos.ts';
import { appendedText, safeParse, str } from './jsonl.ts';
import { readHistoryData, type HistoryData } from './history.ts';
import { readLiveSessions } from './live.ts';
import { createLogger } from './logger.ts';
import {
  buildProjects,
  normalizeProjectKey,
  sanitizeHiddenProjects,
  sanitizeProjectGroups,
} from './projects.ts';
import { scanSessions, type ScannedSession } from './scanner.ts';
import { summarizeSession } from './summarizer.ts';

const log = createLogger('index');

/**
 * How long a session rests after its full read, in times what the read took.
 * Every line written to it asks for another, and one of 160 MB takes over a
 * second: without a rest, a few of those at work are all this process does. A
 * multiple rather than a time, so the ordinary session stays a tenth of a second
 * behind its file and a slow machine rests for longer.
 */
const ENRICH_REST = 4;

/** A star belongs to one message of one transcript, and nothing else identifies it. */
function starKey(sessionId: string, uuid: string): string {
  return `${sessionId}:${uuid}`;
}

/**
 * A stack of remarks belongs to one plan of one session.
 *
 * The plan half is the `ExitPlanMode` call's `toolUseId`, which is what gives a
 * rejection a clean stack for free: Claude submits again under a new id rather
 * than editing the old call.
 */
function planReviewKey(sessionId: string, planKey: string): string {
  return `${sessionId}:${planKey}`;
}

/**
 * A basket of diff remarks belongs to one COMPARISON of one session.
 *
 * `comparisonKey` is a hash of the two branch names, minted in the browser — a
 * name can hold a `/`, which cannot travel in a path segment, and hashing it is
 * also what keeps the URL from carrying anything a reader has to escape.
 */
function revisionReviewKey(sessionId: string, comparisonKey: string): string {
  return `${sessionId}:${comparisonKey}`;
}

/**
 * A whole number at or above `min`, falling back to the stored value. The
 * fallback matters: settings arrive from a JSON body, where a cleared number
 * input is NaN — and a NaN floor compares false against everything, quietly
 * turning "at most one read every N seconds" into "read every time".
 */
/** Stored repository paths, tolerating the plain-string form as well as the record. */
function readStoredPaths(raw: (GitStoredPath | string)[] | undefined): GitStoredPath[] {
  if (!Array.isArray(raw)) return [];
  const out: GitStoredPath[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      if (entry.trim()) out.push({ path: entry, addedAt: '' });
    } else if (entry && typeof entry.path === 'string' && entry.path.trim()) {
      out.push({ path: entry.path, addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : '' });
    }
  }
  return out;
}

/**
 * A setting whose value is one of a fixed list. Anything else is refused back
 * to the SHIPPED value rather than to the current one: the stored value is
 * itself suspect once something unknown has been written over it, and these
 * end up as flags on a git command line.
 */
function oneOf<T extends string>(
  choices: readonly T[],
  patched: T | undefined,
  current: T,
  field: string,
): T {
  const value = patched ?? current;
  if (choices.includes(value)) return value;
  log.warn(`${field} was ${JSON.stringify(value)} — not one of ${choices.join(', ')}`);
  return choices[0];
}

function clampInt(patched: number | undefined, current: number, min: number): number {
  const value = Math.round(patched ?? current);
  if (!Number.isFinite(value)) return Math.max(min, Number.isFinite(current) ? current : min);
  return Math.max(min, value);
}

/**
 * A per-kind notification tone, which may legitimately be `inherit`.
 *
 * Anything the catalogue does not know falls back to the field's DEFAULT rather
 * than to `none`: an id we cannot read is a bug or a retired tone, and neither
 * of those is somebody asking for silence.
 */
function toneChoice(value: ToneChoice, fallback: ToneChoice): ToneChoice {
  if (value === TONE_INHERIT) return value;
  return (NOTIFICATION_TONE_IDS as readonly string[]).includes(value) ? value : fallback;
}

/**
 * Did Claude answer in this session since the last scan?
 *
 * Reads only the bytes appended and looks for a real `assistant` line. The
 * substring is checked first because it settles the common case (a sidecar
 * rewrite) without parsing anything; it is not trusted on its own, since a
 * tool result quoting a transcript carries the same text — this app's own
 * sessions are full of them.
 */
async function hasAssistantWrite(s: ScannedSession, previousBytes: number): Promise<boolean> {
  // Shrunk or rewritten: there is no delta to read, so fall back to counting
  // it. Rare, and erring towards one extra read beats missing real spend.
  if (s.sizeBytes < previousBytes) return true;
  if (s.sizeBytes === previousBytes) return false;
  try {
    const text = await appendedText(s.filePath, previousBytes);
    if (!text.includes('"type":"assistant"')) return false;
    for (const line of text.split('\n')) {
      const rec = safeParse(line);
      if (rec && str(rec.type) === 'assistant') return true;
    }
    return false;
  } catch {
    // The file went away or is locked mid-write; the next scan will tell.
    return false;
  }
}

interface IndexCacheFile {
  version: number;
  files: Record<string, { size: number; mtimeMs: number; summary: SessionSummary }>;
}

interface EnrichedEntry extends CacheKey {
  enrichment: SessionEnrichment;
  /**
   * Bytes of `subagents/*.jsonl` when this was computed. The cache key is the
   * session file's (size, mtime), and the agents' spend is now part of the
   * enrichment — but their files grow on their own, so without this a running
   * agent's cost would stay frozen at whatever it was when the parent last
   * wrote a line.
   */
  subagentBytes: number;
}

export interface TextEntry extends CacheKey {
  blocks: SearchBlock[];
}

/**
 * Everything a reader can tell apart about what is running, in one string, so
 * `refreshLive` can keep quiet when a rewritten status file says what the last
 * one said.
 *
 * `updatedAt` is deliberately not in it on its own: it moves on every write,
 * which is precisely the noise being filtered, and nothing shows it. What is
 * shown is `flipOf` — the clock under the idle and
 * waiting badges — so that is what goes in, and a CLI too old to write a
 * `statusUpdatedAt` still gets its clock moved.
 */
function liveFingerprint(live: readonly LiveSessionEntry[]): string {
  return live
    .map((l) =>
      JSON.stringify([
        l.pid,
        l.sessionId,
        l.cwd,
        l.status,
        l.waitingFor,
        l.name,
        l.startedAt,
        flipOf(l),
        l.busySince,
        l.entrypoint,
      ]),
    )
    .sort()
    .join();
}

/**
 * In-memory index of all sessions. Summaries come from a cheap head/tail scan
 * (disk-cached by size+mtime); enrichment runs in the background afterwards
 * and progressively fills token totals, PR links and resume ancestry.
 *
 * Events: 'session-updated' (id), 'sessions-changed' (ids), 'index-progress'
 * ({enriched, total}), 'stars-changed'.
 */
export class SessionIndex {
  readonly events = new EventEmitter();
  readonly cache: DiskCache;
  private sessions = new Map<string, SessionSummary>();
  private scanned = new Map<string, ScannedSession>();
  private history: HistoryData = { entries: [], sessionProject: new Map() };
  private live: LiveSessionEntry[] = [];
  /**
   * When each open turn began — `LiveInfo.busySince`. In memory, never
   * persisted, like every transition: a stop is a transition and nothing on
   * disk records one, and neither does anything record a start.
   */
  private turnStarts = new Map<string, number>();
  /** Local title renames — stored in userdata.json, NEVER written to ~/.claude. */
  private titleOverrides: Record<string, string> = {};
  /** Pinned session ids — stored in userdata.json. */
  private pins = new Set<string>();
  /**
   * Starred messages, keyed `<sessionId>:<uuid>` — stored in userdata.json,
   * text and all. A Map rather than the array on disk so the viewer can ask
   * about one message without walking the list.
   */
  private stars = new Map<string, StarredMessage>();
  /**
   * Remarks left on plans, keyed `<sessionId>:<toolUseId>` — stored in
   * userdata.json. A Map for the star's reason: the panel asks about one plan
   * at a time and must not walk the list to find it.
   */
  private planReviews = new Map<string, PlanReviewRecord>();
  /**
   * Remarks left on files of a session's project, keyed by the session ALONE —
   * stored in userdata.json. One basket per session rather than one per file,
   * which is what makes browsing a project one activity and one paste: the file
   * each remark is about travels inside it.
   */
  private fileReviews = new Map<string, FileReviewRecord>();
  /**
   * Remarks on a branch comparison, keyed `<sessionId>:<comparisonKey>` —
   * stored in userdata.json. One basket per pair of branches, so switching the
   * base and switching back finds the review you left rather than an empty one.
   */
  private revisionReviews = new Map<string, RevisionReviewRecord>();
  /** Custom model price table — null means "use defaults". */
  private prices: PriceTable | null = null;
  /** User settings — stored in userdata.json alongside renames and pins. */
  private settings: AppSettings = { ...DEFAULT_SETTINGS };
  /**
   * Remote-access credentials — stored in userdata.json, under its own key and
   * NOT in `settings`, which is served whole to every authenticated browser.
   * Null means none have been set, which is what keeps remote access off.
   */
  private auth: AuthConfig | null = null;
  /**
   * The GIT tab's repository lists. Data, not settings: they are lists rather
   * than validated scalars, and the settings pruning in `applyUserdata` would
   * fight them. Stored in userdata.json like everything else the user owns.
   */
  private gitRepos: GitStoredPath[] = [];
  private gitScanRoots: GitStoredPath[] = [];
  private gitHidden = new Set<string>();
  state: IndexState = 'scanning';
  cacheHits = 0;
  private enriching = false;
  /** Sessions being enriched for a write, and whether another one came meanwhile. */
  private readonly enrichRuns = new Map<string, { again: boolean }>();

  /** Dated copies of `userdata.json` — the only state that cannot be rebuilt. */
  readonly backups: UserdataBackups;

  constructor(private readonly config: AppConfig) {
    this.cache = new DiskCache(config.cacheDir);
    this.backups = new UserdataBackups(config.userdataFile);
    this.events.setMaxListeners(100); // one set of listeners per SSE client
  }

  async build(): Promise<void> {
    this.state = 'scanning';
    await this.cache.init();
    const indexCache = await this.cache.loadIndex<IndexCacheFile>();
    this.history = await readHistoryData(this.config.historyFile);
    // This is the one file whose loss is permanent, so a copy of anything
    // unparseable is kept before we carry on with the defaults and the first
    // write of the run overwrites it.
    const stored = await readJsonFileOrQuarantine<{
      titleOverrides?: Record<string, string>;
      pins?: string[];
      stars?: StarredMessage[];
      planReviews?: PlanReviewRecord[];
      fileReviews?: FileReviewRecord[];
      revisionReviews?: RevisionReviewRecord[];
      prices?: PriceTable;
      settings?: Partial<AppSettings>;
      auth?: AuthConfig;
      gitRepos?: (GitStoredPath | string)[];
      gitScanRoots?: (GitStoredPath | string)[];
      gitHidden?: string[];
    }>(this.config.userdataFile);
    if (stored.moveError) {
      log.error(
        `${this.config.userdataFile} does not parse and no copy of it could be made — the renames, pins, stars, prices and settings in it are about to be replaced by the defaults`,
        { parseError: String(stored.error), moveError: String(stored.moveError) },
      );
    } else if (stored.movedTo) {
      // What happens NEXT is not decided here — a backup may put it all back —
      // so this line says what was found and nothing about the outcome.
      log.error(`${this.config.userdataFile} does not parse — kept it as ${stored.movedTo}`, {
        parseError: String(stored.error),
      });
    }
    // Quarantining the broken file was only half of it: something has to go back
    // in its place, or every rename, pin and star is still gone. The newest copy
    // that parses is that something.
    let userdata = stored.data;
    let recoveredFrom: string | null = null;
    if (!userdata && (stored.movedTo || stored.moveError)) {
      const fromBackup = (await this.backups.recoverFromBackup()) as typeof userdata;
      if (fromBackup) {
        userdata = fromBackup;
        recoveredFrom = this.backups.recovery?.from ?? null;
        log.error(
          `restored ${this.config.userdataFile} from the backup ${recoveredFrom ?? '(unknown)'} — nothing was lost`,
        );
      } else {
        log.error(
          `there is no usable backup in ${this.backups.directory} — starting from the defaults, and the renames, pins, stars, prices and settings that were in that file are gone`,
        );
      }
    }
    this.applyUserdata(userdata);
    // Before any write of this run, so the guard that spots one emptying the
    // file has something to compare against, and so a version change or a new
    // day is recorded even on an install nobody touches.
    await this.backups.start(this.userdataCounts());
    // Put the recovered state back on disk rather than leaving it in memory: a
    // crash before the next star would otherwise lose it a second time.
    if (recoveredFrom) await this.saveUserdata();

    const scanned = await scanSessions(this.config.projectsDir);
    const seen = new Set<string>();
    for (const s of scanned) {
      seen.add(s.id);
      this.scanned.set(s.id, s);
      const cached = indexCache?.files[s.filePath];
      if (cached && cached.size === s.sizeBytes && cached.mtimeMs === s.mtimeMs) {
        // Live/enrichment/descendants/overrides are runtime state — never trust them from cache.
        this.sessions.set(s.id, {
          ...cached.summary,
          subagentCount: s.subagentCount,
          enrichment: null,
          live: null,
          descendants: [],
          originalTitle: null,
          pinned: false,
        });
        this.cacheHits++;
      } else {
        await this.refreshSummary(s);
      }
    }
    // Prune sessions whose files disappeared.
    for (const id of [...this.sessions.keys()]) {
      if (!seen.has(id)) {
        this.sessions.delete(id);
        this.scanned.delete(id);
      }
    }

    this.saveIndexCache();
    await this.refreshLive();
    this.state = 'enriching';
    void this.enrichAll();
  }

  /**
   * Incremental rescan for watcher updates: re-summarize files whose
   * size/mtime changed, add new ones, prune deleted ones.
   *
   * Also classifies each change: `assistantIds` are the sessions where the
   * bytes appended contain a real `assistant` line, i.e. Claude answered. Only
   * those mean tokens were spent — a typed prompt, a tool result and the
   * sidecar lines rewritten every turn all move the file without moving the
   * subscription figures, and reading usage for them was pure noise.
   *
   * `agents` is the same idea one level down: which subagent transcripts grew.
   * A session with eleven agents is eleven conversations of 350-500 KB, and
   * "something under this session moved" would have a browser watching one of
   * them re-read all eleven on every write.
   */
  async rescan(): Promise<void> {
    const scanned = await scanSessions(this.config.projectsDir);
    const seen = new Set<string>();
    const changed: string[] = [];
    const assistantIds: string[] = [];
    const agents: { sessionId: string; agentId: string }[] = [];
    for (const s of scanned) {
      seen.add(s.id);
      const prev = this.scanned.get(s.id);
      if (
        prev &&
        prev.sizeBytes === s.sizeBytes &&
        prev.mtimeMs === s.mtimeMs &&
        prev.subagentCount === s.subagentCount &&
        // An agent writing into its own transcript changes what this session
        // cost without touching a byte of its file.
        prev.subagentBytes === s.subagentBytes
      ) {
        continue;
      }
      // Classify before refreshSummary records the new size — the previous one
      // is where the delta starts. A file we have never seen is deliberately
      // not counted: a new session's first write is its header and prompt, and
      // a resumed one is copied history whose tokens were spent long ago.
      if (prev && (await hasAssistantWrite(s, prev.sizeBytes))) assistantIds.push(s.id);
      // An agent that wrote, or one that has just appeared. A file we have never
      // seen is listed on purpose here, unlike the assistant test above: its
      // whole transcript is news to anyone watching, not tokens spent long ago.
      for (const [agentId, size] of Object.entries(s.subagentSizes)) {
        if (prev?.subagentSizes[agentId] !== size) agents.push({ sessionId: s.id, agentId });
      }
      await this.refreshSummary(s);
      changed.push(s.id);
      void this.enrichAfterWrite(s.id);
    }
    for (const id of [...this.sessions.keys()]) {
      if (!seen.has(id)) {
        this.sessions.delete(id);
        this.scanned.delete(id);
        changed.push(id);
      }
    }
    if (changed.length > 0) {
      this.applyLive();
      this.saveIndexCache();
      this.events.emit('sessions-changed', { ids: changed, assistantIds, agents });
    }
  }

  /**
   * Re-read what is running, and say which sessions came or went.
   *
   * The ids are the membership difference and not the whole list: a busy/idle
   * flip writes to that directory too, and it changes nothing about who holds a
   * transcript. What it does change is every `blockedReason` that names a
   * terminal, so those -- and only those -- are worth re-asking for.
   */
  async refreshLive(): Promise<void> {
    const before = new Set(this.live.map((l) => l.sessionId));
    const wasSaying = liveFingerprint(this.live);
    // What we last read is what an unreadable file falls back to: a busy CLI
    // rewrites its status file under us, and a dropped entry is a badge gone.
    this.live = await readLiveSessions(this.config.sessionsDir, this.live);
    const after = new Set(this.live.map((l) => l.sessionId));
    // What the pid file cannot say: when the open TURN began. `statusUpdatedAt`
    // moves on every flip — answering a permission restarts it — so the moment
    // a session is first seen busy is remembered here, and survives the
    // waiting↔busy flips a dialog causes. Anything else ends the turn. A server
    // restarted mid-turn starts empty and adopts the flip the file still holds,
    // which is the best it can know.
    for (const l of this.live) {
      if (l.status === LIVE_BUSY) {
        if (!this.turnStarts.has(l.sessionId)) this.turnStarts.set(l.sessionId, flipOf(l) ?? Date.now());
      } else if (l.status !== LIVE_WAITING) {
        this.turnStarts.delete(l.sessionId);
      }
      l.busySince = this.turnStarts.get(l.sessionId) ?? null;
    }
    for (const id of this.turnStarts.keys()) if (!after.has(id)) this.turnStarts.delete(id);
    const ids = [...new Set([...before, ...after])].filter((id) => before.has(id) !== after.has(id));
    this.applyLive();
    // Silence when nothing moved. The event costs every browser a refetch of
    // the whole list, and most of what wakes this method is not news: a CLI
    // rewrites its status file to say the same thing it said a moment ago.
    // `ids` alone cannot decide it — a busy/idle flip is real news and carries
    // none — so the whole of what a reader can tell apart is compared instead.
    if (ids.length > 0 || liveFingerprint(this.live) !== wasSaying) {
      this.events.emit('live-changed', ids);
    }
  }

  private applyLive(): void {
    const byId = new Map(this.live.map((l) => [l.sessionId, l]));
    for (const s of this.sessions.values()) {
      const l = byId.get(s.id);
      s.live = l
        ? {
            pid: l.pid,
            status: l.status,
            waitingFor: l.waitingFor,
            name: l.name,
            startedAt: l.startedAt,
            updatedAt: l.updatedAt,
            statusUpdatedAt: l.statusUpdatedAt,
            busySince: l.busySince,
          }
        : null;
    }
  }

  async reloadHistory(): Promise<void> {
    this.history = await readHistoryData(this.config.historyFile);
  }

  /**
   * Re-summarize one session file (initial build and watcher updates).
   *
   * **A fresh summary knows nothing the file does not say, and two of its fields
   * are not in the file.** `live` is put back by `applyLive()` and the overrides
   * by `withOverride()` at serve time; `enrichment` and `descendants` have
   * nothing behind them, so a summary rebuilt from scratch answers without them
   * — and that gap is drawn. The enricher fills the first one back in ~100 ms
   * later, which sounds like nothing until you watch a session work: every line
   * it writes took the cost, the compaction count and the PR and fork badges out
   * of its row and put them back, and the meta line shoved the LIVE and WORKING
   * badges sideways twice a second. The second field is worse — only a CHILD
   * being re-enriched restores `descendants`, which may never happen, so a
   * parent that grew lost its "branched into" chips for good.
   *
   * So they are carried across: one message stale for a tenth of a second beats
   * absent, which is the same call the session header used to make for itself
   * before this made it unnecessary. A session that has never been enriched
   * still has null here, because there is nothing to remember.
   */
  async refreshSummary(s: ScannedSession): Promise<void> {
    try {
      const next = await summarizeSession(s, this.history.sessionProject);
      const prev = this.sessions.get(s.id);
      if (prev?.enrichment) next.enrichment = prev.enrichment;
      if (prev && prev.descendants.length > 0) next.descendants = prev.descendants;
      this.sessions.set(s.id, next);
      this.scanned.set(s.id, s);
    } catch (err) {
      log.warn(`failed to summarize ${s.filePath}`, err);
    }
  }

  private saveIndexCache(): void {
    const files: IndexCacheFile['files'] = {};
    for (const [id, s] of this.scanned) {
      const summary = this.sessions.get(id);
      if (!summary) continue;
      files[s.filePath] = {
        size: s.sizeBytes,
        mtimeMs: s.mtimeMs,
        summary: { ...summary, enrichment: null, live: null, descendants: [], originalTitle: null, pinned: false },
      };
    }
    this.cache.scheduleSaveIndex({ version: CACHE_VERSION, files } satisfies IndexCacheFile);
  }

  private async enrichAll(): Promise<void> {
    if (this.enriching) return;
    this.enriching = true;
    try {
      const total = this.scanned.size;
      let done = 0;
      for (const s of [...this.scanned.values()].sort((a, b) => b.mtimeMs - a.mtimeMs)) {
        await this.enrichOne(s);
        done++;
        if (done % 5 === 0 || done === total) {
          this.events.emit('index-progress', { enriched: done, total });
        }
      }
      this.state = 'ready';
    } finally {
      this.enriching = false;
    }
  }

  /**
   * Enrich a session that has just been written to: one read at a time, a rest
   * after each, and the last write always gets one of its own.
   */
  private async enrichAfterWrite(id: string): Promise<void> {
    const running = this.enrichRuns.get(id);
    if (running) {
      running.again = true;
      return;
    }
    const run = { again: true };
    this.enrichRuns.set(id, run);
    while (run.again) {
      run.again = false;
      const scanned = this.scanned.get(id);
      if (!scanned) break;
      const startedAt = performance.now();
      await this.enrichOne(scanned);
      await setTimeout((performance.now() - startedAt) * ENRICH_REST, undefined, { ref: false });
    }
    this.enrichRuns.delete(id);
  }

  async enrichOne(s: ScannedSession): Promise<void> {
    if (!this.sessions.has(s.id)) return;
    const key: CacheKey = { size: s.sizeBytes, mtimeMs: s.mtimeMs };
    try {
      let enriched = await this.cache.loadEntry<EnrichedEntry>('enriched', s.id, key);
      const textOk = (await this.cache.loadEntry<TextEntry>('text', s.id, key)) !== null;
      // The agents' bytes are checked apart from the cache key: nothing about
      // the session file changes when one of them writes another answer.
      if (enriched && enriched.subagentBytes !== s.subagentBytes) enriched = null;
      if (!enriched || !textOk) {
        const data = await enrichSession(s.filePath, s.id, s.sessionDir);
        enriched = { ...key, enrichment: data.enrichment, subagentBytes: s.subagentBytes };
        await this.cache.saveEntry('enriched', s.id, enriched);
        await this.cache.saveEntry('text', s.id, { ...key, blocks: data.searchBlocks } satisfies TextEntry);
      }
      // Looked up now and not before the read: a line written meanwhile has put
      // another summary in its place, and figures left on the old one are lost.
      const summary = this.sessions.get(s.id);
      if (!summary) return;
      summary.enrichment = enriched.enrichment;
      this.linkFork(s.id, enriched.enrichment.forkedFrom);
      this.events.emit('session-updated', s.id);
    } catch (err) {
      log.warn(`failed to enrich ${s.filePath}`, err);
    }
  }

  /** The reverse of `forkedFrom`: the parent gets to know what was branched off it. */
  private linkFork(id: string, forkedFrom: string | null): void {
    if (!forkedFrom) return;
    const parent = this.sessions.get(forkedFrom);
    if (parent && !parent.descendants.includes(id)) {
      parent.descendants.push(id);
      this.events.emit('session-updated', forkedFrom);
    }
  }

  /**
   * The text search reads, which for a session at work may be a few lines behind
   * the file: the enrichment that writes it rests between reads, and the
   * alternative is finding nothing in that session but its first prompt.
   */
  async loadTextBlocks(id: string): Promise<TextEntry | null> {
    return this.scanned.has(id) ? this.cache.loadEntry<TextEntry>('text', id) : null;
  }

  private withOverride(s: SessionSummary): SessionSummary {
    const override = this.titleOverrides[s.id];
    const pinned = this.pins.has(s.id);
    if (!override && !pinned) return s;
    return {
      ...s,
      pinned,
      ...(override ? { title: override, titleSource: 'local' as const, originalTitle: s.title } : {}),
    };
  }

  /** What the file holds right now, as the backup guard counts it. */
  private userdataCounts(): UserdataCounts {
    return {
      titleOverrides: Object.keys(this.titleOverrides).length,
      pins: this.pins.size,
      stars: this.stars.size,
      // Counted in REMARKS rather than in stacks: losing one stack of nine is
      // the loss worth taking a copy over, and a count of stacks would call
      // that no change at all.
      planComments: [...this.planReviews.values()].reduce((n, r) => n + r.comments.length, 0),
      // Counted the same way and for the same reason — one basket holds every
      // file of a session, so counting baskets would call losing nine remarks
      // across four files no change at all.
      fileComments: [...this.fileReviews.values()].reduce((n, r) => n + r.comments.length, 0),
      /** And the same again for the remarks on a branch comparison. */
      revisionComments: [...this.revisionReviews.values()].reduce((n, r) => n + r.comments.length, 0),
      // Counted like the rest so a write that drops the credentials leaves a
      // copy behind. Losing them locks every remote device out until someone
      // walks to the machine — recoverable, but only from a backup.
      auth: this.auth ? 1 : 0,
      // Inside `settings`, and the only thing in there worth counting: every
      // other setting has a default to fall back on, these are names somebody
      // typed and nothing else in the file could put them back.
      projectGroups: this.settings.projectGroups.length,
    };
  }

  /**
   * Take what was read from `userdata.json` — or from a backup — into memory.
   *
   * Separate from `build()` because a restore has to do exactly this, in a
   * running server, and two copies of it would drift on the first key added.
   */
  private applyUserdata(userdata: {
    titleOverrides?: Record<string, string>;
    pins?: string[];
    stars?: StarredMessage[];
    planReviews?: PlanReviewRecord[];
    fileReviews?: FileReviewRecord[];
    revisionReviews?: RevisionReviewRecord[];
    prices?: PriceTable;
    settings?: Partial<AppSettings>;
    auth?: AuthConfig;
    gitRepos?: (GitStoredPath | string)[];
    gitScanRoots?: (GitStoredPath | string)[];
    gitHidden?: string[];
  } | null): void {
    this.titleOverrides = userdata?.titleOverrides ?? {};
    this.pins = new Set(userdata?.pins ?? []);
    // Keyed on two fields, so a record without them would answer for the key
    // "undefined:undefined" and shadow the next one like it. Worth filtering
    // because this data no longer comes only from our own endpoint: a restored
    // backup may have been written by an older version, or edited by hand.
    this.stars = new Map(
      (userdata?.stars ?? [])
        .filter((s) => typeof s?.sessionId === 'string' && typeof s.uuid === 'string')
        .map((s) => [starKey(s.sessionId, s.uuid), s]),
    );
    // Same filter as the stars, for the same reason, plus one of its own: a
    // stack with no remarks left in it is nothing to keep, and a record with a
    // broken `comments` would make the panel walk undefined.
    this.planReviews = new Map(
      (userdata?.planReviews ?? [])
        .filter(
          (r) =>
            typeof r?.sessionId === 'string' &&
            typeof r.planKey === 'string' &&
            Array.isArray(r.comments) &&
            r.comments.length > 0,
        )
        .map((r) => [planReviewKey(r.sessionId, r.planKey), r]),
    );
    // Same filters as the stacks above, minus the key: a basket IS its session.
    this.fileReviews = new Map(
      (userdata?.fileReviews ?? [])
        .filter(
          (r) => typeof r?.sessionId === 'string' && Array.isArray(r.comments) && r.comments.length > 0,
        )
        .map((r) => [r.sessionId, r]),
    );
    // And the same again, keyed on the comparison the remarks are about.
    this.revisionReviews = new Map(
      (userdata?.revisionReviews ?? [])
        .filter(
          (r) =>
            typeof r?.sessionId === 'string' &&
            typeof r.comparisonKey === 'string' &&
            typeof r.currentBranch === 'string' &&
            typeof r.baseBranch === 'string' &&
            Array.isArray(r.comments) &&
            r.comments.length > 0,
        )
        .map((r) => [revisionReviewKey(r.sessionId, r.comparisonKey), r]),
    );
    this.prices = userdata?.prices ?? null;
    // Every field or it is not credentials at all: a half-written record here
    // would be a password nobody can use and, worse, a `configured: true` that
    // hides the "set a username and password" panel behind a login nobody can
    // pass. Treated as absent, which the UI already knows how to fix.
    //
    // Absent means GONE, including on a restore, and that is deliberate: a
    // stored copy is the file, and "restore this copy" has to mean the file
    // afterwards IS that copy — the confirmation in the panel promises exactly
    // that. Every copy older than remote access carries no credentials, so
    // restoring one does revoke every signed-in device and switch the feature
    // off. That is recoverable (a `pre-restore` copy is taken first, and
    // credentials are set at the machine anyway), whereas a restore that
    // quietly kept two keys back would make the promise false for good.
    const auth = userdata?.auth;
    this.auth =
      auth && typeof auth.username === 'string' && typeof auth.passwordHash === 'string' && typeof auth.secret === 'string'
        ? auth
        : null;
    // Only keys we still have: a setting that is retired would otherwise live
    // on in userdata.json forever, be served by /api/settings and read as
    // current — which is exactly what happened to chatModel/chatEffort.
    const saved = (userdata?.settings ?? {}) as Record<string, unknown>;
    const known = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).filter((k) => k in saved).map((k) => [k, saved[k]]));
    // A dev instance starts from its own defaults (DEV_SETTING_OVERRIDES), and
    // only where nothing was saved: anything switched on there stays on.
    this.settings = { ...defaultSettings(this.config.devInstance), ...(known as Partial<AppSettings>) };
    // Nothing above checks a single TYPE, which is fine while every setting is a
    // scalar — a nonsense string is served and then clamped by the next write.
    // The two project lists are not scalars: a `hiddenProjects: "foo"` put here
    // by hand would reach the filter sidebar, where `.includes` on a string
    // answers about letters. Same functions the write path uses, so a file
    // edited by hand and a `PUT` cannot end up meaning different things.
    this.settings.hiddenProjects = sanitizeHiddenProjects(this.settings.hiddenProjects);
    this.settings.projectGroups = sanitizeProjectGroups(this.settings.projectGroups);
    // A copy saved while the composer was still offered runs the terminal now.
    this.settings.chatMode = offeredChatMode(this.settings.chatMode);
    // The GIT tab's lists. Objects rather than bare strings, so a future alias
    // or pin needs no migration — but a plain string is still read, in case one
    // was ever written by hand.
    this.gitRepos = readStoredPaths(userdata?.gitRepos);
    this.gitScanRoots = readStoredPaths(userdata?.gitScanRoots);
    this.gitHidden = new Set(userdata?.gitHidden ?? []);
  }

  /**
   * Put a stored copy back, in place, with the server running.
   *
   * A restore is itself a write that replaces everything, so it takes its own
   * `pre-restore` copy first — picking the wrong line in a list of dates has to
   * be undoable. Everything then re-reads through the ordinary events: the ids
   * that gained or lost a rename or a pin, the stars, the settings (whose
   * listeners re-apply the log level and the auto-reload signature) and the
   * prices.
   */
  async restoreBackup(name: string): Promise<{ restoredFrom: string; backedUpTo: string | null }> {
    const data = (await this.backups.read(name)) as Parameters<typeof this.applyUserdata>[0];
    const backedUpTo = await this.backups.create('pre-restore');
    const touched = new Set([...Object.keys(this.titleOverrides), ...this.pins]);
    this.applyUserdata(data);
    for (const id of [...Object.keys(this.titleOverrides), ...this.pins]) touched.add(id);
    await this.saveUserdata();
    log.info(`restored userdata.json from ${name}`, { ...this.userdataCounts(), backedUpTo });
    // One event for the whole list rather than one per id: the ids are only the
    // ones whose row can look different, and `assistantIds` stays empty because
    // nothing was answered — that field is what triggers a usage read.
    this.events.emit('sessions-changed', { ids: [...touched], assistantIds: [], agents: [] });
    this.events.emit('stars-changed');
    this.events.emit('settings-changed', this.settings);
    this.events.emit('prices-changed');
    return { restoredFrom: name, backedUpTo };
  }

  /**
   * The whole file, every time. Anything missing from this literal is dropped
   * from disk on the next rename — so a new kind of user data has to be added
   * here as well as to `applyUserdata` above.
   */
  private async saveUserdata(): Promise<void> {
    // Copies first: the file still holds what this write is about to replace,
    // which is the only moment a copy of it can be taken.
    await this.backups.beforeWrite(this.userdataCounts());
    await writeJsonAtomic(this.config.userdataFile, {
      titleOverrides: this.titleOverrides,
      pins: [...this.pins],
      stars: [...this.stars.values()],
      planReviews: [...this.planReviews.values()],
      fileReviews: [...this.fileReviews.values()],
      revisionReviews: [...this.revisionReviews.values()],
      settings: this.settings,
      gitRepos: this.gitRepos,
      gitScanRoots: this.gitScanRoots,
      gitHidden: [...this.gitHidden],
      ...(this.prices ? { prices: this.prices } : {}),
      ...(this.auth ? { auth: this.auth } : {}),
    });
  }

  getGitRepos(): GitStoredPath[] {
    return this.gitRepos;
  }

  getGitScanRoots(): GitStoredPath[] {
    return this.gitScanRoots;
  }

  getGitHidden(): Set<string> {
    return this.gitHidden;
  }

  async setGitPaths(next: {
    repos?: GitStoredPath[];
    scanRoots?: GitStoredPath[];
    hidden?: Set<string>;
  }): Promise<void> {
    if (next.repos) this.gitRepos = next.repos;
    if (next.scanRoots) this.gitScanRoots = next.scanRoots;
    if (next.hidden) this.gitHidden = next.hidden;
    await this.saveUserdata();
  }

  get priceTable(): PriceTable {
    return this.prices ?? DEFAULT_PRICES;
  }

  get hasCustomPrices(): boolean {
    return this.prices !== null;
  }

  getSettings(): AppSettings {
    return this.settings;
  }

  async setSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    this.settings = {
      ...this.settings,
      ...patch,
      // Guard the poll interval: too low would hammer the GitHub API.
      updateIntervalMinutes: Math.max(
        5,
        Math.round(patch.updateIntervalMinutes ?? this.settings.updateIntervalMinutes),
      ),
      // The tones, against the catalogue. The general one cannot inherit — there
      // is nothing above it to inherit from — so it is the one checked against
      // the ids alone.
      notifyTone: (NOTIFICATION_TONE_IDS as readonly string[]).includes(patch.notifyTone ?? this.settings.notifyTone)
        ? (patch.notifyTone ?? this.settings.notifyTone)
        : DEFAULT_SETTINGS.notifyTone,
      notifyToneNeedsYou: toneChoice(
        patch.notifyToneNeedsYou ?? this.settings.notifyToneNeedsYou,
        DEFAULT_SETTINGS.notifyToneNeedsYou,
      ),
      notifyToneFinished: toneChoice(
        patch.notifyToneFinished ?? this.settings.notifyToneFinished,
        DEFAULT_SETTINGS.notifyToneFinished,
      ),
      // Both ends, and 0 is meaningful: silence with the feature still on.
      notifyVolume: Math.min(
        NOTIFY_VOLUME_MAX,
        clampInt(patch.notifyVolume, this.settings.notifyVolume, NOTIFY_VOLUME_MIN),
      ),
      notifyVoiceName: (patch.notifyVoiceName ?? this.settings.notifyVoiceName).trim().slice(0, NOTIFY_VOICE_NAME_MAX),
      usageIntervalSeconds: clampInt(patch.usageIntervalSeconds, this.settings.usageIntervalSeconds, MIN_USAGE_INTERVAL_SECONDS),
      // The floor between real reads. Never below the hard one: this is the
      // only thing standing between a burst of triggers and a 429.
      usageMinIntervalSeconds: clampInt(
        patch.usageMinIntervalSeconds,
        this.settings.usageMinIntervalSeconds,
        MIN_USAGE_INTERVAL_SECONDS,
      ),
      // How long a 429 silences every reader. Its own floor, well above the
      // read floor: a shorter answer to "you ask too much" is not an answer.
      usageRateLimitBackoffSeconds: clampInt(
        patch.usageRateLimitBackoffSeconds,
        this.settings.usageRateLimitBackoffSeconds,
        MIN_USAGE_RATE_LIMIT_SECONDS,
      ),
      // 0 is meaningful here: "always re-read when the window regains focus".
      usageFocusMaxAgeSeconds: clampInt(patch.usageFocusMaxAgeSeconds, this.settings.usageFocusMaxAgeSeconds, 0),
      autoReloadModel: (CLAUDE_MODELS as readonly string[]).includes(
        patch.autoReloadModel ?? this.settings.autoReloadModel,
      )
        ? (patch.autoReloadModel ?? this.settings.autoReloadModel)
        : DEFAULT_SETTINGS.autoReloadModel,
      // A retired mode cannot be asked for back: it stores the default.
      chatMode: offeredChatMode(patch.chatMode ?? this.settings.chatMode),
      autoReloadMessage: (patch.autoReloadMessage ?? this.settings.autoReloadMessage).slice(
        0,
        AUTO_RELOAD_MESSAGE_MAX,
      ),
      // Windows' "Copy as path" wraps the path in quotes; keep them out of the cwd.
      autoReloadCwd: (patch.autoReloadCwd ?? this.settings.autoReloadCwd).trim().replace(/^"(.*)"$/, '$1'),
      // Each git button's main click. An unknown value falls back to the
      // shipped one rather than being stored: these reach `runGit` as flags.
      gitFetchDefault: oneOf(GIT_FETCH_MODES, patch.gitFetchDefault, this.settings.gitFetchDefault, 'gitFetchDefault'),
      gitPullDefault: oneOf(GIT_PULL_MODES, patch.gitPullDefault, this.settings.gitPullDefault, 'gitPullDefault'),
      gitPushDefault: oneOf(GIT_PUSH_MODES, patch.gitPushDefault, this.settings.gitPushDefault, 'gitPushDefault'),
      gitMergeDefault: oneOf(GIT_MERGE_MODES, patch.gitMergeDefault, this.settings.gitMergeDefault, 'gitMergeDefault'),
      logLevel: (LOG_LEVEL_CHOICES as readonly string[]).includes(patch.logLevel ?? this.settings.logLevel)
        ? (patch.logLevel ?? this.settings.logLevel)
        : DEFAULT_SETTINGS.logLevel,
      // Both ends clamped: zero would switch the feature off through the back
      // door, and the ceiling is the machine's, not a preference.
      maxActiveSessions: Math.min(
        ACTIVE_SESSIONS_MAX,
        clampInt(patch.maxActiveSessions, this.settings.maxActiveSessions, ACTIVE_SESSIONS_MIN),
      ),
      logRetentionDays: Math.max(
        MIN_LOG_RETENTION_DAYS,
        Math.round(patch.logRetentionDays ?? this.settings.logRetentionDays),
      ),
      // Remote access without credentials is an open door, so the switch cannot
      // be on without them — clamped here rather than trusted to the UI, which
      // sets both in one gesture but is not the only thing that can PUT here.
      remoteAccessEnabled: (patch.remoteAccessEnabled ?? this.settings.remoteAccessEnabled) && this.auth !== null,
      // A hex nothing can parse would leave the mark unpainted, so an
      // unreadable value becomes the default rather than being stored. The UI
      // refuses one before it gets here; this is for everything that is not the
      // UI.
      logoColor: normalizeLogoColor(patch.logoColor ?? this.settings.logoColor) ?? DEFAULT_SETTINGS.logoColor,
      // Trimmed and capped, nothing else: any text is a valid name for a thing
      // on your own machine. Empty is meaningful here rather than missing — it
      // is what asks for the shipped names back.
      appName: (patch.appName ?? this.settings.appName).trim().slice(0, APP_NAME_MAX),
      // Normalized, deduplicated and capped — and the groups additionally have
      // "one project, one group" imposed on them here rather than in the editor,
      // because the settings page is not the only thing that can PUT here.
      hiddenProjects: sanitizeHiddenProjects(patch.hiddenProjects ?? this.settings.hiddenProjects),
      projectGroups: sanitizeProjectGroups(patch.projectGroups ?? this.settings.projectGroups),
    };
    if (patch.remoteAccessEnabled && !this.settings.remoteAccessEnabled) {
      log.warn('remote access cannot be enabled before a username and password are set — the switch stays off');
    }
    await this.saveUserdata();
    this.events.emit('settings-changed', this.settings);
    return this.settings;
  }

  /** The stored credentials, or null when none have been set. */
  getAuth(): AuthConfig | null {
    return this.auth;
  }

  /**
   * Set or replace the credentials. Only ever reached from a local request
   * ([localOnly.ts](../../../shared/src/localOnly.ts)), which is what makes
   * "no old password needed" safe: being at the machine already grants
   * everything this password protects.
   */
  async setAuth(auth: AuthConfig): Promise<void> {
    this.auth = auth;
    await this.saveUserdata();
    // No event: nothing in any browser renders from this, and an event carrying
    // "the credentials changed" to every open window is a nudge to look.
  }

  /**
   * Replace the signing key, which invalidates every session cookie in
   * existence — the "sign out on all devices" button, and the one action that
   * has to work from a device you no longer hold.
   */
  async rotateAuthSecret(secret: string): Promise<void> {
    if (!this.auth) return;
    this.auth = { ...this.auth, secret, updatedAt: new Date().toISOString() };
    await this.saveUserdata();
    log.info('the remote-access signing key was rotated — every signed-in device is now signed out');
  }

  async setPriceTable(prices: PriceTable | null): Promise<void> {
    this.prices = prices;
    await this.saveUserdata();
    // Costs are computed in the browser from this table, everywhere they appear,
    // so a window that did not save it goes on pricing tokens with the old one.
    this.events.emit('prices-changed');
  }

  async setTitleOverride(id: string, title: string | null): Promise<void> {
    if (title) this.titleOverrides[id] = title;
    else delete this.titleOverrides[id];
    await this.saveUserdata();
    this.events.emit('session-updated', id);
  }

  async setPinned(id: string, pinned: boolean): Promise<void> {
    if (pinned) this.pins.add(id);
    else this.pins.delete(id);
    await this.saveUserdata();
    this.events.emit('session-updated', id);
  }

  /** Every starred message, in the order they were stored. */
  listStars(): StarredMessage[] {
    return [...this.stars.values()];
  }

  getStar(sessionId: string, uuid: string): StarredMessage | undefined {
    return this.stars.get(starKey(sessionId, uuid));
  }

  /**
   * Store or replace a star. `stars-changed` and NOT `session-updated`: the
   * transcript did not move, and that event costs every open tab a re-parse of
   * it.
   */
  async setStar(record: StarredMessage): Promise<void> {
    this.stars.set(starKey(record.sessionId, record.uuid), record);
    await this.saveUserdata();
    this.events.emit('stars-changed');
  }

  /**
   * Drop a star. Deliberately says nothing about whether the session still
   * exists: a star whose transcript has gone is exactly the one that has to
   * stay removable.
   */
  async removeStar(sessionId: string, uuid: string): Promise<boolean> {
    if (!this.stars.delete(starKey(sessionId, uuid))) return false;
    await this.saveUserdata();
    this.events.emit('stars-changed');
    return true;
  }

  /** Every plan of one session that has remarks on it. */
  listPlanReviews(sessionId: string): PlanReviewRecord[] {
    return [...this.planReviews.values()].filter((r) => r.sessionId === sessionId);
  }

  getPlanReview(sessionId: string, planKey: string): PlanReviewRecord | undefined {
    return this.planReviews.get(planReviewKey(sessionId, planKey));
  }

  /**
   * Write a remark, or replace the one already under that id.
   *
   * `createdAt` survives an edit and `editedAt` records it, because the two
   * answer different questions and the panel prints the second only when it
   * differs. **`sentAt` is cleared**: the mark means "this stack, as it stands,
   * has left", and a stack somebody has since added to has not.
   */
  async setPlanComment(sessionId: string, planKey: string, comment: PlanCommentRecord): Promise<PlanReviewRecord> {
    const key = planReviewKey(sessionId, planKey);
    const current = this.planReviews.get(key);
    const at = new Date().toISOString();
    const existing = current?.comments.find((c) => c.id === comment.id);
    const stored: PlanCommentRecord = existing
      ? { ...comment, createdAt: existing.createdAt, editedAt: at }
      : { ...comment, createdAt: at, editedAt: null };
    const comments = existing
      ? current!.comments.map((c) => (c.id === comment.id ? stored : c))
      : [...(current?.comments ?? []), stored];
    const next: PlanReviewRecord = { sessionId, planKey, comments, updatedAt: at, sentAt: null };
    this.planReviews.set(key, next);
    await this.saveUserdata();
    this.events.emit('plan-reviews-changed', sessionId);
    return next;
  }

  /**
   * Drop one remark, and the whole stack with it once it was the last.
   *
   * An empty record is nothing to keep and `applyUserdata` would drop it on the
   * next read anyway, so it goes now rather than leaving the panel a stack with
   * no remarks in it.
   */
  async removePlanComment(
    sessionId: string,
    planKey: string,
    commentId: string,
  ): Promise<{ removed: boolean; review: PlanReviewRecord | null }> {
    const key = planReviewKey(sessionId, planKey);
    const current = this.planReviews.get(key);
    if (!current?.comments.some((c) => c.id === commentId)) return { removed: false, review: current ?? null };
    const comments = current.comments.filter((c) => c.id !== commentId);
    let review: PlanReviewRecord | null = null;
    if (comments.length === 0) this.planReviews.delete(key);
    else {
      review = { ...current, comments, updatedAt: new Date().toISOString() };
      this.planReviews.set(key, review);
    }
    await this.saveUserdata();
    this.events.emit('plan-reviews-changed', sessionId);
    return { removed: true, review };
  }

  /** The *clear all* button: the stack goes, in one write and one event. */
  async clearPlanReview(sessionId: string, planKey: string): Promise<boolean> {
    if (!this.planReviews.delete(planReviewKey(sessionId, planKey))) return false;
    await this.saveUserdata();
    this.events.emit('plan-reviews-changed', sessionId);
    return true;
  }

  /**
   * Stamp a stack as having left, by either exit.
   *
   * Copying counts as sending on purpose: what the mark is for is telling you
   * whether these remarks have already been put in front of Claude, and a
   * paste into a terminal does exactly that — the transcript will record it,
   * but this app cannot see that happen.
   */
  async markPlanReviewSent(sessionId: string, planKey: string): Promise<PlanReviewRecord | null> {
    const key = planReviewKey(sessionId, planKey);
    const current = this.planReviews.get(key);
    if (!current) return null;
    const next: PlanReviewRecord = { ...current, sentAt: new Date().toISOString() };
    this.planReviews.set(key, next);
    await this.saveUserdata();
    this.events.emit('plan-reviews-changed', sessionId);
    return next;
  }

  /**
   * The remarks left on files of one session's project, or none yet.
   *
   * One basket rather than the plans' list, which is the whole difference
   * between the two features: a session has several plans and each gets its own
   * stack, but it browses ONE project, and what leaves at the end is everything
   * said about it.
   */
  getFileReview(sessionId: string): FileReviewRecord | undefined {
    return this.fileReviews.get(sessionId);
  }

  /** Write a remark on a file, or replace the one already under that id. */
  async setFileComment(sessionId: string, comment: FileCommentRecord): Promise<FileReviewRecord> {
    const current = this.fileReviews.get(sessionId);
    const at = new Date().toISOString();
    const existing = current?.comments.find((c) => c.id === comment.id);
    // `createdAt` survives an edit and `editedAt` records it — the plan stack's
    // rule, for the same reason: the two answer different questions.
    const stored: FileCommentRecord = existing
      ? { ...comment, createdAt: existing.createdAt, editedAt: at }
      : { ...comment, createdAt: at, editedAt: null };
    const comments = existing
      ? current!.comments.map((c) => (c.id === comment.id ? stored : c))
      : [...(current?.comments ?? []), stored];
    // `copiedAt` cleared: the mark means "this basket, as it stands, has been
    // put in front of Claude", and one somebody has since added to has not.
    const next: FileReviewRecord = { sessionId, comments, updatedAt: at, copiedAt: null };
    this.fileReviews.set(sessionId, next);
    await this.saveUserdata();
    this.events.emit('file-reviews-changed', sessionId);
    return next;
  }

  /** Drop one remark, and the whole basket with it once it was the last. */
  async removeFileComment(
    sessionId: string,
    commentId: string,
  ): Promise<{ removed: boolean; review: FileReviewRecord | null }> {
    const current = this.fileReviews.get(sessionId);
    if (!current?.comments.some((c) => c.id === commentId)) return { removed: false, review: current ?? null };
    const comments = current.comments.filter((c) => c.id !== commentId);
    let review: FileReviewRecord | null = null;
    if (comments.length === 0) this.fileReviews.delete(sessionId);
    else {
      review = { ...current, comments, updatedAt: new Date().toISOString() };
      this.fileReviews.set(sessionId, review);
    }
    await this.saveUserdata();
    this.events.emit('file-reviews-changed', sessionId);
    return { removed: true, review };
  }

  /** The *clear all* button: the basket goes, in one write and one event. */
  async clearFileReview(sessionId: string): Promise<boolean> {
    if (!this.fileReviews.delete(sessionId)) return false;
    await this.saveUserdata();
    this.events.emit('file-reviews-changed', sessionId);
    return true;
  }

  /**
   * Stamp the basket as having left.
   *
   * Only one exit exists here, and it is the copy: nothing in this app can hand
   * a file remark to Claude itself, the way a plan's stack rides a refusal. The
   * paste is what puts it in front of him, and this is the record that it
   * happened — which is what the rail's badge counts down.
   */
  async markFileReviewCopied(sessionId: string): Promise<FileReviewRecord | null> {
    const current = this.fileReviews.get(sessionId);
    if (!current) return null;
    const next: FileReviewRecord = { ...current, copiedAt: new Date().toISOString() };
    this.fileReviews.set(sessionId, next);
    await this.saveUserdata();
    this.events.emit('file-reviews-changed', sessionId);
    return next;
  }

  /**
   * Every branch comparison of one session that has remarks on it.
   *
   * Read by the panel, and also by `revision/info` to decide what the base
   * dropdown opens on — a review already under way beats any guess about where
   * the branch came from.
   */
  listRevisionReviews(sessionId: string): RevisionReviewRecord[] {
    return [...this.revisionReviews.values()].filter((r) => r.sessionId === sessionId);
  }

  /** Write a remark on a diff, or replace the one already under that id. */
  async setRevisionComment(
    sessionId: string,
    comparisonKey: string,
    branches: { currentBranch: string; baseBranch: string },
    comment: RevisionCommentRecord,
  ): Promise<RevisionReviewRecord> {
    const key = revisionReviewKey(sessionId, comparisonKey);
    const current = this.revisionReviews.get(key);
    const at = new Date().toISOString();
    const existing = current?.comments.find((c) => c.id === comment.id);
    const stored: RevisionCommentRecord = existing
      ? { ...comment, createdAt: existing.createdAt, editedAt: at }
      : { ...comment, createdAt: at, editedAt: null };
    const comments = existing
      ? current!.comments.map((c) => (c.id === comment.id ? stored : c))
      : [...(current?.comments ?? []), stored];
    const next: RevisionReviewRecord = {
      sessionId,
      comparisonKey,
      // The names come from the body every time rather than being kept from the
      // first write: they are what the copied prose is headed with, and the
      // client is the only thing that knows which comparison is on screen.
      ...branches,
      comments,
      updatedAt: at,
      copiedAt: null,
    };
    this.revisionReviews.set(key, next);
    await this.saveUserdata();
    this.events.emit('revision-reviews-changed', sessionId);
    return next;
  }

  async removeRevisionComment(
    sessionId: string,
    comparisonKey: string,
    commentId: string,
  ): Promise<{ removed: boolean; review: RevisionReviewRecord | null }> {
    const key = revisionReviewKey(sessionId, comparisonKey);
    const current = this.revisionReviews.get(key);
    if (!current?.comments.some((c) => c.id === commentId)) return { removed: false, review: current ?? null };
    const comments = current.comments.filter((c) => c.id !== commentId);
    let review: RevisionReviewRecord | null = null;
    if (comments.length === 0) this.revisionReviews.delete(key);
    else {
      review = { ...current, comments, updatedAt: new Date().toISOString() };
      this.revisionReviews.set(key, review);
    }
    await this.saveUserdata();
    this.events.emit('revision-reviews-changed', sessionId);
    return { removed: true, review };
  }

  async clearRevisionReview(sessionId: string, comparisonKey: string): Promise<boolean> {
    if (!this.revisionReviews.delete(revisionReviewKey(sessionId, comparisonKey))) return false;
    await this.saveUserdata();
    this.events.emit('revision-reviews-changed', sessionId);
    return true;
  }

  async markRevisionReviewCopied(sessionId: string, comparisonKey: string): Promise<RevisionReviewRecord | null> {
    const key = revisionReviewKey(sessionId, comparisonKey);
    const current = this.revisionReviews.get(key);
    if (!current) return null;
    const next: RevisionReviewRecord = { ...current, copiedAt: new Date().toISOString() };
    this.revisionReviews.set(key, next);
    await this.saveUserdata();
    this.events.emit('revision-reviews-changed', sessionId);
    return next;
  }

  /**
   * The auto-reload folder, when the user asked for it to be hidden.
   *
   * It fills up with one throwaway session every 5 hours, and those would
   * otherwise drown the real ones. Its own function rather than a line in
   * `hiddenProjectKeys()` because it is also the one project the settings page
   * must NOT offer a checkbox for: this switch would override it, and a control
   * that another setting silently overrides is a trap.
   */
  private autoReloadHiddenKey(): string | null {
    const { autoReloadEnabled, autoReloadHideSessions, autoReloadCwd } = this.settings;
    // Gated on the feature being on, and not just on its own checkbox: with the
    // feature off its whole settings block is disabled in the UI, and a greyed
    // control that still hides sessions would be a trap. Switching the feature
    // off therefore brings the folder's sessions back into view.
    if (!autoReloadEnabled || !autoReloadHideSessions || !autoReloadCwd.trim()) return null;
    return normalizeProjectKey(autoReloadCwd.trim());
  }

  /**
   * Every project key kept out of the browsing views, whatever put it there.
   *
   * Two things do, and hidden means exactly the same for both: the auto-reload
   * folder above, and `settings.hiddenProjects` — the list the user keeps in
   * *Settings → Projects*. One set rather than two checks, so nothing can come
   * to hide a project from the list and not from search.
   *
   * Public because two things outside the index have to ask: `/api/prompts`,
   * whose rows come from `~/.claude/history.jsonl` rather than from the session
   * list, and the notification bell. Both ask ONCE and then use the set — a
   * per-row `isHiddenProject(key)` helper was allocating a set per prompt in the
   * whole history file.
   */
  hiddenProjectKeys(): ReadonlySet<string> {
    const keys = new Set(this.settings.hiddenProjects);
    const auto = this.autoReloadHiddenKey();
    if (auto !== null) keys.add(auto);
    return keys;
  }

  /** Every project key there is, which is what a tag's colour is assigned over. */
  private allProjectKeys(): Set<string> {
    const keys = new Set<string>();
    for (const s of this.sessions.values()) keys.add(s.projectKey);
    return keys;
  }

  /**
   * Everything the browsing views may show. `list()` and `projects()` both go
   * through here, so the session list, the project filters, the counts, search
   * and the stats page can never disagree about what exists.
   */
  private *visible(): Generator<SessionSummary> {
    const hidden = this.hiddenProjectKeys();
    for (const s of this.sessions.values()) {
      if (hidden.has(s.projectKey)) continue;
      yield s;
    }
  }

  list(): SessionSummary[] {
    return [...this.visible()].map((s) => this.withOverride(s)).sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  /** Unfiltered: a hidden session is still openable by direct link. */
  get(id: string): SessionSummary | undefined {
    const s = this.sessions.get(id);
    return s && this.withOverride(s);
  }

  getScanned(id: string): ScannedSession | undefined {
    return this.scanned.get(id);
  }

  projects(): ProjectInfo[] {
    return buildProjects(this.visible(), this.allProjectKeys());
  }

  /**
   * Every project the settings page may manage — hidden ones included, because
   * that page is the only place a hidden project can be brought back from.
   *
   * The auto-reload folder is the one exception, and deliberately: it is hidden
   * by a switch of its own, so a "shown" checkbox for it would be one that
   * another setting silently overrides. Nothing else is filtered.
   */
  projectsAll(): ProjectInfo[] {
    const auto = this.autoReloadHiddenKey();
    const keys = this.allProjectKeys();
    if (auto === null) return buildProjects(this.sessions.values(), keys);
    const shown: SessionSummary[] = [];
    for (const s of this.sessions.values()) if (s.projectKey !== auto) shown.push(s);
    return buildProjects(shown, keys);
  }

  /**
   * A project by its key, filtered by nothing at all.
   *
   * What anything that is not BROWSING has to ask: hiding a project is a
   * statement about not wanting to read it in a list, and a folder you chose not
   * to see is still a folder you may start a session in. Goes through
   * `buildProjects` rather than scanning the sessions itself so the path comes
   * from the most recently active one — the freshest drive-letter casing, which
   * is the whole reason that rule exists.
   */
  findProject(key: string): ProjectInfo | undefined {
    return buildProjects(this.sessions.values(), this.allProjectKeys()).find((p) => p.key === key);
  }

  /** Distinct projects on disk, hidden ones and the auto-reload folder included. */
  get projectCount(): number {
    return this.allProjectKeys().size;
  }

  get size(): number {
    return this.sessions.size;
  }

  get enrichedCount(): number {
    let n = 0;
    for (const s of this.sessions.values()) if (s.enrichment) n++;
    return n;
  }

  get liveSessions(): LiveSessionEntry[] {
    return this.live;
  }

  get historyData(): HistoryData {
    return this.history;
  }
}

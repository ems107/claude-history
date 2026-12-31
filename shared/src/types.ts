// Domain types shared between server and web.
// Data model reference: see docs/AI_TRANSCRIPTS.md and docs/AI_COST_AND_CONTEXT.md.

import type { DriverUsage, SessionCostDrivers } from './costDrivers.ts';
import type { RecacheCause } from './recache.ts';

export type TitleSource =
  | 'custom-title'
  | 'ai-title'
  | 'agent-name'
  | 'last-prompt'
  | 'first-message'
  | 'uuid'
  /** Renamed locally in claude-history (override stored in userdata.json, never written to ~/.claude). */
  | 'local';

export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreate: number;
}

/**
 * What one assistant message was billed. `message.usage` sits on EVERY
 * assistant line (verified: 3156/3156 across 60 transcripts) and the streamed
 * chunks of a message repeat it verbatim (0 disagreements), so this is the
 * value of the first line carrying a given `message.id` — the same dedupe the
 * enricher does, which is what makes the per-message costs add up to the
 * session total exactly.
 */
export interface MessageUsage extends UsageTotals {
  /**
   * `cache_creation` split by TTL, which bill differently (2x input against
   * 1.25x). A session transcript normally writes 1-hour caches, but not always:
   * 2,135 messages of 27 sessions written by CLI 2.1.303–2.1.309 report theirs
   * as 5-minute ones — so the TTL is read off each line, everywhere.
   */
  cacheCreate1h: number;
  cacheCreate5m: number;
}

/**
 * One row of the `/context` breakdown. `deferred` rows (deferred MCP and system
 * tools) are counted by /context but are NOT in the context: subtracting them
 * from the category sum gives the reported total, exactly, in all four snapshots
 * on this machine (22.8k / 22.7k / 18.7k / 25.5k of discrepancy, each equal to
 * its two deferred rows).
 */
export interface ContextCategory {
  label: string;
  tokens: number;
  /** As /context computed it, against the real window — never derived here. */
  pct: number;
  deferred: boolean;
}

/**
 * A `/context` run, recovered from the transcript: Claude Code re-injects its
 * own output as an isMeta user line in clean markdown. It is the ONLY place the
 * window size and the `[1m]` model marker are recorded, and the only place the
 * per-category split exists — nothing else lets it be reconstructed, because the
 * fixed overhead grows during a session as deferred tools and skills load.
 */
export interface ContextSnapshot {
  model: string | null;
  reportedTokens: number | null;
  limitTokens: number | null;
  /** As printed by /context ("47"), not computed by us. */
  reportedPct: number | null;
  categories: ContextCategory[];
  mcpTools: Array<{ tool: string; server: string; tokens: number }>;
}

/** A `system`/`compact_boundary` line: the conversation was compacted here. */
export interface CompactBoundary {
  /** "manual" (/compact) or "auto" (the autocompact threshold). */
  trigger: string | null;
  preTokens: number | null;
  postTokens: number | null;
  /** cumulativeDroppedTokens — across the whole session, not just this boundary. */
  droppedTokens: number | null;
  durationMs: number | null;
  preservedMessages: number | null;
}

export interface PrLink {
  prNumber: number;
  prUrl: string;
  prRepository: string;
}

/**
 * One re-cache, as the enricher keeps it. Tokens and never an amount: the
 * price table is user-editable, so a saved cost would freeze yesterday's rates.
 */
export interface RecacheRecord {
  model: string;
  tokens: number;
  /**
   * The part written at the 5-minute TTL — the re-write bills at the rate of
   * the write that carried it, as the viewer prices it (`recacheCost`).
   */
  tokens5m: number;
  cause: RecacheCause;
}

export interface DailyUsage {
  /** User-typed prompts that day. */
  prompts: number;
  /** With the TTL split: a session's writes are not all 1-hour ones (see `MessageUsage`). */
  byModel: Record<string, MessageUsage>;
  /**
   * Every request that day which had to write already-cached context again —
   * a SUBSET of `byModel[...].cacheCreate`, never an addition to it. One record
   * per event rather than a sum, because the Stats page splits them by cause
   * and prices each at its own model and TTL, and because they are few: 56 in
   * the whole corpus. Carried-over lines are excluded, like every other
   * aggregate here.
   *
   * It lives in the daily buckets rather than on the session because that is
   * what the stats page filters by, and because a session-level copy would be a
   * second source of truth for the number the viewer already computes from the
   * parsed turns. Both go through `recacheOf` in `shared/src/recache.ts`.
   */
  recaches: RecacheRecord[];
  /**
   * What the agents this session sent out spent THAT day, in their own
   * conversations. An addition to `byModel`, never a subset of it: those
   * requests are not in this transcript at all.
   *
   * Bucketed by the agent's own timestamps rather than by the turn that
   * launched it — an agent runs for minutes and can finish on the next day —
   * and kept with the TTL split, because a subagent writes 5-minute caches
   * (1.25x input) where a session writes 1-hour ones (2x). Folded into
   * `byModel` it would be priced at the session's rate and overcharged.
   */
  subagentByModel: Record<string, MessageUsage>;
  /** The part of `subagentByModel` spent by the agents of a Workflow run. */
  workflowByModel: Record<string, MessageUsage>;
  /** What made that day's requests expensive, as tokens by reason (`shared/src/costDrivers.ts`). Carried-over lines excluded. */
  drivers: DriverUsage;
}

/**
 * One plan this session submitted for approval, for the index and the Plans
 * page. The markdown itself is deliberately NOT here: plans run to 25 KB each
 * and this is cached on disk for every session, while the text is already in
 * the transcript and one fetch away.
 */
export interface PlanRecord {
  /** The `ExitPlanMode` call — the anchor a `?tool=` link needs. */
  toolUseId: string;
  /** The assistant message that made the call. */
  uuid: string | null;
  askedAt: string | null;
  /** When the user answered. Null while a plan is still awaiting one. */
  decidedAt: string | null;
  status: 'approved' | 'rejected' | 'pending';
  /** Its first `# heading`. */
  title: string | null;
  /** Enough of the plan to recognise it in a list. */
  preview: string;
  chars: number;
  /** `~/.claude/plans/<slug>.md`, when the approval recorded one. */
  filePath: string | null;
  feedback: string | null;
}

/** What kind of thing was sent to the background — what decides which end of it the CLI announces. */
export type OpenTaskKind = 'command' | 'monitor' | 'workflow' | 'mcp';

/** A background task a transcript started and has seen no end of (`taskReader`). */
export interface OpenTask {
  /** The task id, what its notification and a `TaskStop` name it by. */
  id: string;
  kind: OpenTaskKind;
  /** What the hover lists it as. */
  label: string;
  /** When it began to run (epoch ms) — what the process that owns it is told by. */
  launchedAt: number | null;
  /** A `Monitor` with a timeout: when the CLI ends it by itself. */
  expiresAt: number | null;
}

export interface SessionEnrichment {
  userMessageCount: number;
  assistantMessageCount: number;
  toolUseCount: number;
  turnCount: number;
  /** `system`/`compact_boundary` lines: how many times this session was compacted. */
  compactionCount: number;
  /**
   * What the requests in THIS transcript cost. Carried-over lines are excluded
   * (see `carriedOverUsage`), so summing sessions never bills a fork's copies
   * twice.
   *
   * This is no longer the whole of what the session spent — the agents it sent
   * out are in `subagentUsage` — and it must stay this exact quantity: it is
   * what the viewer's per-message pills add up to, which is the only check that
   * the token arithmetic is right. Hence the TTL split: the pills price each
   * write at its own TTL, and a total that priced them all at 1h did not add up
   * on the 27 sessions that wrote 5-minute caches.
   */
  usage: MessageUsage;
  usageByModel: Record<string, MessageUsage>;
  /**
   * What the agents this session sent out spent, added up from their own
   * transcripts (`<sessionUuid>/subagents/agent-*.jsonl`). Their requests are
   * their own API conversations and appear nowhere in this file, so without
   * this the session cost was short by 88% in the worst case here — $1.49
   * shown against $12.01 really spent, across 11 agents.
   *
   * Kept apart from `usage` rather than folded into it for two reasons, both
   * load-bearing: the pills above, and the cache TTL — hence `MessageUsage`,
   * which carries the 1h/5m split that `UsageTotals` does not.
   *
   * Nothing here can be double-counted corpus-wide: an `agent-*.jsonl` belongs
   * to exactly one session and a `/branch` fork does not copy the directory.
   */
  subagentUsage: MessageUsage;
  subagentUsageByModel: Record<string, MessageUsage>;
  /** The part of `subagentUsageByModel` spent by the agents of a Workflow run (`subagents/workflows/`). */
  workflowUsageByModel: Record<string, MessageUsage>;
  /**
   * The agents' own ids (`agent-<id>.jsonl`), which is what a notification's
   * `<task-id>` is. Indexed like the session's own id so that pasting one finds
   * it: the app writes them into the URL when a drawer opens, and until they
   * were searchable there was no way back from the string to the agent.
   */
  subagentIds: string[];
  /** Per-UTC-day usage (yyyy-mm-dd) for the stats dashboard. Carried-over lines excluded. */
  daily: Record<string, DailyUsage>;
  models: string[];
  /** Every plan submitted with `ExitPlanMode`, in the order they were made. */
  plans: PlanRecord[];
  prLinks: PrLink[];
  /**
   * The session this one was forked from (`/branch`), read from the `forkedFrom`
   * field Claude Code stamps on every copied line. The ONLY explicit ancestry in
   * the format — see `runIds` for what used to be mistaken for it.
   */
  forkedFrom: string | null;
  /**
   * The background tasks this transcript has seen no end of — what the list's
   * badge counts, through `runningTasks`, which asks the live process first:
   * on a session that is not live they are all long gone.
   */
  openTasks: OpenTask[];
  /**
   * Tokens that arrived WITH the fork: lines copied from the parent, already
   * billed there. Kept apart instead of dropped, because the viewer renders
   * those messages and their pills have to add up to something.
   */
  carriedOverUsage: MessageUsage;
  /**
   * Other Claude Code runs that appended to this transcript, from the
   * `session_id` field — which names the RUN that wrote a line, not an ancestor.
   * Resuming a session from a fresh CLI stamps that CLI's id on everything it
   * writes, and the id usually belongs to a 1-line stub with no conversation of
   * its own. Verified across all 22 cases in this corpus: not one carries a
   * copied uuid, so nothing here is history this session inherited.
   */
  runIds: string[];
}

/**
 * What a Claude Code CLI is doing, as it writes it to
 * `~/.claude/sessions/<pid>.json`. **The whole set is four values** — read out
 * of the 2.1.239 binary (`["busy","shell","idle","waiting"]`) rather than
 * guessed from what this machine happened to have written, and verified live.
 *
 * Kept as loose strings rather than a union: a later CLI may add a fifth, and an
 * unknown value has to degrade to "cannot say" instead of failing to typecheck.
 * The whole reading is in [AI_TRANSCRIPTS.md](../../docs/AI_TRANSCRIPTS.md).
 */
export const LIVE_BUSY = 'busy';
/** A dialog is on screen — see `LiveInfo.waitingFor` for which. */
export const LIVE_WAITING = 'waiting';
/**
 * The turn is over. Two values, because `shell` is `idle` with a background
 * Bash command still running (AI_TRANSCRIPTS.md has the CLI's own test) — nothing
 * about the conversation differs, so nothing here tells the two apart but the
 * count of background tasks (`backgroundTasks.ts`), for which a plain
 * `idle` means no command or monitor is running.
 */
export const LIVE_STOPPED: readonly string[] = ['idle', 'shell'];

export interface LiveInfo {
  pid: number;
  /** `LIVE_BUSY` | `LIVE_WAITING` | one of `LIVE_STOPPED`, or `"unknown"`. */
  status: string;
  /**
   * What the session is waiting FOR, written only alongside `LIVE_WAITING`:
   * `"permission prompt"` (the CLI's default for any dialog it has no name for,
   * so by far the commonest), `"input needed"`, `"dialog open"`,
   * `"goal proposal"`, `"sandbox request"`, `"worker request"`.
   *
   * Its own field rather than folded into `status`, because it is the sentence
   * a UI can show where `status` is the state a UI can branch on.
   */
  waitingFor: string | null;
  name: string | null;
  startedAt: number | null; // epoch ms
  updatedAt: number | null; // epoch ms
  /**
   * When the CLI last stamped a status — NOT when the session entered the state
   * it is in: it is re-stamped on more than a change of state, a background
   * command ending on an idle session included ([AI_TRANSCRIPTS.md](../../docs/AI_TRANSCRIPTS.md#status-has-four-values-and-one-of-them-says-the-session-is-waiting-for-you)).
   * For a busy session that is when the user last unblocked it, which is the
   * turn's start only for a turn nobody interrupted (`busySince`). Read it
   * through `flipOf`. Not `updatedAt`, which every write moves, those that
   * carry no status included (a rename, for one).
   */
  statusUpdatedAt: number | null; // epoch ms
  /**
   * When the turn in flight began, as this app best knows it: the moment the
   * session was last seen LEAVING idle, kept across the waiting↔busy flips a
   * dialog causes — a session goes busy when the user gives it something back
   * (`statusUpdatedAt` restarts on every answered permission), and the turn's
   * own clock must not. Ours, not the CLI's: the pid file has no turn concept,
   * so the index remembers the flip in memory like every other transition, and
   * a server restarted mid-turn falls back to `flipOf` until the next
   * turn. Null while no turn is open. The viewer's `total` is still the finer
   * reading (`turnClocks` bounds the turn by the transcript itself); this is
   * the list's, exact wherever the server saw the turn start.
   */
  busySince: number | null; // epoch ms
}

export interface SessionSummary {
  id: string; // session UUID (= jsonl filename base)
  encodedDir: string; // subdir name under ~/.claude/projects
  projectKey: string; // normalized (lowercase) real project path — grouping key
  projectPath: string; // real project path as recorded in `cwd` (display casing)
  projectName: string; // basename of projectPath, for the tag
  title: string;
  titleSource: TitleSource;
  /** Set only when titleSource === 'local': the title Claude Code still shows. */
  originalTitle: string | null;
  createdAt: string | null; // ISO-8601
  lastActivityAt: string | null; // ISO-8601
  mtimeMs: number;
  sizeBytes: number;
  gitBranch: string | null;
  slug: string | null;
  entrypoint: string | null; // "cli" | "claude-desktop" | "claude-vscode"
  model: string | null; // last assistant model seen in tail
  claudeVersion: string | null;
  messageCount: number | null; // approx, from last turn_duration sidecar
  firstPromptPreview: string | null;
  lastPromptPreview: string | null;
  isEmpty: boolean; // throwaway stub (hidden by default)
  isBackground: boolean; // sessionKind === "bg"
  /** Pinned locally in claude-history (userdata.json — never touches ~/.claude). */
  pinned: boolean;
  subagentCount: number;
  enrichment: SessionEnrichment | null;
  live: LiveInfo | null;
  // Sessions forked FROM this one (the reverse of their `forkedFrom`).
  descendants: string[];
}

/**
 * Cap on the copy a star keeps. `userdata.json` is read whole at startup and
 * rewritten in full on every pin, rename and setting, and a prompt can carry a
 * pasted log of any size — so the copy is bounded and says when it was cut.
 * 200,000 characters is far above any real message here.
 */
export const STAR_TEXT_MAX = 200_000;

/**
 * A message the user starred, as stored in `userdata.json` — the third kind of
 * local override after renames and pins, and the only one that keeps CONTENT.
 *
 * It keeps a copy of the text on purpose. Reading it back out of the transcript
 * on every visit would mean parsing one file per starred session (~100-200 ms
 * each, measured on the 16 MB one), and the star would die with the transcript
 * — while the whole point of starring something is to keep it. Nothing can
 * drift: transcript lines are append-only, so a message's text never changes
 * after it is written.
 */
export interface StarredMessage {
  sessionId: string;
  /** The item's canonical uuid (`MessageItem.uuid`) — what `?msg=` needs. */
  uuid: string;
  role: 'user' | 'assistant';
  /** The message's own clock: what the Starred page sorts by. */
  timestamp: string | null;
  /** When the star was set. The fallback order for a message with no clock. */
  starredAt: string;
  /** Its text as the transcript held it when it was starred. */
  text: string;
  /** The real length, before `STAR_TEXT_MAX` cut it. */
  chars: number;
  truncated: boolean;
  /**
   * Where it came from, snapshotted so an orphaned star still says so. The
   * index wins whenever the session is still there — that is what keeps a
   * local rename showing on the Starred page too.
   */
  sessionTitle: string;
  project: string;
}

/**
 * One remark filed against a passage of a plan, as `userdata.json` keeps it.
 *
 * The web's own `PlanComment` is this without the clocks — the shape the
 * composer has always held in memory — and the two must stay assignable, which
 * is why the fields are named identically rather than tidied on the way in.
 *
 * `quote` is the ANCHOR and `start`/`end` only paint it: a selection crossing
 * two blocks reads back with newlines the rendered text does not have, so
 * neither can be recovered from the other. `-1` is a selection whose ends were
 * not both in text nodes — the remark stands, it just goes unpainted.
 */
export interface PlanCommentRecord {
  id: string;
  quote: string;
  /** The nearest heading above the passage — what tells two similar quotes apart. */
  heading: string;
  text: string;
  start: number;
  end: number;
  createdAt: string;
  editedAt: string | null;
}

/**
 * The remarks somebody left on ONE plan — the fourth kind of local override,
 * after renames, pins and stars, and the second that keeps content.
 *
 * ## The key is the plan's TEXT, and that is the load-bearing decision
 *
 * `ExitPlanMode` is the call that SUBMITS a plan — but **a CLI in a terminal
 * does not persist that line until the dialog is ANSWERED**. Measured on a live
 * session with the approval prompt on screen: zero `ExitPlanMode` tool calls in
 * its 94 transcript lines, while `~/.claude/plans/<slug>.md` had been written
 * four seconds earlier. The one moment worth commenting on is the one moment
 * the call's id does not exist, so keying on it put the feature exactly where
 * it could not be used.
 *
 * The TEXT spans both places. The file and the `input.plan` that later lands in
 * the transcript are the same bytes — 40 of 40 archived plans here hash
 * identically to the file still on disk — so a stack filed while the dialog was
 * up IS the stack on that plan once it becomes history, with nothing to migrate
 * and nothing to reconcile. A rejection still starts a clean stack on its own,
 * because Claude submits different text rather than editing the old call.
 *
 * (The CLI is not consistent about WHEN it flushes that line: in one measured
 * session the first plan's call appeared only after it was answered and the
 * second appeared while its dialog was still up. Nothing here depends on
 * which, which is the point of hashing the text.)
 *
 * ## Why no copy of the plan, when a star keeps one
 *
 * Because it cannot drift under a reader. A submitted plan is frozen in an
 * append-only line, and the file is rewritten only while Claude is WRITING it
 * — a state the panel can see (`busy`) and where it refuses to let anybody
 * comment. While the dialog is up the CLI is blocked and the bytes cannot move.
 */
export interface PlanReviewRecord {
  sessionId: string;
  /** Which plan: a hash of its text, minted by the web's `planKeyOf`. */
  planKey: string;
  comments: PlanCommentRecord[];
  updatedAt: string;
  /** When the stack left, by either exit. Null while it is still unsent. */
  sentAt: string | null;
}

/**
 * One remark filed against a passage of a FILE in the session's project.
 *
 * `PlanCommentRecord` with two differences, and both say what a file is that a
 * plan is not. It carries its own `path`, because the basket holds every file
 * of a session rather than one; and it carries the LINE the passage starts on,
 * because that is how a file is pointed at — `[L42-L45]` is what the copied
 * prose says, where a plan would name the heading above it.
 *
 * **Nothing here is ever re-anchored.** A plan is frozen in an append-only
 * transcript line, so `resolveAnchor` can re-find a moved passage by its words
 * and be right. A file on disk really does change, and a quote re-found in a
 * rewritten file would be a passage nobody pointed at — so `start`/`end` are
 * trusted or the passage simply goes unpainted, and the remark is frozen prose
 * either way, exactly as it was written.
 *
 * The offsets are character positions in the FILE's own text: the viewer's code
 * column renders either hljs's markup, which adds no characters, or the text
 * itself, and the line-number gutter is its sibling rather than inside it.
 */
export interface FileCommentRecord {
  id: string;
  /**
   * Relative to the session's project path, with forward slashes, when the file
   * is inside it; absolute when it is not. It is both what groups the basket
   * and what the copied prose prints — which is the same string Claude Code
   * would use for a file of its own project.
   */
  path: string;
  quote: string;
  /** 1-based, counted once when the remark was made. */
  line: number;
  /** The last line the passage touches; the same as `line` for one line. */
  endLine: number;
  text: string;
  start: number;
  end: number;
  createdAt: string;
  editedAt: string | null;
}

/**
 * Every remark left on any file of ONE session — the whole basket.
 *
 * One record per session and not one per file, which is the difference from
 * `PlanReviewRecord`: a session has several plans and each gets its own stack,
 * but browsing a project is one activity. You read a file, say something about
 * it, open the next, and what leaves at the end is the lot, in one paste,
 * grouped by file. `FileCommentRecord.path` is what tells them apart inside it.
 */
export interface FileReviewRecord {
  sessionId: string;
  comments: FileCommentRecord[];
  updatedAt: string;
  /**
   * When the basket was last copied, cleared again by any add or edit — the
   * same promise `PlanReviewRecord.sentAt` makes, under the name of what
   * actually happens here: Files never sends anything, it is only ever copied.
   */
  copiedAt: string | null;
}

/**
 * One remark filed against a fragment of a branch's diff.
 *
 * **`diffText` is the remark's context, copied at the moment it was written,
 * and that is the whole design.** A file's remark can name a line because the
 * file is a thing with lines; a diff's cannot, because the diff is not a thing
 * at all — it is the answer to a question about two branches, and it changes
 * completely the next time either of them moves. So the fragment travels WITH
 * the note: the hunk header and its lines exactly as git wrote them, which is
 * the one notation a model reading this cold cannot misunderstand.
 *
 * Nothing is ever re-anchored, for a reason even stronger than the file's: by
 * the time these are read the branch has usually moved, and a line number from
 * yesterday's diff points at nothing in particular in today's.
 */
export interface RevisionCommentRecord {
  id: string;
  /** The file, as the diff names it — already relative to the repository root. */
  path: string;
  /** What the reader selected, for the list on screen. */
  quote: string;
  /**
   * The hunk, byte for byte as git wrote it: its `@@ -a,b +c,d @@` header and
   * every line with its own ` `, `+` or `-` in front. Rebuilt from the parsed
   * diff and never from the DOM — the viewer draws a removal with a typographic
   * minus (U+2212), which is not what git writes and not what anybody reading
   * this should be handed.
   */
  diffText: string;
  /** The line the selection starts on, on whichever side it exists. */
  line: number | null;
  endLine: number | null;
  /** Which side that number belongs to: the file before, or the file after. */
  side: 'old' | 'new' | null;
  text: string;
  createdAt: string;
  editedAt: string | null;
}

/**
 * The remarks on ONE comparison — one branch against one base.
 *
 * **Keyed by the two branch NAMES and never by their shas**, which is what
 * makes a review something you can come back to. A review of `feature/x`
 * against `main` survives every commit added to either while it is under way;
 * keyed by sha it would become a new empty basket on the first push, which is
 * the exact moment somebody is most likely to still be reading.
 *
 * That is also the difference from the plan stacks, which key on the text they
 * are about precisely BECAUSE it cannot move.
 */
export interface RevisionReviewRecord {
  sessionId: string;
  /**
   * A hash of the two names, minted by the web's `revisionKeyOf` — a branch
   * name can hold a `/`, which a path segment cannot carry, and the server
   * never mints one: it only refuses what a segment must not hold.
   */
  comparisonKey: string;
  currentBranch: string;
  baseBranch: string;
  comments: RevisionCommentRecord[];
  updatedAt: string;
  /** When it was last copied out. Cleared by any add or edit, as everywhere else. */
  copiedAt: string | null;
}

export interface ProjectInfo {
  key: string; // normalized path
  path: string; // display path
  name: string; // basename
  color: string; // css color for the tag
  sessionCount: number;
  lastActivityMs: number;
}

/**
 * A grouping of projects the user made by hand, for the filter sidebar.
 *
 * **A project belongs to at most one group**, which is what makes the sidebar's
 * order expressible at all: every group with its members indented under it, then
 * everything left over. The server enforces it rather than trusting the UI —
 * `sanitizeProjectGroups` drops a key from the second group it appears in.
 *
 * `id` exists so a rename keeps the membership: the name is what the reader
 * sees and the thing they will change, and keying the members on it would empty
 * the group on the first typo corrected.
 *
 * The members are `ProjectInfo.key`s — normalized paths, the same strings the
 * filters carry — and one that matches no project any more is KEPT rather than
 * pruned: `~/.claude` sweeps a project's transcripts on its own schedule and the
 * folder is still there, so a key that resolves to nothing today is a project
 * that can come back tomorrow. Nothing draws it in the meantime.
 */
export interface ProjectGroup {
  id: string;
  name: string;
  projects: string[];
}

// ---- Conversation detail (viewer) ----

/**
 * What became of a plan Claude submitted with `ExitPlanMode` — the half of the
 * story the transcript keeps and the viewer used to throw away.
 *
 * Read from the STRUCTURED fields of the carrying line, never from its prose,
 * for the reason `answers` is: the tool_result text is a fixed template with the
 * plan glued onto the end of it, and picking either back out of that is
 * guesswork the moment the plan contains the template's own words.
 *
 * The two flavours are not variations of one shape — they are different types.
 * An approval writes an OBJECT (`{plan, isAgent, filePath}`, 10 of the 14 calls
 * in this corpus); a rejection writes a plain STRING starting `"Error: "`, with
 * `toolDenialKind` and `userFeedback` as siblings on the line. That second one
 * is the generic tool-rejection shape, nothing plan-specific, which is why the
 * status is decided by the type of `toolUseResult` and not by any field in it.
 */
export interface PlanOutcome {
  status: 'approved' | 'rejected';
  /**
   * The plan as Claude Code recorded it on approval (`toolUseResult.plan`).
   * Null on a rejection, which keeps no copy — the call's own input is then the
   * only place the plan exists.
   */
  text: string | null;
  /**
   * `toolUseResult.filePath`: the `~/.claude/plans/<slug>.md` the plan was saved
   * to. Worth carrying even though the text is here, because it is a real file
   * the user can open — but it holds only the LATEST plan for that slug, so it
   * is not proof that this is the plan on disk.
   */
  filePath: string | null;
  /**
   * `userFeedback`: what the user said instead of approving. Every rejection in
   * this corpus carries one, and it is the whole point of the rejection — the
   * plan was refused *for a reason*, and that reason is the next instruction.
   */
  feedback: string | null;
}

/**
 * One file `SendUserFile` handed to the user, as the transcript recorded it.
 *
 * The pixels are NOT here and never were: the tool's result is the one-line
 * prose `N files delivered to user.`, and `toolUseResult.attachments` is the
 * only copy of everything else. So a viewer that wants to show the file has to
 * read it off disk — from `path`, which is absolute and usually points inside
 * the session's scratchpad, i.e. a directory that gets cleaned. "The file is
 * gone" is therefore an ordinary state here, not a failure.
 *
 * `size` and `media_type` are what was SENT. The file on disk may since have
 * changed or vanished, which is why the viewer shows the real `modifiedAt`
 * beside them the moment it opens one.
 *
 * `file_uuid` is deliberately NOT carried: it is the id of the upload to
 * claude.ai, and nothing on this machine can do anything with it.
 */
export interface SentAttachment {
  path: string;
  /** `size` — as sent, not as it is on disk now. Null when the line wrote none. */
  sizeBytes: number | null;
  isImage: boolean;
  /** `media_type`, e.g. `image/png` or `text/markdown`. */
  mediaType: string | null;
  /** Whether Claude Code found the file where the model said it was. */
  pathValidated: boolean | null;
}

/**
 * One hunk of a diff exactly as Claude Code writes it: the line numbers of both
 * sides, then the lines with their one-character prefix (` `, `+`, `-`, `\`).
 * The shape of `structuredPatch` on an Edit or Write result, and of every file
 * of a Bash result's `bashEditDiff` — one format, so one renderer.
 */
export interface ToolDiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface ToolDiffFile {
  /** Absolute, as Claude Code wrote it. */
  path: string;
  created: boolean;
  deleted: boolean;
  /** Empty when `tooLarge`. */
  hunks: ToolDiffHunk[];
  /** Past `MAX_DIFF_LINES` / `MAX_DIFF_CHARS` (parser.ts): named, its hunks not carried. */
  tooLarge: boolean;
}

/**
 * What a call changed on disk, as Claude Code recorded it beside the result —
 * never part of what the model was sent (AI_TRANSCRIPTS.md, "What a call
 * changed").
 *
 * `edit` is an Edit, MultiEdit or Write: one file, its `structuredPatch`.
 * `bash` is a Bash command's `bashEditDiff`: what changed in the folder WHILE
 * it ran, which can include writes by any other program.
 */
export interface ToolDiff {
  source: 'edit' | 'bash';
  files: ToolDiffFile[];
  /** Bash only: files that changed with no diff kept — over Claude Code's caps, or not comparable. */
  moreFiles: number;
  /** Bash only: the paths of those, as far as Claude Code listed them (200 at most, shown ones included). */
  otherPaths: string[];
  /** Bash only: another command was running at the same time, so some of these changes may be its. */
  shared: boolean;
  /** Bash only: Claude Code could not compare the folder, for some files or for all of them. */
  unavailable: boolean;
  /** A Write that CREATED its file: how many lines it wrote. It records no patch — the content is the call's input. */
  newFileLines: number | null;
}

export interface ToolResultInfo {
  text: string;
  /**
   * The clock of the user line that carried this result — when the result was
   * RECORDED. With the call's own `timestamp` on the tool block, the two are
   * the call's wall time from issue to result, which is more than the tool's
   * own run when something sat in between (a parallel batch, a permission
   * wait): against the duration Glob and WebFetch self-report
   * (`toolUseResult.durationMs`), the span never undershoots and lands within
   * 20 ms for 72 of the 93 in this corpus (median +6 ms), with the rest
   * overshooting by up to 90 s of real waiting.
   */
  timestamp: string | null;
  truncated: boolean;
  totalChars: number;
  isError: boolean;
  /**
   * When output was offloaded to disk: path of the .txt file relative to
   * ~/.claude/projects (it may live under a DIFFERENT session's dir, e.g.
   * when a subagent report quotes it). Fetch via /api/tool-results?path=.
   */
  offloadedFile: string | null;
  /**
   * `AskUserQuestion` only: the answers as Claude Code recorded them
   * STRUCTURALLY (`toolUseResult.answers`, question text -> what was chosen),
   * which is the only unambiguous form of them.
   *
   * The prose in `text` says the same thing as `"question"="answer"` pairs, and
   * reading it back is guesswork the moment either half contains a quote — 7 of
   * the 64 questions in this corpus do. One of them ("¿Quieres poder marcar
   * repos como "solo lectura"?") lost its answer entirely that way, and an
   * answer carrying a quote was truncated at it.
   *
   * Null for the transcripts that never wrote it (a declined question records
   * no answers at all), where the prose stays the fallback.
   *
   * One value is a sentinel and not an answer: `(notes only)` means no option
   * was taken and a note was written instead — see `annotations`. The prose
   * spells that same case `=(no option selected)`, so the two forms disagree
   * on the one thing they both record.
   */
  answers: Record<string, string> | null;
  /**
   * `AskUserQuestion` only: `toolUseResult.annotations`, question text -> what
   * the user attached to their answer.
   *
   * `notes` is free text written BESIDE a pick, and this is its ONLY copy: the
   * answer string does not carry it, and in the prose it runs straight into the
   * tool's own closing sentence with nothing but `. ` between them, so it
   * cannot be read back from there. All three in this corpus state a real
   * requirement ("Esta opción, pero explicando el motivo (si se conoce)",
   * "Pero con sangría, que se note que no es un prompt normal") — which is
   * exactly the half of an answer that changes what gets built.
   *
   * `preview` is the drawing of the option that was taken, normally the same
   * string as that option's own `preview` in the tool input — which is where
   * the viewer reads it from. Kept as the fallback for the versions whose
   * echoed `questions` dropped previews altogether (2.1.221).
   *
   * Null when the line wrote none. The field is optional, is sometimes `{}`,
   * and carries an entry only for the questions that really have something:
   * 24 of the 33 structured results here, 20 previews and 3 notes.
   */
  annotations: Record<string, { preview?: string; notes?: string }> | null;
  /**
   * `AskUserQuestion` only: `toolUseResult.response`, freeform text answering
   * the card as a whole rather than any one of its questions. Nothing on this
   * machine has written one yet — it is in the tool's output schema, and this
   * app can produce one from the composer — so it is carried rather than
   * assumed absent.
   */
  response: string | null;
  /**
   * `ExitPlanMode` only: whether the user approved the plan, and what they said
   * if they did not. Null on every other tool, and on a plan still awaiting an
   * answer — which is a real state, not a missing one.
   */
  plan: PlanOutcome | null;
  /**
   * `SendUserFile` only: the files that were handed over, off
   * `toolUseResult.attachments`. Null on every other tool.
   *
   * The call's own input already names the files, so this is not how the viewer
   * learns THAT something was sent — it is the only place the size, the media
   * type and `pathValidated` exist. 10 calls in this corpus, 9 of screenshots
   * and one of a `.md`.
   */
  attachments: SentAttachment[] | null;
  /**
   * Edit, MultiEdit, Write and Bash: what the call changed on disk. Null on
   * every other tool, on a failed call, and on a Bash command that changed
   * nothing.
   */
  diff: ToolDiff | null;
}

export type ContentBlock =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  /**
   * Prose Claude Code PRINTED while it was working — the running commentary
   * that shows up between the tool calls in the terminal, and the only thing a
   * prompt typed mid-turn usually gets as an answer. It arrives as a `thinking`
   * block and is not thinking at all ([AI_TRANSCRIPTS.md](../../docs/AI_TRANSCRIPTS.md#narration-is-not-thinking)):
   * it is written to the user, in the user's own language, and it is the only
   * copy of itself. So it is drawn like an answer and never hidden by the
   * thinking switch — hiding it left a queued question standing with a reply
   * that existed on disk, in the terminal and nowhere in this app.
   */
  | { kind: 'narration'; text: string }
  | { kind: 'command'; text: string }
  /**
   * An image attached to a prompt. The transcript stores it inline as base64
   * (`source.type: 'base64'` is the only form seen), so it rides along in the
   * response instead of sitting behind an endpoint: every attachment on this
   * machine adds up to 1.6 MB, the heaviest session to 0.43 MB.
   *
   * Screenshots returned by TOOLS are a different problem with the same shape —
   * 519 of them, 116 MB inside ONE session — and are deliberately NOT carried
   * here, for the reason tool output is not indexed either.
   *
   * `data` is null only when the line held something we cannot decode, and that
   * is the one case where the viewer may say the image is unavailable.
   */
  | { kind: 'image'; mediaType: string | null; data: string | null }
  /**
   * A line Claude Code injected into the conversation itself — today a
   * background command or an Agent reporting back (`origin.kind`,
   * e.g. `task-notification`). It wears the `user` role in the transcript but
   * nobody typed it, so it gets its own panel: it has to look like an event,
   * not like a prompt. Whether it opens a turn or joins the one already open is
   * `queued` below.
   *
   * `text` is the block's own `<summary>` — the readable line. The fields below
   * are the rest of what a `<task-notification>` carries and used to be thrown
   * away with it; every one of them is null on a notice that is not one (and on
   * the older transcripts, which had no background tasks to report).
   */
  | {
      kind: 'notice';
      origin: string;
      text: string;
      /**
       * It arrived through the QUEUED envelope, which means the task finished
       * while a turn was still in flight — so it joins that turn instead of
       * opening one, and the viewer draws it on the answers' rail as the
       * interjection it is ([AI_TRANSCRIPTS.md](../../docs/AI_TRANSCRIPTS.md#task-notifications)).
       *
       * **Its `timestamp` is when the TASK finished, not when it was handed
       * over**, so it is legitimately older than the answer above it — the same
       * reading a queued prompt's stamp takes, and the reason the panel wears a
       * chip saying so.
       *
       * False for the other kind: a notification that lands with the turn
       * already closed comes down the `user` path with a fresh `promptId` of its
       * own, wakes the session, and really does open a turn.
       *
       * Deliberately NOT `MessageItem.queued`, which the working row reads as
       * "the reader's own last word" (`lastQueuedAt`, `unansweredAt` in
       * `web/src/lib/turnActivity.ts`). A robot reporting back is not the user
       * putting something in, and a clock that said so would be lying.
       */
      queued: boolean;
      /**
       * `<task-id>`. For an Agent it IS the `agentId`, which is the only exact
       * link between a report and the subagent transcript that produced it. A
       * background COMMAND notifies through this same channel with an id of its
       * own (9 characters, matching no transcript), so a reader must check it
       * against the session's subagents rather than assume every notice is an
       * agent's.
       */
      taskId: string | null;
      /** `<tool-use-id>`: the call this is the answer to — what a "go to the call" link needs. */
      toolUseId: string | null;
      /** `<status>` verbatim, `completed` or `failed`. 4 of the 6 agents in one session here failed. */
      status: string | null;
      /**
       * `<result>`: the whole report the agent handed back. It exists ONLY here —
       * the tool result of the call is boilerplate ("Async agent launched
       * successfully…") and the parent transcript holds the deliverable nowhere
       * else. Not truncated: 53 of them in this corpus, p50 22.5 KB, max 56.7 KB,
       * and cutting at the tool-result limit would halve most of them.
       */
      result: string | null;
    }
  /**
   * The user pressing stop: Claude Code closes the turn by writing
   * `[Request interrupted by user]` as a `user` line, and it wears the same
   * shape a real message does — an ARRAY holding one `text` block, the marker
   * and nothing else, no `origin`, `isMeta` false, and the interrupted turn's
   * own `promptId`. All 9 in this corpus are exactly that, so the text is the
   * only discriminator there is; a typed prompt cannot be confused with one
   * because a typed prompt is a string.
   *
   * Read as the prompt it looks like, it opened a turn of its own and drew a
   * bubble saying words the user never typed — and `isPromptItem` counted it, so
   * every fold header above it said one prompt too many.
   *
   * `forToolUse` is the `… for tool use` wording (3 of the 9): the stop landed
   * on a tool call rather than on prose. Both flavours only ever follow a
   * `tool_result` or a prompt, never open a turn, and are the last thing in the
   * one they close.
   */
  | { kind: 'interrupt'; forToolUse: boolean }
  /**
   * The session entering or leaving plan mode. Claude Code records it as an
   * `attachment` line of its own — with a uuid and a timestamp, unlike the
   * `permission-mode` sidecar, which carries neither and can only be read
   * positionally.
   *
   * `exit` is the one to be careful with: the transcript writes 60 of them here
   * against 11 entries, because it also fires on the first prompt of every CLI
   * run whether or not plan mode was ever on. So an exit is only emitted when an
   * entry is open — otherwise the viewer would announce the end of something
   * that never started, in sessions that never planned at all.
   *
   * `reference` is the plan being re-injected to survive a compaction, and it is
   * the only one carrying `planContent`: the whole markdown, inline.
   */
  | {
      kind: 'plan-mode';
      event: 'enter' | 'reentry' | 'exit' | 'reference';
      /** `~/.claude/plans/<slug>.md`. Claude Code precomputes it from the slug, so it is set even before a plan exists. */
      planFilePath: string | null;
      /** Whether that file was already on disk when the line was written. Absent on a re-entry. */
      planExists: boolean | null;
      /** `reference` only: the plan itself, carried through the compaction. */
      planContent: string | null;
    }
  /** The output of a `/context` run, parsed. */
  | { kind: 'context'; snapshot: ContextSnapshot }
  /** A compaction boundary, with what it dropped. */
  | { kind: 'compact'; boundary: CompactBoundary }
  | {
      kind: 'tool';
      toolName: string;
      toolUseId: string;
      /**
       * The `tool_use` line's own clock — when the call was issued. A streamed
       * message writes one closed block per line, each with its own timestamp,
       * and the merge by `message.id` keeps only the message's first and last;
       * this is the per-call one, kept before the merge flattens it.
       */
      timestamp: string | null;
      inputSummary: string;
      /**
       * What the model said it was doing, in its own words: the `description`
       * Claude Code makes it write for every Bash and PowerShell call, and the
       * `activeForm` of a task. Null when the call carries neither, or when the
       * summary above already IS it (an Agent call is named by its description).
       * See `toolIntent` — and note it is drawn BEFORE `inputSummary`, which is
       * the order `findInSession` has to fold it in.
       */
      intent: string | null;
      input: unknown;
      result: ToolResultInfo | null;
      /** Set when this tool_use spawned a subagent (Task tool). */
      agentId: string | null;
    };

export interface MessageItem {
  uuid: string;
  /** Extra line uuids merged into this item (streamed assistant chunks). */
  aliasUuids: string[];
  /**
   * The alias whose line holds the first words the reader sees, when that is not
   * `uuid` itself: an answer that thought first has its thinking on the first
   * line and its text on a later one. For naming the message to somebody who
   * will look the uuid up in the file.
   */
  proseUuid?: string;
  role: 'user' | 'assistant' | 'system';
  timestamp: string | null;
  /**
   * Timestamp of the LAST streamed chunk of this message (equal to `timestamp`
   * when it was written in one line) — the two together are how long the answer
   * took.
   */
  endTimestamp: string | null;
  model: string | null;
  isMeta: boolean;
  /**
   * The summary a compaction wrote, not something the user typed. Claude Code
   * appends it as an ordinary `user` line with string content (no `usage`), so
   * nothing but this flag tells the two apart — and the transcript's own
   * `compactMetadata.preservedSegment.anchorUuid` points at exactly this uuid.
   * Without it the viewer showed a 17,000-character "prompt" nobody wrote.
   */
  isCompactSummary: boolean;
  /**
   * A prompt the user typed while Claude was working, so it waited in the queue
   * and was delivered when the turn ended. It reaches the transcript in a
   * different envelope from every other prompt — an `attachment` line, see
   * `queuedPrompt` — and its `timestamp` is when it was TYPED, not when it was
   * sent, so it is legitimately older than the answer above it. The viewer says
   * so rather than letting the clock read as a parsing error.
   */
  queued: boolean;
  /** system messages only */
  systemSubtype: string | null;
  /**
   * The permission mode in force when this line was written (`plan`, `auto`,
   * `default`…), verbatim. Only `user` lines carry it — it appears on no
   * assistant line in this corpus — which makes it the one record of the mode
   * that has a timestamp and belongs to a turn. The `permission-mode` sidecar
   * says the same thing with no uuid and no clock, and the `mode` sidecar says
   * something else entirely (`normal` in 1993 of 1993 lines: that is the editor
   * mode, and it never reads `plan`).
   *
   * The viewer marks only `plan`. Everything else is the ordinary state of
   * affairs, and a chip for it would be furniture on every prompt ever sent.
   */
  permissionMode: string | null;
  /**
   * A line copied into this transcript by `/branch` (`forkedFrom` on the line):
   * the exchange happened in the parent session and was billed there. Rendered
   * like any other message — it IS the context the fork started from — but its
   * cost belongs to the parent, and the fork's own total leaves it out.
   */
  carriedOver: boolean;
  /**
   * The RUN that wrote this line (`session_id`), NOT an ancestor — resuming from
   * a fresh CLI stamps that CLI's id on everything it appends here. Two
   * consecutive requests carrying different ids mean a new process re-sent the
   * whole conversation, which is why the cache went with it: the second-biggest
   * cause of a re-cache in this corpus, and unknowable without this field.
   */
  runId: string | null;
  /**
   * Set on a message a `/rewind` cut away: it stays in the file forever, but
   * nothing descends from it any more, so Claude Code stops showing it. It was
   * really said and really billed, so the viewer folds it away rather than
   * dropping it.
   *
   * The value is WHICH branch it was cut away with — the uuid of the message that
   * starts it — because rewinding twice to the same point leaves two separate
   * branches there, and they are two different pieces of history: `c0f70eda` has
   * a 9-turn one from 15:21 and a 2-turn one from 17:38 hanging off the same
   * message, and showing them as one 11-turn stretch invented a span that never
   * existed. Null means the message is part of the conversation that stands.
   */
  discardedBranch: string | null;
  /** Assistant only: tokens billed for this message; null for `<synthetic>` and for every other role. */
  usage: MessageUsage | null;
  /** Assistant only: the reasoning effort recorded on the line (`effort`), e.g. "xhigh". */
  effort: string | null;
  /**
   * Assistant only: what the API request that produced this message asked for,
   * from its `api-request` line (joined on `requestRef`). Null where the line is
   * not there — every transcript written before CLI 2.1.300, and the rare reply
   * whose request was not recorded.
   */
  request: RequestFacts | null;
  blocks: ContentBlock[];
}

/**
 * One API request, as its `api-request` line records it (CLI 2.1.300+): the
 * parts of it that, changed between two requests, can cost the cache. The
 * system prompt and the tools are in the session's `RequestTables`, keyed by
 * `shapeHash`, and the beta headers by `betasKey`: both are the same for
 * hundreds of requests in a row.
 */
export interface RequestFacts {
  /** The request's own id: what `?request=` names, and what its reply's `requestRef` was. */
  id: string;
  shapeHash: string | null;
  betasKey: string | null;
  /** `params.output_config.effort`. */
  effort: string | null;
  /** `params.thinking.type` (`adaptive` everywhere so far). */
  thinking: string | null;
  /** `params.thinking.display` (`updates` / `omitted`). */
  thinkingDisplay: string | null;
  /** The TTL and scope of each cache breakpoint, in order: "1h global · 1h · 1h". */
  cacheControl: string;
  /** `params.context_management`, as JSON. */
  contextManagement: string | null;
  /**
   * The request names no `base`: the CLI started a new chain and sent the whole
   * conversation afresh — a session's first request, a resume, a compaction.
   */
  newChain: boolean;
  /**
   * It kept fewer of its base's messages than the base sent (`keep` <
   * `keep + tail` of the base): something earlier in the conversation changed.
   */
  rewritten: boolean;
}

/** What a session's requests share, keyed the way `RequestFacts` points at it. */
export interface RequestTables {
  /** By `shapeHash`: the system prompt and the tools offered. */
  shapes: Record<string, RequestShape>;
  /** By `betasKey`: the beta headers, sorted. */
  betas: Record<string, string[]>;
}

export interface RequestShape {
  /** Characters of the system prompt's text blocks. */
  systemChars: number;
  /** A digest of the system prompt alone, so a change to it is told from one to the tools. */
  systemHash: string;
  /** The tools offered, by name, sorted. */
  tools: string[];
  /** A digest of the tool definitions, so a changed definition is seen even when the names are not. */
  toolsHash: string;
}

export interface Turn {
  promptId: string | null;
  items: MessageItem[];
}

export interface SubagentMeta {
  agentId: string;
  agentType: string;
  description: string;
  toolUseId: string;
  spawnDepth: number;
  /**
   * When its transcript was last written (epoch ms), or null where the meta has
   * no transcript beside it.
   *
   * **Not something `meta.json` says** — that file holds four fields and no
   * clock. It is the mtime of `agent-<id>.jsonl`, and it is here because an
   * agent has no status anywhere: it runs inside its parent's process, so the
   * parent going idle says nothing about it. Whether it is still going is read
   * from the report it has not filed and from this.
   */
  lastWriteMs: number | null;
  /**
   * The Workflow run that ran it (`wf_…`), null for an agent an Agent call sent
   * out. A workflow agent's transcript sits under `subagents/workflows/<runId>/`,
   * its `toolUseId` is the run's Workflow call — one call, many agents — and its
   * report goes to the run's own journal, never into the conversation.
   */
  workflowRunId: string | null;
  /** The run's journal records the value it returned: a workflow agent's only "report". */
  workflowCompleted: boolean;
}

export interface FileEdit {
  tool: string; // Edit | Write | NotebookEdit | Bash | ...
  /** The call's own clock, as on its tool block. */
  timestamp: string | null;
  /**
   * The call that made it: where `↑ the call` goes, and where its diff is. The
   * diff Claude Code recorded for this change is that call's `result.diff`,
   * this file's part of it, and it is looked up there rather than copied here:
   * a second copy of every hunk was 1.6 MB of the largest session's payload.
   */
  toolUseId: string | null;
  oldString: string | null;
  newString: string | null; // Write stores the (truncated) file content here
  truncated: boolean;
  /** Bash only: the file changed and no diff was kept for it. */
  noDiff: 'not-kept' | 'unavailable' | 'too-large' | null;
  created: boolean;
  deleted: boolean;
}

export interface FileChange {
  path: string;
  edits: FileEdit[];
}

/**
 * What an MCP server was doing for a session, as its transcript records it.
 *
 * `connected` is the only one that is INFERRED rather than stated: Claude Code
 * writes no list of servers that worked, so a server counts as connected once
 * its tools have been announced. The other three are quoted from the line that
 * named them, and `unknown` is a server that left a bad state without its tools
 * ever being seen — it was neither, and saying so beats guessing.
 */
export type McpStatus = 'connected' | 'pending' | 'failed' | 'needs-auth' | 'unknown';

export interface McpTool {
  name: string;
  /**
   * Calls in this session. **A 0 is a fact, not a gap**: it is the tool that was
   * offered — and paid for in the tool budget — and never used.
   */
  calls: number;
  /**
   * How many of those came back `is_error`. A DIFFERENT axis from the server's
   * status and drawn in a different colour for that reason: the server worked,
   * the call did not. Amber is the connection; red is the call.
   */
  errors: number;
  /**
   * When it was withdrawn and never came back — `null` for one still offered at
   * the end of the session.
   *
   * **Withdrawn, and deliberately not "gone".** The transcript cannot tell the
   * two reasons apart: `update_comment` left `9941d852` because the server
   * stopped having it, and the account connector's two leave other sessions
   * because the tool budget parked them. The word describes what the file says.
   *
   * Reading this needs the whole sequence rather than a tally: a tool that is
   * removed and later re-added is still offered, and that is the common case by
   * far — 86 returns across this corpus against 4 real withdrawals.
   */
  withdrawn: string | null;
}

export interface McpServer {
  /**
   * The join key, not a display string: lowercased with every run of
   * non-alphanumerics collapsed to `_`. Claude Code spells the same server two
   * ways — `claude_ai_Canva` in a tool name, `claude.ai Canva` in the
   * needs-auth list — and this is what makes those one row instead of two.
   */
  key: string;
  /** What to draw: the tool-name slug where there is one, else the name the status list gave. */
  name: string;
  status: McpStatus;
  /** Quoted from `failedMcpServers`, and only ever set on `failed`. */
  errorCode: string | null;
  error: string | null;
  /** Its tools, first seen first — with the `mcp__<server>__` prefix already gone. */
  tools: McpTool[];
  /** How many times this session actually called one of them. */
  callCount: number;
  /** How many of those came back an error — the sum of `tools[].errors`. */
  errorCount: number;
  /** When it entered the status it is in now. */
  since: string | null;
}

/** A status CHANGE. A line that re-states what was already true writes none. */
export interface McpEvent {
  /** Every one of the 820 lines these come from carries a stamp; the null is defensive, not expected. */
  when: string | null;
  /**
   * The server, by key and only by key. No name: a server can be renamed
   * mid-session — the needs-auth list names it first and its own tools rename it
   * — so a name copied in here would be the OLD one, and the row above would
   * disagree with the history below it. Look it up in `servers`.
   */
  key: string;
  /** `null` the first time a server is seen at all. */
  from: McpStatus | null;
  to: McpStatus;
  errorCode: string | null;
  error: string | null;
  /**
   * The uuid of the last message drawn before this happened — where in the
   * conversation to stand to see it. The line this comes from is not itself
   * drawn (it is not a message), so it cannot be its own anchor; the item above
   * it can, and being an item it is certainly on screen. `null` for anything
   * that lands before the session's first message, which is the startup of a
   * session that has not begun — nowhere to go, and nothing to see there.
   */
  anchor: string | null;
}

export interface McpPicture {
  /** Failed and blocked first — what you opened the panel for — then by name. */
  servers: McpServer[];
  events: McpEvent[];
  /** Servers whose FINAL status is `failed`: the number the rail warns with. */
  failing: number;
}

export interface SessionDetail {
  summary: SessionSummary;
  turns: Turn[];
  subagents: SubagentMeta[];
  /** `forkedFrom`: the session `/branch` copied this one's context from. */
  ancestry: { forkedFrom: string | null; descendants: string[] };
  prLinks: PrLink[];
  /** Files touched by Edit/Write tool calls in THIS transcript (subagent edits live in their own transcripts). */
  fileChanges: FileChange[];
  /** The MCP servers this session had, and what became of them. Empty where the CLI wrote nothing. */
  mcp: McpPicture;
  /** Whether it says what Claude was given to work with — `LoadedContextResponse`, which is fetched apart. */
  hasLoadedContext: boolean;
  /** What the session's requests share — see `MessageItem.request`. Empty before CLI 2.1.300. */
  requests: RequestTables;
  /** What made it expensive, as tokens by reason (`shared/src/costDrivers.ts`): this transcript's requests only. */
  costDrivers: SessionCostDrivers;
  /** The same list `SessionEnrichment.openTasks` holds, off this parse — which never trails the conversation it is drawn under. */
  openTasks: OpenTask[];
  /** `messageTally` of what this holds. The summary's own can be seconds behind it, and what somebody read is this. */
  tally: number;
}

export interface SubagentDetail {
  meta: SubagentMeta;
  turns: Turn[];
  /** The agent's own requests — see `SessionDetail.requests`. */
  requests: RequestTables;
}

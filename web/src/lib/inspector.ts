import type { McpPicture } from '@claude-history/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { INSPECTOR_MAX, INSPECTOR_MIN, trackPointer } from './sideColumns.ts';

/**
 * Which panel is open beside the conversation, and how wide it is.
 *
 * The six panels were six buttons in the header and six independent booleans in
 * the page, each opening its panel ABOVE the conversation — which is the thing
 * this replaces. Opening one pushed down exactly what you were reading, and the
 * only way to have two open was to push it down twice.
 *
 * Beside it instead, one at a time, chosen from a rail on the right. Single
 * choice is not a limitation kept for simplicity: it is what gives Escape one
 * meaning. Only `?agents=1` was ever in the page's unwind, because putting one
 * file panel in it and not the other would have been worse than neither
 * ([AI_VIEWER.md](../../docs/AI_VIEWER.md) § The three file panels) — and with
 * one thing open there is one thing to close.
 */

/**
 * `RAIL_PX` and `GRIP_PX` used to live here, and moved to `lib/sideColumns.ts`
 * when the file viewer and the subagent transcript became columns: they are the
 * layout's constants rather than the inspector's, and every column beside the
 * conversation is measured against them. This module is the rail's own state —
 * which panel is open, and how wide the inspector was dragged.
 */

const WIDTH_KEY = 'inspectorWidth';
const INSPECTOR_DEFAULT = 400;

export type PanelKey =
  | 'tokens'
  | 'shells'
  | 'plan'
  | 'files'
  | 'revision'
  | 'changed'
  | 'sent'
  | 'mentioned'
  | 'scratchpad'
  | 'agents'
  | 'mcp'
  | 'loaded'
  | 'requests'
  | 'lineage';

export interface PanelItem {
  key: PanelKey;
  /** In the rail, under the icon. Short: it lives in 72 px. */
  short: string;
  /** In the inspector's own title bar, and it may be longer. */
  title: string;
  /** `null` while the number cannot be known yet — the mentions, which ask the disk. */
  count: number | null;
  /**
   * How many things in this panel are WRONG — drawn as an amber `⚠ N` in the
   * rail button's corner, and in the session header on a phone, so that
   * "something went badly here" is legible without opening anything. 0 in every
   * panel that has no such state, and required rather than optional so that a
   * panel which ought to warn cannot forget to.
   */
  alert: number;
  hint: string;
}

export interface InspectorState {
  open: PanelKey | null;
  width: number;
  /** Only the panels this session HAS, in rail order. */
  items: PanelItem[];
  toggle: (key: PanelKey) => void;
  /** Open it, whatever is open now. Never closes it, however often it is asked. */
  show: (key: Exclude<PanelKey, 'agents'>) => void;
  close: () => void;
  startResize: (e: React.PointerEvent, max: number) => void;
  /**
   * Its seam is under the hand. The page turns this into `layoutColumns`'
   * priority, which is what lets an inspector being dragged push the column
   * beside it out of the way instead of stopping dead against it.
   */
  dragging: boolean;
}

function readWidth(): number {
  const n = Number(localStorage.getItem(WIDTH_KEY));
  return Number.isFinite(n) && n > 0 ? Math.min(INSPECTOR_MAX, Math.max(INSPECTOR_MIN, n)) : INSPECTOR_DEFAULT;
}

export function useInspector({
  shellCount,
  planCount,
  planUnsent,
  projectFolder,
  fileComments,
  fileUnsent,
  isRepo,
  revisionComments,
  revisionUnsent,
  changed,
  sent,
  mentionCandidates,
  mentionCount,
  scratchpadCount,
  agentCount,
  mcp,
  hasLoadedContext,
  hasRequests,
  hasLineage,
  agents,
}: {
  /** The session's PowerShells, dead ones kept for their output included. */
  shellCount: number;
  /**
   * How many plans this session submitted, plus the draft it has not submitted
   * yet. Whether the item exists at all, and a transcript fact except for that
   * last one — which is a file on disk and can appear while you are looking.
   */
  planCount: number;
  /**
   * Remarks that have NOT been sent yet — the number worth carrying, because it
   * is the one that can still be acted on. Counting every remark ever written
   * made the badge a running total: a plan refused three weeks ago went on
   * adding its two for ever, and a button that always says something stops
   * saying anything.
   */
  planUnsent: number;
  /**
   * Whether the folder this session ran in can actually be read, or null while
   * the answer is still in flight.
   *
   * It is a question only the disk can answer, and one that is genuinely often
   * NO: a project can be moved or deleted, and a session whose transcript never
   * recorded a cwd has no real path at all — `projectPath` falls back to the
   * lossy encoded directory name, which is a folder nowhere.
   */
  projectFolder: boolean | null;
  /** Remarks on files of that project — the second reason the item can exist. */
  fileComments: number;
  /** Those of them that have not been copied yet: what the badge counts. */
  fileUnsent: number;
  /**
   * Whether that folder is a git REPOSITORY, or null while the answer is in
   * flight. A different question from `projectFolder` and asked of git rather
   * than of the disk — a folder can be perfectly readable and have no branch
   * to review.
   */
  isRepo: boolean | null;
  revisionComments: number;
  revisionUnsent: number;
  changed: number;
  sent: number;
  /** How many paths were named at all: whether the panel exists is a transcript fact. */
  mentionCandidates: number;
  /** What survived being checked against the disk, or null until it has been. */
  mentionCount: number | null;
  /**
   * How much is in the session's scratchpad, 0 while the walk is in flight.
   * Unlike the four above it this is not a fact of the transcript at all: it
   * is what the disk still holds, so it falls to 0 the day Windows sweeps the
   * folder and the item goes with it.
   */
  scratchpadCount: number;
  agentCount: number;
  /**
   * The MCP servers, or null before the session has loaded. A session with no
   * servers gets no item — and that is not the same as "this session had no
   * MCP": the CLI writes nothing at all in a stub or an old enough build, and
   * an absent panel says "nothing is known" where a `0` would have lied.
   */
  mcp: McpPicture | null;
  /**
   * Whether the transcript says what Claude was given to work with. No count:
   * four CLAUDE.md files and thirty-five skills are not a number of anything.
   */
  hasLoadedContext: boolean;
  /**
   * Whether the transcript records its API requests — every session written
   * by CLI 2.1.303 or later, and none before. No count: the rail would have to
   * ask the server for the list just to draw a number, on every session opened.
   */
  hasRequests: boolean;
  hasLineage: boolean;
  /**
   * The subagent list is the one panel whose open/closed lives in the URL, and
   * it has to stay there: the ⑂ badge in the session list opens a session
   * straight onto it, and that link can be copied. So this hook holds the other
   * five and defers to the page for that one.
   */
  agents: { open: boolean; toggle: () => void; close: () => void };
}): InspectorState {
  /**
   * Which panel is open — INCLUDING `agents`, which is also in the URL.
   *
   * Holding `agents` here as well is not redundancy, it is what removes a hole.
   * The two halves do not land in the same commit: a `setState` is synchronous
   * and `setSearchParams` goes through the router, which wraps navigation in a
   * transition. So with `agents` living ONLY in the URL, every switch into or
   * out of it left one value already changed and the other not yet — and since
   * the panel is derived from both, that reads as the inspector vanishing and
   * coming back. Measured before the fix, sampling every frame: 22 frames
   * (~360 ms) of nothing going in, 12 coming out.
   *
   * With the panel named here the synchronous half always says something true,
   * and the URL catching up a few frames later changes nothing on screen.
   */
  const [local, setLocal] = useState<PanelKey | null>(agents.open ? 'agents' : null);
  const [width, setWidth] = useState(readWidth);
  /** Its seam is under the hand — see `InspectorState.dragging`. */
  const [dragging, setDragging] = useState(false);

  /**
   * What is open is what this says, full stop — and `?agents=1` is a mirror of
   * it rather than half of the answer.
   *
   * Deriving it from both (`agents.open ? 'agents' : local`) removed the hole in
   * three of the four directions but left the fourth slow: leaving the agent
   * list had to wait for the parameter to go before the value could change, so
   * the old panel sat there ~15 frames longer than any other switch. Reading one
   * value makes every click instant, and costs one thing: the URL changing from
   * OUTSIDE has to be adopted rather than simply read.
   */
  const open: PanelKey | null = local;

  /**
   * Which is this, and it is the whole of the URL→state direction: the parameter
   * arriving means open the list (a deep link, the ⑂ badge in the session list,
   * the token panel's own link to it), and the parameter going means close it
   * (the back button). Keyed on the parameter alone, so it never fires on the
   * commit where a rail click has already said the answer.
   */
  useEffect(() => {
    setLocal((prev) => (agents.open ? 'agents' : prev === 'agents' ? null : prev));
  }, [agents.open]);

  const toggle = useCallback(
    (key: PanelKey) => {
      if (key === 'agents') {
        const willOpen = !agents.open;
        setLocal(willOpen ? 'agents' : null);
        agents.toggle();
        return;
      }
      // Nothing else may stay open behind it, and the parameter is only touched
      // when it is actually set — asking a toggle to close what is already
      // closed would open it.
      if (agents.open) agents.close();
      setLocal((prev) => (prev === key ? null : key));
    },
    [agents],
  );

  const show = useCallback(
    (key: Exclude<PanelKey, 'agents'>) => {
      if (agents.open) agents.close();
      setLocal(key);
    },
    [agents],
  );

  const close = useCallback(() => {
    if (agents.open) agents.close();
    setLocal(null);
  }, [agents]);

  // The same gesture as the column beside it, through the same function: the
  // seam is anchored to the panel's right edge and follows the pointer, and
  // `max` — `SideLayout.maxInspector`, passed down by `Inspector` — is where
  // the column has yielded all it can and the conversation is on its floor.
  const startResize = useCallback((e: React.PointerEvent, max: number) => {
    trackPointer(
      e,
      INSPECTOR_MIN,
      Math.min(INSPECTOR_MAX, max),
      (w) => {
        setWidth(w);
        localStorage.setItem(WIDTH_KEY, String(w));
      },
      setDragging,
    );
  }, []);

  const items = useMemo<PanelItem[]>(() => {
    const all: Array<PanelItem | null> = [
      {
        key: 'tokens',
        short: 'Tokens',
        title: 'Tokens',
        count: null,

        alert: 0,
        hint: 'What this session spent, per model, and how its context grew',
      },
      // Always there, empty or not, because this is where the first one is
      // opened — the only panel that makes what it lists.
      {
        key: 'shells',
        short: 'Shells',
        title: 'PowerShell',
        count: shellCount || null,
        alert: 0,
        hint: "PowerShells of this session: the ones a message's Run opened, and the ones you open here, in the folder it ran in",
      },
      // Before the file panels on purpose: a plan is what the session DECIDED,
      // and the three below it are what it then touched. `count` is the remarks
      // rather than the plans, because the plans are why the button is there
      // and the remarks are the thing you might have left unfinished.
      planCount > 0
        ? {
            key: 'plan',
            short: 'Plan',
            title: 'Plans',
            count: planUnsent || null,
            // Nothing here can be WRONG: a remark whose passage cannot be found
            // is marked inside the panel, and with the plan frozen in an
            // append-only transcript that cannot happen in the first place.
            alert: 0,
            hint: 'The plans this session submitted, and the remarks you left on each — to send back, or to copy into the terminal holding it',
          }
        : null,
      // Beside the plan rather than with the three file panels below, because
      // it is not one of them: those three read the TRANSCRIPT and say what the
      // session did, and this one reads the project and is a way to say
      // something back. It exists where there is a folder to browse — or where
      // remarks were left on one that has since gone, which is the plan item's
      // own clause and for the same reason: somebody's writing must not lose
      // the only door to it.
      projectFolder || fileComments > 0
        ? {
            key: 'files',
            short: 'Files',
            title: 'Files',
            count: fileUnsent || null,
            // A remark whose passage cannot be found any more is marked in the
            // panel, and it is not WRONG — it is frozen prose that still says
            // which file and which lines it was about.
            alert: 0,
            hint: "The folder this session ran in, and the remarks you left on files of it — to copy into the terminal running it",
          }
        : null,
      // Next to Files for the same reason Files sits next to Plan: both are
      // ways of saying something BACK about the project, where everything
      // below reads the transcript and reports what happened. It needs a
      // repository, and a review left on one that has since gone keeps its
      // door open, as everywhere else.
      isRepo || revisionComments > 0
        ? {
            key: 'revision',
            short: 'Revision',
            title: 'Revision',
            count: revisionUnsent || null,
            alert: 0,
            hint: 'What this session’s branch introduced against a base you choose, and the remarks you left on that diff — to copy into the terminal running it',
          }
        : null,
      // The words are the feature and they are not interchangeable: one lists
      // what the session CHANGED, one what it HANDED OVER, one what it only
      // TALKED about, and none of the three is another's superset.
      changed > 0
        ? {
            key: 'changed',
            short: 'Changed',
            title: 'Changed files',
            count: changed,

            alert: 0,
            hint: 'Files this session changed — from its Edit/Write calls, and what its Bash commands changed',
          }
        : null,
      sent > 0
        ? {
            key: 'sent',
            short: 'Sent',
            title: 'Sent files',
            count: sent,

            alert: 0,
            hint: 'Files this session handed over: delivered to you with SendUserFile, published as an artifact, or written as a plan — with the state of each on disk right now',
          }
        : null,
      mentionCandidates > 0
        ? {
            key: 'mentioned',
            short: 'Mentioned',
            title: 'Mentioned files',
            count: mentionCount,

            alert: 0,
            hint: 'Files this session only talked about: the paths its own answers named. Most of what an answer names is written for a person to read — a partial path, a placeholder — so a row that finds nothing is listed and marked rather than hidden.',
          }
        : null,
      // The fourth file question, and the only one the transcript cannot
      // answer: not what the session edited, handed over or merely named, but
      // what it LEFT in the workspace it was given. Most of a scratchpad is
      // never mentioned anywhere in the conversation.
      scratchpadCount > 0
        ? {
            key: 'scratchpad',
            short: 'Scratch',
            title: 'Scratchpad',
            count: scratchpadCount,

            alert: 0,
            hint: 'What this session left in its temp working folder: the scripts, notes, screenshots and downloads it wrote while it worked. Windows sweeps this folder, so it is what is there NOW rather than everything the session ever wrote.',
          }
        : null,
      agentCount > 0
        ? {
            key: 'agents',
            short: 'Subagents',
            title: '⑂ Subagents',
            count: agentCount,

            alert: 0,
            hint: 'The agents this session sent out: what each was asked, what it reported back, and what it cost',
          }
        : null,
      // The only item that can be WRONG rather than merely long, which is why
      // it is the only one carrying an alert.
      mcp && mcp.servers.length > 0
        ? {
            key: 'mcp',
            short: 'MCP',
            title: 'MCP servers',
            count: mcp.servers.length,
            alert: mcp.failing,
            hint:
              mcp.failing > 0
                ? `${mcp.failing} MCP server${mcp.failing === 1 ? '' : 's'} never connected: ${mcp.servers
                    .filter((s) => s.status === 'failed')
                    .map((s) => s.name)
                    .join(', ')}`
                : 'The MCP servers this session had, what they offered, and what became of them',
          }
        : null,
      // These three are about what Claude was GIVEN, from the outside in: the
      // servers plugged in, what it was told and offered, and then everything
      // each request put in front of it.
      hasLoadedContext
        ? {
            key: 'loaded',
            short: 'Loaded',
            title: 'Loaded context',
            count: null,
            alert: 0,
            hint: 'What this session was given to work with: its CLAUDE.md files, the skills and where each came from, the agents, and the MCP servers’ instructions',
          }
        : null,
      hasRequests
        ? {
            key: 'requests',
            short: 'Requests',
            title: 'Requests',
            count: null,
            alert: 0,
            hint: 'Every request this session sent to the API — the system prompt, the tools, the parameters and the conversation exactly as Claude received them, injected context included',
          }
        : null,
      hasLineage
        ? {
            key: 'lineage',
            short: 'Lineage',
            title: 'Lineage',
            count: null,

            alert: 0,
            hint: 'The full fork chain of this session',
          }
        : null,
    ];
    return all.filter((p): p is PanelItem => p !== null);
  }, [
    shellCount,
    planCount,
    planUnsent,
    projectFolder,
    fileComments,
    fileUnsent,
    isRepo,
    revisionComments,
    revisionUnsent,
    changed,
    sent,
    mentionCandidates,
    mentionCount,
    scratchpadCount,
    agentCount,
    mcp,
    hasLoadedContext,
    hasRequests,
    hasLineage,
  ]);

  return useMemo(
    // A panel that stopped existing cannot stay open: a session whose last
    // subagent row went away with a re-parse would otherwise leave the
    // inspector holding a title with nothing under it.
    () => ({
      open: open !== null && items.some((i) => i.key === open) ? open : null,
      width,
      items,
      toggle,
      show,
      close,
      startResize,
      dragging,
    }),
    [open, width, items, toggle, show, close, startResize, dragging],
  );
}

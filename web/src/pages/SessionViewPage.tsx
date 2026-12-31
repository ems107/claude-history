import {
  askingFor,
  flipOf,
  LIVE_BUSY,
  LIVE_STOPPED,
  LIVE_WAITING,
  MAX_STAT_PATHS,
  messageTally,
  runningTasks,
  type ChatPermissionMode,
  type LiveInfo,
  type MessageItem,
  type OpenTask,
  type SubagentMeta,
  type Turn,
} from '@claude-history/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../api/client.ts';
import { useNotifications } from '../api/useNotifications.ts';
import { useReadMarks } from '../api/useReadMarks.ts';
import { useShells } from '../api/useShells.ts';
import { draftSessionDetail } from '../lib/draftSession.ts';
import { CHANGED_FILE_PARAM } from '../lib/changedFiles.ts';
import type { ChangeSpot } from '../lib/changeSpot.ts';
import { FILE_PARAM, type FileRef, formatFileRef, normalisePath, parseFileRef } from '../lib/fileRefs.ts';
import { handover } from '../lib/handover.ts';
import { collectMentionedFiles, filterMentions } from '../lib/mentionedFiles.ts';
import { useFoldState } from '../lib/folding.ts';
import { anchorOfKey, focusKeyAt, isJumpControl, parseHighlight, setHighlightTerms, TOOL_PARAM } from '../lib/highlight.ts';
import { selectMessage, useRestoredSelection } from '../lib/selectedMessage.ts';
import { collectSessionFiles } from '../lib/sessionFiles.ts';
import { buildSubagentIndex, runningAgents } from '../lib/subagents.ts';
import { buildToolCallIndex } from '../lib/toolCalls.ts';
import { isFromTerminal } from '../lib/terminalPrefs.ts';
import { turnActivity } from '../lib/turnActivity.ts';
import { useInspector } from '../lib/inspector.ts';
import {
  MOBILE_QUERY,
  onMarker,
  replaceUnderSheets,
  useBackDismiss,
  useHideOnScroll,
  useIsMobile,
  useIsTyping,
  useRouteLayer,
  useTerminalNeedsRoom,
} from '../lib/mobile.ts';
import { useColumnWidth, useSideLayout } from '../lib/sideColumns.ts';
import { useReadingPrefs } from '../lib/readingPrefs.ts';
import { useViewPrefs, WIDTH_FULL, ZOOM_DEFAULT } from '../lib/viewPrefs.ts';
import { useWindowFocused } from '../lib/windowFocus.ts';
import { Composer } from '../components/viewer/Composer.tsx';
import { FindBar, FindButton, useFindBar } from '../components/viewer/FindBar.tsx';
import { ChangedFileColumn } from '../components/viewer/ChangedFileColumn.tsx';
import type { StopPlace } from '../components/viewer/columnParts.tsx';
import { FileChangesPanel } from '../components/viewer/FileChangesPanel.tsx';
import { MentionedFilesPanel } from '../components/viewer/MentionedFilesPanel.tsx';
import { SessionFilesPanel } from '../components/viewer/SessionFilesPanel.tsx';
import { FileRefContext, type FileRefContextValue } from '../components/viewer/FileRefContext.ts';
import { FileViewerPanel } from '../components/viewer/FileViewerPanel.tsx';
import { FollowBottomButton, PILL_CORNER_PX, useFollowBottom } from '../components/viewer/FollowBottom.tsx';
import { Inspector } from '../components/viewer/Inspector.tsx';
import { InspectorRail } from '../components/viewer/InspectorRail.tsx';
import { LineagePanel } from '../components/viewer/LineagePanel.tsx';
import { LoadedPanel } from '../components/viewer/LoadedPanel.tsx';
import { McpPanel } from '../components/viewer/McpPanel.tsx';
import { RequestColumn } from '../components/viewer/RequestColumn.tsx';
import { RequestContext } from '../components/viewer/RequestContext.ts';
import { RequestsPanel } from '../components/viewer/RequestsPanel.tsx';
import { PendingTurn } from '../components/viewer/PendingTurn.tsx';
import { SessionHeader } from '../components/viewer/SessionHeader.tsx';
import { SessionSheetSections } from '../components/viewer/SessionSheetSections.tsx';
import { SideColumn } from '../components/viewer/SideColumn.tsx';
import { SessionTerminal } from '../components/viewer/SessionTerminal.tsx';
import { ShellsPanel } from '../components/viewer/ShellsPanel.tsx';
import { type RunCode, RunCodeContext } from '../components/viewer/RunCodeContext.ts';
import { MessageLinkContext } from '../components/viewer/MessageLinkContext.ts';
import { StarContext, type StarContextValue } from '../components/viewer/StarContext.ts';
import { SubagentContext, type SubagentContextValue } from '../components/viewer/SubagentContext.ts';
import { SubagentDrawer } from '../components/viewer/SubagentDrawer.tsx';
import { FilesPanel } from '../components/viewer/FilesPanel.tsx';
import { PlanPanel } from '../components/viewer/PlanPanel.tsx';
import { RevisionDiffColumn } from '../components/viewer/RevisionDiffColumn.tsx';
import { RevisionPanel } from '../components/viewer/RevisionPanel.tsx';
import { REV_FILE_PARAM } from '../lib/revision.ts';
import { collectPlans } from '../lib/plans.ts';
import { ScratchpadPanel } from '../components/viewer/ScratchpadPanel.tsx';
import { SubagentsPanel } from '../components/viewer/SubagentsPanel.tsx';
import { TokenPanel } from '../components/viewer/TokenPanel.tsx';
import { TurnList } from '../components/viewer/TurnList.tsx';
import { ViewMenu } from '../components/viewer/ViewMenu.tsx';
import { TOAST_MS } from '../components/NotificationToasts.tsx';
import {
  isWaiting,
  isWorking,
  type Outstanding,
  outstandingSentence,
  waitingSentence,
  WorkingIndicator,
} from '../components/viewer/WorkingIndicator.tsx';

const FALLBACK_COLOR = 'hsl(0 0% 55%)';
/** Stable identity while the conversation loads, so the fold state is not rebuilt. */
const EMPTY_TURNS: Turn[] = [];
/** How long an echo outlives a terminal that has stopped and never wrote it down. */
const ECHO_MS = 10_000;
/** A prompt sent from here, drawn until the transcript has it. */
interface PendingPrompt {
  text: string;
  at: number;
  /** Sent while a turn was in flight, so it waits for that one to end. */
  queued: boolean;
  /** How many times the conversation already said the same when it was sent. */
  seen: number;
}

const saidAs = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Everything the user has said in a conversation, and how many times. */
function timesSaid(turns: Turn[]): Map<string, number> {
  const said = new Map<string, number>();
  for (const turn of turns) {
    for (const item of turn.items) {
      if (item.role !== 'user') continue;
      for (const block of item.blocks) {
        if (block.kind !== 'text' && block.kind !== 'command') continue;
        const text = saidAs(block.text);
        said.set(text, (said.get(text) ?? 0) + 1);
      }
    }
  }
  return said;
}
const NO_OPEN_TASKS: OpenTask[] = [];
const EMPTY_AGENTS: SubagentMeta[] = [];
/** How often the running-agent rule re-reads the clock. See `now` below. */
const RUNNING_TICK_MS = 15_000;
/** Opens the subagent list. `agent` (singular) opens one transcript — they are not the same thing. */
const AGENTS_PARAM = 'agents';
/** Anchors inside the OPEN DRAWER, the drawer's counterpart of `tool` and `msg`. */
const AGENT_TOOL_PARAM = 'agentTool';
const AGENT_MSG_PARAM = 'agentMsg';
/** The request open beside the conversation: what Claude was sent for one reply. */
const REQUEST_PARAM = 'request';
/**
 * Everything in the URL that says what is in the column beside the session, the
 * anchors inside it included.
 *
 * **One column, never two**: whatever it holds is the same kind of thing in the
 * same place, and two of them leave the conversation a strip between two panels.
 * So opening one of these is clearing the lot and writing its own, in one place
 * (`setColumn`) rather than each opener knowing the names of the others.
 */
const COLUMN_PARAMS = [
  REV_FILE_PARAM,
  FILE_PARAM,
  CHANGED_FILE_PARAM,
  REQUEST_PARAM,
  'agent',
  AGENT_TOOL_PARAM,
  AGENT_MSG_PARAM,
];
/** Which of those put something there; the other two only say where in it. */
const COLUMN_OPENERS = COLUMN_PARAMS.filter((p) => p !== AGENT_TOOL_PARAM && p !== AGENT_MSG_PARAM);

/**
 * The router state of an entry this page pushed to open a column on a phone.
 * What was handed to the router, read back off the entry: `usr` is its name
 * for it, and the Git tab reads its own the same way.
 */
interface ColumnEntry {
  column: true;
  /** The querystring of the entry under it, which has no column in it. */
  over: string;
}
const columnInUrl = (): boolean => {
  const sp = new URLSearchParams(window.location.search);
  return COLUMN_OPENERS.some((p) => sp.has(p));
};
const columnEntry = (): ColumnEntry | null => {
  const usr = (window.history.state as { usr?: Partial<ColumnEntry> | null } | null)?.usr;
  return usr?.column ? { column: true, over: usr.over ?? '' } : null;
};
/** The page as it is now with nothing in the column. */
const withoutColumn = (): string => {
  const sp = new URLSearchParams(window.location.search);
  for (const p of COLUMN_PARAMS) sp.delete(p);
  return sp.toString();
};

/**
 * An address somebody else can open, built from nothing but the anchor: the
 * panels, the file and the search words in the current URL are this reader's.
 */
function sessionUrl(sessionId: string, params: Record<string, string>): string {
  return `${window.location.origin}/session/${sessionId}?${new URLSearchParams(params)}`;
}

export function SessionViewPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const detail = useQuery({ queryKey: ['session', id], queryFn: () => api.session(id), enabled: !!id });
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  /**
   * The live state comes from here and NOT from `session.summary.live`,
   * which carries the same field: that query is invalidated by 'sessions-changed'
   * (the transcript grew), while the busy/idle flip is a write under
   * ~/.claude/sessions and only ever fires 'live-changed'. Reading it off the
   * detail would leave the indicator stuck on "working" after the last line of
   * the turn was written — and re-parsing a multi-MB transcript on every status
   * flip to avoid that would be absurd next to this, which reads two small files.
   */
  const live = useQuery({
    queryKey: ['live'],
    queryFn: api.live,
    enabled: !!id,
    // No poll here any more. The thing it was a backstop for — a CLI killed
    // outright, which leaves its file saying "busy" and writes nothing more —
    // is now caught by the server's watcher, one pid check per running CLI, and
    // announced as `live-changed` like any other. A poll here could only ever
    // tell this page; the event tells every reader of that list, including the
    // amber "already open in a terminal" under the composer.
  });
  /**
   * Opening a session is having seen it, so its row in the bell goes.
   *
   * Gated on the row EXISTING, which is the whole reason this reads the list
   * rather than posting blind: the query is already mounted for the life of the
   * page by the bell in the header, so the common case — a session nothing was
   * waiting on — costs a lookup and sends nothing at all.
   *
   * **And gated on somebody being AT the window**, which is the other half of
   * the same sentence and was missing: a page is mounted whether or not anybody
   * is in front of it, so a session view sitting in a background tab, or behind
   * an editor while you work in it, used to withdraw its own row within
   * milliseconds of the row being raised — taking the card and the badge with it
   * and leaving nothing at all to come back to. That is the one case where the
   * bell has something to say and it was the one case it said nothing.
   *
   * So the row now WAITS, and the effect re-runs the moment the focus arrives,
   * which is the instant the session really was seen. `lib/windowFocus.ts` holds
   * why the test is this one and not the softer one the cards use.
   *
   * With `notifyInFront` on there is one more thing at stake: this stop is
   * being ANNOUNCED, right here, and withdrawing the row kills the card
   * (`NotificationToasts`' `live` filter) and silences the tone (its
   * `listed.current` re-check) before either has happened. So a row younger
   * than the announcement window is withdrawn when that window closes —
   * `TOAST_MS` from the stop, the card's own lifetime — and an older one
   * (walked into long after it stopped) goes immediately, as ever. Keyed on
   * the row's `at` rather than on this tab having raised a card, so a second
   * tab's card lives its ten seconds too.
   */
  const notifications = useNotifications();
  const rowAt = id ? notifications.data?.stopped.find((s) => s.sessionId === id)?.at : undefined;
  const atWindow = useWindowFocused();
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const announceInFront =
    settings.data?.settings.notifyEnabled === true && settings.data?.settings.notifyInFront === true;
  useEffect(() => {
    if (!id || rowAt === undefined || !atWindow) return;
    const dismiss = () =>
      void api
        .dismissNotification(id)
        .then((body) => queryClient.setQueryData(['notifications'], body))
        // Nothing to report: the row is a convenience, and the SSE that follows
        // any real change will put the list right anyway.
        .catch(() => undefined);
    const wait = announceInFront ? rowAt + TOAST_MS - Date.now() : 0;
    if (wait <= 0) {
      dismiss();
      return;
    }
    const timer = setTimeout(dismiss, wait);
    return () => clearTimeout(timer);
  }, [id, rowAt, atWindow, announceInFront, queryClient]);
  /**
   * And the same act, said to the list: reading a session is what the row's
   * unread count is measured from (`server/src/core/readMarks.ts`).
   *
   * The server takes the tally itself; this only says WHEN. It is said on every
   * growth rather than once on arrival, which is what keeps what you are
   * WATCHING land from piling up as unread — `['session', id]` is refetched
   * whenever the transcript grows, so this effect re-runs with it — and it is
   * sent only when the mark is actually behind, so a turn of thirty tool calls
   * costs one POST rather than a render's worth.
   *
   * **Gated on the same focus as the bell row above**, and the sentence there
   * applies word for word: a page is mounted whether or not anybody is in front
   * of it, so a session view behind an editor is a session nobody has read. The
   * moment the focus arrives, so does the mark.
   */
  const readMarks = useReadMarks();
  const tally = detail.data ? messageTally(detail.data.summary) : null;
  const marked = id ? readMarks.data?.marks[id] : undefined;
  useEffect(() => {
    if (!id || !atWindow || tally === null || marked === tally) return;
    void api
      .markSessionRead(id)
      .then((body) => queryClient.setQueryData(['readMarks'], body))
      // Nothing to report: the count is a convenience, and the SSE that follows
      // any real change puts every window right anyway.
      .catch(() => undefined);
  }, [id, atWindow, tally, marked, queryClient]);
  const chatEnabled = settings.data?.settings.chatEnabled ?? false;
  // Which of the two the app offers at the foot of a session. Meaningless while
  // `chatEnabled` is off, and never read there: nothing is drawn either way.
  const terminalMode = chatEnabled && settings.data?.settings.chatMode === 'terminal';
  /**
   * We were handed this session by `/new`, which had a terminal open and being
   * typed into. The panel below is a fresh mount of that same terminal, so the
   * focus has to be given back to it — nothing else on this page asks for it,
   * and a session opened to be read never does.
   *
   * Once: the next session shown by this page, or this one again after it, is
   * one being read.
   */
  const [handedOverId, setHandedOverId] = useState(handover.sessionId);
  const handedOver = handedOverId === id;
  useEffect(() => {
    handover.sessionId = null;
    if (!handedOver) setHandedOverId(null);
  }, [handedOver]);
  /**
   * Where the terminal ends, and whether it is over the conversation: then the
   * follow pill has nothing to follow, and the header stays on screen.
   */
  const [terminalLayout, setTerminalLayout] = useState({ full: false, open: false, height: 0, rightGap: 0 });
  // The terminal reports from a ResizeObserver, so this fires on every pixel of
  // a drag. Keep the previous object when nothing actually moved: otherwise the
  // whole page re-renders once per frame for a value that did not change.
  const onTerminalLayout = useCallback((next: typeof terminalLayout) => {
    setTerminalLayout((prev) =>
      prev.full === next.full && prev.open === next.open && prev.height === next.height && prev.rightGap === next.rightGap
        ? prev
        : next,
    );
  }, []);
  /**
   * Prompts sent from this page that the transcript has not caught up with.
   * `at` is when it was accepted, which is also when the turn really began —
   * the indicator counts from it while the server's own figure is in flight.
   */
  const [pending, setPending] = useState<PendingPrompt[]>([]);
  // The route is one for every session, and an echo is of the one it was sent to.
  useEffect(() => setPending([]), [id]);
  /** One of them began a turn, rather than waiting for the one in flight to end. */
  const echoing = pending.some((p) => !p.queued);
  /**
   * Shared with the Composer through the query key — one request, two readers.
   * The page needs it for the working indicator, because a `--print` process
   * writes no `status` into ~/.claude/sessions and so never shows up as busy
   * in /api/live, however long it works.
   */
  const chat = useQuery({
    queryKey: ['chat', id],
    queryFn: () => api.chatStatus(id),
    enabled: !!id && chatEnabled,
  });
  /**
   * The session this page draws — the transcript when there is one, and the
   * shape of a session about to be born when there is not.
   *
   * `draft` is the server saying "I know this id and it has no file yet", which
   * is exactly the window in which `GET /api/sessions/:id` 404s while a CLI of
   * ours runs in it ([draftSessionDetail]). Taken from the chat status rather
   * than from that 404, so the page comes up at once instead of after the retry
   * — and the real detail wins the moment it exists, with no navigation.
   */
  const draft = useMemo(
    () => (chat.data?.draft ? draftSessionDetail(id, chat.data.cwd) : null),
    [chat.data?.draft, chat.data?.cwd, id],
  );
  const session = detail.data ?? draft;
  /** Drawing a session that has no transcript yet: a few things must say less. */
  const isDraft = !detail.data && !!draft;
  const reading = useReadingPrefs();
  const { showThinking, expandTools, expandSegments } = reading;
  const view = useViewPrefs();

  const msg = searchParams.get('msg');
  const tool = searchParams.get(TOOL_PARAM);
  /**
   * One file of a branch review, open in the column.
   *
   * Read FIRST, and the precedence below is the rule "one column beside the
   * session, never two" (`COLUMN_PARAMS`) written down rather than trusted:
   * every opener already clears the others, and this is what keeps a link
   * somebody pasted with two of them from drawing two columns.
   */
  const revFileParam = searchParams.get(REV_FILE_PARAM);
  /** Read here rather than beside `fileRef`, because the drawer below defers to it. */
  const fileParam = revFileParam ? null : searchParams.get(FILE_PARAM);
  /** What the session changed in one file, by its absolute path. */
  const changedFile = revFileParam || fileParam ? null : searchParams.get(CHANGED_FILE_PARAM);
  const requestId = revFileParam || fileParam || changedFile ? null : searchParams.get(REQUEST_PARAM);
  const agentId = revFileParam || fileParam || changedFile || requestId ? null : searchParams.get('agent');
  /**
   * The subagent list, open from the URL rather than from state: the ⑂ badge in
   * the session list opens a session straight onto it, and the link can be
   * copied.
   */
  const agentsOpen = searchParams.get(AGENTS_PARAM) === '1';
  /**
   * Bumped on every jump asked for from the panel. The deep-link effect keys on
   * the anchor alone — deliberately, so a live session is not yanked back to it
   * every few seconds — which also means asking for the SAME anchor twice would
   * do nothing at all, and clicking a row again after scrolling away is exactly
   * that. It stays out of the URL: it is a gesture, not part of the link.
   */
  const [jumpNonce, setJumpNonce] = useState(0);
  /** The jumps of the conversation alone: `jumpNonce` counts a subagent's as well. */
  const [jumps, setJumps] = useState(0);
  // Memoised on the querystring so the identity is stable: the viewer's deep-link
  // effect must fire for the link, not for a re-render.
  const highlight = useMemo(() => parseHighlight(searchParams), [searchParams]);

  const navigate = useNavigate();
  const location = useLocation();
  /**
   * Puts one thing in the column, in the place of whatever is there.
   *
   * **On a phone the first one PUSHES.** It covers the window there, over a
   * panel that may be covering it already, and Back is how it is left. Written
   * onto the entry underneath, as a desktop's is, the parameter stayed in that
   * entry after the column had been closed: the next Back, meant for the panel,
   * opened it again. The same goes for any marker we may be standing on, at any
   * width: a marker is never written over. Whatever takes a column's place keeps
   * its entry, and so does anything else that rewrites the URL while it is open
   * (`columnEntry`).
   */
  const setColumn = useCallback(
    (params: Record<string, string | undefined>) =>
      setSearchParams(
        (prev) => {
          const sp = new URLSearchParams(prev);
          for (const p of COLUMN_PARAMS) sp.delete(p);
          for (const [p, value] of Object.entries(params)) if (value) sp.set(p, value);
          return sp;
        },
        !columnInUrl() &&
          (onMarker() || window.matchMedia(MOBILE_QUERY).matches)
          ? { state: { column: true, over: withoutColumn() } satisfies ColumnEntry }
          : { replace: true, state: columnEntry() },
      ),
    [setSearchParams],
  );
  /**
   * The same pop Back would do, where the entry is ours and the one under it is
   * still the page as it is. It may not be: beside the conversation, in a window
   * made wide, everything else goes on writing the URL while the column is open,
   * and popping would bring back a panel or a message already left. Then the
   * column is taken out of the URL where it stands. So is one that a link opened,
   * which has no entry of ours: Back leaves for wherever the link was.
   *
   * A marker on top is a layer the column does not cover, a terminal beside it.
   * It comes off first and goes back on after, by the same tap.
   *
   * Asked twice it closes once. The pop lands a moment later and the column is
   * drawn a moment longer than that, so a second tap on the ✕ is still a tap on
   * it — and one pop more is the panel underneath, or the session.
   */
  const popping = useRef(false);
  const closeColumn = useCallback(() => {
    if (popping.current || !columnInUrl()) return;
    popping.current = true;
    const page = withoutColumn();
    const write = () => {
      if (new URLSearchParams(window.location.search).toString() !== page) setSearchParams(page, { replace: true });
    };
    if (onMarker()) replaceUnderSheets(write, true);
    else if (columnEntry()?.over === page) void navigate(-1);
    else write();
  }, [navigate, setSearchParams]);

  const openAgent = useCallback(
    (aid: string, anchor?: { tool?: string; msg?: string }) => {
      setColumn({ agent: aid, [AGENT_TOOL_PARAM]: anchor?.tool, [AGENT_MSG_PARAM]: anchor?.msg });
      setJumpNonce((n) => n + 1);
    },
    [setColumn],
  );

  const toggleAgents = useCallback(() => {
    setSearchParams(
      (prev) => {
        const sp = new URLSearchParams(prev);
        if (sp.get(AGENTS_PARAM) === '1') sp.delete(AGENTS_PARAM);
        else sp.set(AGENTS_PARAM, '1');
        return sp;
      },
      { replace: true, state: columnEntry() },
    );
  }, [setSearchParams]);

  /**
   * Unconditionally, which a toggle cannot do: opening any other panel has to
   * take this one out of the URL, and asking a toggle to close something that
   * may already be closed would open it.
   */
  const closeAgents = useCallback(() => {
    setSearchParams(
      (prev) => {
        const sp = new URLSearchParams(prev);
        sp.delete(AGENTS_PARAM);
        return sp;
      },
      { replace: true, state: columnEntry() },
    );
  }, [setSearchParams]);

  /**
   * Jump to one anchor and drop the other: the two are read together and a
   * `?tool=` left over from the previous click would win over the `?msg=` just
   * asked for. The search marks go too — they belong to the search that put
   * them there, not to a jump made from the panel.
   *
   * **On a phone it also takes away what is covering the conversation.** A panel
   * and a column are sheets there, over the whole window: a jump that left them
   * up landed where nobody could see it, and the button read as broken.
   */
  const covering = useRef<{ close: () => void } | null>(null);
  const jumpTo = useCallback(
    (param: string, value: string, terms: string[] = []) => {
      const sheets = covering.current;
      const go = () => {
        setSearchParams(
          (prev) => {
            const sp = new URLSearchParams(prev);
            for (const p of [TOOL_PARAM, 'msg']) sp.delete(p);
            if (sheets) for (const p of [...COLUMN_PARAMS, AGENTS_PARAM]) sp.delete(p);
            sp.set(param, value);
            // Always rewritten, which is what makes the comment above true: the
            // words belong to the jump that asked for them, so a jump with none
            // clears a previous search's, and a jump WITH them arrives marked. It
            // is the same `?hl=` a search result carries — one mechanism, so a
            // panel's jump lands the way the search's does.
            setHighlightTerms(sp, terms);
            return sp;
          },
          { replace: true, state: columnEntry() },
        );
        setJumpNonce((n) => n + 1);
        setJumps((n) => n + 1);
      };
      if (!sheets) {
        go();
        return;
      }
      // Under the sheets, or Back from the message would go to a URL that opens
      // one of them again.
      replaceUnderSheets(go);
      sheets.close();
    },
    [setSearchParams],
  );

  /**
   * The file a link in the conversation opened. Parsed by the same function
   * that produced the parameter, so the URL is read by the code that wrote it.
   *
   * The file wins over an agent in `COLUMN_PARAMS`' order because it can be
   * opened from inside the other, so where both are set it is the later intent.
   *
   * What it costs is stated here because it was once a reason not to do it: a
   * path clicked inside a subagent's report closes the report, and the place you
   * had in it. The list is still open in the rail, so the way back is one press
   * — but it is a press, and the panel opens at the top.
   */
  const fileRef = useMemo(() => (fileParam ? parseFileRef(fileParam) : null), [fileParam]);

  /**
   * One file of the branch review, in the column. The base branch is NOT in
   * the URL: it is the panel's choice, and the panel works it out from the
   * repository and from the review already under way — a link carrying a stale
   * branch name would open on a comparison nobody asked for.
   */
  const openRevisionFile = useCallback((path: string) => setColumn({ [REV_FILE_PARAM]: path }), [setColumn]);
  /**
   * Going back and forth between a file and what was changed in it: which change
   * was being read, for the file to open at, and where that was, for the way
   * back. It belongs to the tabs alone. Opened from anywhere else, either of them
   * starts where it always does.
   */
  const [crossing, setCrossing] = useState<{ file: string; spot: ChangeSpot | null; from: StopPlace } | null>(null);
  const openChangedFile = useCallback(
    (path: string) => {
      setCrossing(null);
      setColumn({ [CHANGED_FILE_PARAM]: path });
    },
    [setColumn],
  );
  /** One request — from the Requests panel, or from the context pill of the reply it produced. */
  const openRequest = useCallback((rid: string) => setColumn({ [REQUEST_PARAM]: rid }), [setColumn]);

  const projectPath = session?.summary.projectPath ?? '';
  const fileRefs = useMemo<FileRefContextValue>(
    () => ({
      sessionId: id,
      projectPath,
      // Built from the route alone rather than from the current querystring: a
      // copied link should open that file in that session, not carry somebody
      // else's search marks along.
      hrefFor: (ref: FileRef) => `/session/${id}?${FILE_PARAM}=${encodeURIComponent(formatFileRef(ref))}`,
      openFile: (ref: FileRef) => {
        setCrossing(null);
        setColumn({ [FILE_PARAM]: formatFileRef(ref) });
      },
    }),
    [id, projectPath, setColumn],
  );
  /**
   * The file in the column, so a list can say which of its rows that is. Whole,
   * because every list holds whole paths and a link in an answer may not.
   */
  const openFilePath = fileRef
    ? normalisePath(fileRef.kind === 'absolute' ? fileRef.path : `${projectPath}/${fileRef.path}`)
    : null;
  /** What the session changed in it, which is the other tab of that column. */
  const openFileChange = useMemo(
    () => (openFilePath ? (session?.fileChanges.find((f) => normalisePath(f.path) === openFilePath) ?? null) : null),
    [openFilePath, session?.fileChanges],
  );
  const columnOpen = !!(revFileParam || fileRef || changedFile || requestId || agentId);

  /**
   * Ctrl+F, and it is on whatever else is open.
   *
   * It used to be off while a file or a subagent was up, because both were
   * layers laid OVER the conversation: searching what you cannot see, and
   * stepping the page under a panel, is worse than no bar at all. Beside it
   * instead, the conversation is right there — so the bar searches it, exactly
   * as it does with an inspector panel open. It still reads only this
   * transcript and not the drawer's (its `find` prop is already the right shape
   * to serve that list when it does).
   */
  const finder = useFindBar(session?.turns ?? EMPTY_TURNS, id, {
    showThinking,
    // Read once, on open, and never written back: `hl` belongs to the search
    // that produced it, and a find is a gesture rather than a location.
    seed: highlight,
  });

  /**
   * Which message the reader has clicked. It lives outside React entirely — see
   * `lib/selectedMessage.ts` — so this handler redraws the find bar and nothing
   * else, and the conversation is left alone.
   */
  /**
   * Which box the URL is asking to stand in, as the key a click produces — so
   * the two can be compared at all. `anchorOfKey` is the inverse and lives with
   * the prefixes; this is the only other place that needs to build one.
   *
   * A link may name any line of a merged answer, and a click always produces the
   * bubble's own uuid, so an alias is resolved to that first.
   */
  const msgBox = useMemo(() => {
    if (!msg) return null;
    for (const turn of session?.turns ?? EMPTY_TURNS)
      for (const item of turn.items) if (item.uuid === msg || item.aliasUuids.includes(msg)) return item.uuid;
    return msg;
  }, [msg, session?.turns]);
  const anchorKey = tool ? `tool:${tool}` : msgBox ? `msg:${msgBox}` : null;
  /**
   * Whether the remembered ring has been spent.
   *
   * It is an OPENING move: the conversation adopts the ring this tab was left on,
   * and from the first click onwards the reader has said where they are. Without
   * this, retiring the URL's anchor below would fall straight back to it and jump
   * to a message that was being read ten minutes ago.
   */
  const restoreSpent = useRef<string | null>(null);
  /**
   * A click both moves the ring and RETIRES the anchor that is no longer it.
   *
   * `?msg=` has two lives and only one of them should outlast a click. Followed
   * from a search, from Prompts or from Starred it is a link, and it belongs in
   * the address bar. Written by a jump inside the page — this panel's `↑ 2/4
   * mentions`, the subagents panel's `↓ the report` — it is a gesture, and one
   * that used to stay in the URL for ever: F5 landed back on that message however
   * long ago it had been left, `useRestoredSelection` stood down because a link
   * was present, and there was no way out but editing the address bar by hand.
   *
   * So the rule is that the anchor may not outlive the selection it made. A click
   * that lands somewhere else — another message, or the empty gutter, which is
   * what deselecting is — takes it out, along with the words it asked to mark.
   * Clicking the anchored box ITSELF changes nothing: it is still the place, and
   * the marks and the Ctrl+F seed still belong to that arrival.
   *
   * **A jump control is not a click on the box it sits in** — that box is the one
   * being left — so it is asked nothing at all (`isJumpControl`, which carries
   * what pressing one twice in a row used to cost).
   */
  const selectFromClick = useCallback(
    (e: React.MouseEvent) => {
      if (isJumpControl(e.target)) return;
      const key = focusKeyAt(e.target);
      selectMessage(key);
      restoreSpent.current = id;
      if (anchorKey === null || key === anchorKey) return;
      // The click has already been answered with a new URL — a path in this
      // message opened its file — and what follows would write over it from
      // parameters that have not heard of it. The next click retires the anchor.
      if (window.location.search !== location.search) return;
      setSearchParams(
        (prev) => {
          const sp = new URLSearchParams(prev);
          sp.delete('msg');
          sp.delete(TOOL_PARAM);
          setHighlightTerms(sp, []);
          return sp;
        },
        { replace: true, state: columnEntry() },
      );
    },
    [anchorKey, id, location.search, setSearchParams],
  );
  /**
   * The ring this tab was left on, adopted as the conversation opens — and
   * nobody at all for a conversation nothing was clicked in, which is what used
   * to happen always. F5 has to come back to the message that was being read,
   * still selected and still on screen; see `useRestoredSelection` for why that
   * is remembered outside the URL and why the message, rather than a scroll
   * offset, is what a reload can be trusted to find again.
   */
  const restoredKey = useRestoredSelection(id, !!msg || !!tool);
  const restored = anchorOfKey(restoredKey);
  /**
   * The two anchors, resolved in one place: the link first, then the remembered
   * ring. Everything downstream reads these rather than the parameters, because
   * a restored message is a request to stand somewhere exactly as `?msg=` is —
   * the jump travels the same road (it is the only one that unfolds its way in)
   * and the follow stands down for both.
   */
  const spent = restoreSpent.current === id;
  const anchorUuid = msg ?? (spent ? null : restored.uuid);
  const anchorTool = tool ?? (spent ? null : restored.toolUseId);

  /**
   * Drop an echoed prompt as soon as the real one arrives, matched on its text
   * — the transcript line has a uuid we never saw, so there is nothing else to
   * match on — and on being said once more than when it was sent, or a second
   * "go on" would be taken for the first. A failed turn clears the lot: the
   * process is gone and no line is coming, and an echo left on screen would
   * claim a message that never landed.
   */
  const turnsData = session?.turns;
  const chatState = chat.data?.state;
  useEffect(() => {
    if (pending.length === 0) return;
    if (chatState === 'error') {
      setPending([]);
      return;
    }
    if (!turnsData) return;
    const said = timesSaid(turnsData);
    setPending((prev) => {
      const arrived = new Map<string, number>();
      const next: PendingPrompt[] = [];
      for (const p of prev) {
        const text = saidAs(p.text);
        const before = arrived.get(text) ?? 0;
        if ((said.get(text) ?? 0) > p.seen + before) arrived.set(text, before + 1);
        else next.push(before > 0 ? { ...p, seen: p.seen + before } : p);
      }
      return next.length === prev.length ? prev : next;
    });
  }, [turnsData, chatState, pending.length]);
  /**
   * And once the CLI in the terminal has stopped without writing it down: a hook
   * can refuse a prompt, and one still queued can be taken back in the terminal.
   */
  const terminalStopped =
    terminalMode && live.data !== undefined && !live.data.some((l) => l.sessionId === id && !LIVE_STOPPED.includes(l.status));
  useEffect(() => {
    if (pending.length === 0 || !terminalStopped) return;
    const t = window.setInterval(() => {
      setPending((prev) => {
        const next = prev.filter((p) => Date.now() - p.at < ECHO_MS);
        return next.length === prev.length ? prev : next;
      });
    }, 1_000);
    return () => window.clearInterval(t);
  }, [pending.length, terminalStopped]);

  // Above the early returns (hooks are not optional) and above TurnList: the
  // header buttons need to know whether anything is left to fold or unfold.
  const fold = useFoldState(session?.turns ?? EMPTY_TURNS, showThinking, id);

  /**
   * The session's subagents joined to the calls and the reports they left in
   * the conversation — read by the list, by every notice panel and by every
   * Agent call, hence a context rather than three more props threaded down.
   */
  const subagentIndex = useMemo(
    () => buildSubagentIndex(session?.turns ?? EMPTY_TURNS, session?.subagents ?? EMPTY_AGENTS),
    [session],
  );
  /**
   * Every call this parse drew, which is what says a jump has somewhere to land,
   * and which of them announced a task. A walk of its own rather than the
   * subagent index's, because the notices that ask are mostly not agents' and
   * half of their sessions hold no subagent at all.
   */
  const toolCalls = useMemo(
    () => buildToolCallIndex(session?.turns ?? EMPTY_TURNS, session?.subagents ?? EMPTY_AGENTS),
    [session],
  );
  const subagentContext = useMemo<SubagentContextValue>(
    () => ({
      byId: subagentIndex.byId,
      byToolUse: subagentIndex.byToolUse,
      openAgent,
      goToCall: (toolUseId) => jumpTo(TOOL_PARAM, toolUseId),
      goToMessage: (uuid) => jumpTo('msg', uuid),
      hasCall: (toolUseId) => toolCalls.drawn.has(toolUseId),
      hasMessage: (uuid) => toolCalls.messages.has(uuid),
      callOf: (noticeUuid) => toolCalls.callOfNotice.get(noticeUuid) ?? null,
      answerTo: (toolUseId) => toolCalls.answerOfCall.get(toolUseId) ?? null,
    }),
    [subagentIndex, toolCalls, openAgent, jumpTo],
  );

  /**
   * The stars, for the toolbar inside every bubble. One query for the whole
   * corpus — it is a small list and the Starred page reads the same one, so
   * opening it afterwards costs nothing — filtered here to this session.
   *
   * A write invalidates `['stars']` and NOTHING else. `['session', id]` would
   * re-parse the transcript to redraw a glyph, and the server agrees: it emits
   * `stars-changed` rather than `session-updated`.
   */
  const stars = useQuery({ queryKey: ['stars'], queryFn: api.stars });
  const [starBusy, setStarBusy] = useState<string | null>(null);
  const starredUuids = useMemo(() => {
    const set = new Set<string>();
    for (const s of stars.data ?? []) if (s.sessionId === id) set.add(s.uuid);
    return set;
  }, [stars.data, id]);
  const messageLink = useCallback((uuid: string) => sessionUrl(id, { msg: uuid }), [id]);
  const agentMessageLink = useCallback(
    (uuid: string) => sessionUrl(id, { agent: agentId ?? '', [AGENT_MSG_PARAM]: uuid }),
    [id, agentId],
  );
  const starContext = useMemo<StarContextValue>(
    () => ({
      // The alias check is what makes this survive a re-parse: a star is stored
      // under the canonical uuid, and a merged answer answers to any of them.
      isStarred: (item: MessageItem) =>
        starredUuids.has(item.uuid) || item.aliasUuids.some((u) => starredUuids.has(u)),
      toggle: (item: MessageItem) => {
        const starred = starredUuids.has(item.uuid) || item.aliasUuids.some((u) => starredUuids.has(u));
        setStarBusy(item.uuid);
        void api
          .starMessage(id, item.uuid, !starred)
          .then(() => queryClient.invalidateQueries({ queryKey: ['stars'] }))
          .finally(() => setStarBusy(null));
      },
      busy: starBusy,
    }),
    [starredUuids, starBusy, id, queryClient],
  );

  /**
   * Everything the session handed over — deliveries, artifacts, plan files.
   * One calculation feeding both the header's count and the panel's rows, so the
   * button can never promise a number the panel does not draw.
   */
  const sessionFiles = useMemo(() => collectSessionFiles(session?.turns ?? EMPTY_TURNS), [session]);

  /**
   * And every path the answers merely NAMED. Three steps rather than one, because
   * this is the panel whose count is not a fact of the transcript:
   *
   * 1. the candidates, from the transcript alone — enough to know whether the
   *    button exists at all;
   * 2. the disk, asked ONCE and only after the panel is first opened, so a
   *    session nobody asks about costs nothing;
   * 3. the filter, which is where most of them go: a path in prose usually
   *    resolves to nothing, and what the other two panels already list is not
   *    news here.
   */
  const mentionCandidates = useMemo(
    () => collectMentionedFiles(session?.turns ?? EMPTY_TURNS),
    [session],
  );
  // Capped at what the endpoint accepts, and what is over the cap is REPORTED by
  // the panel rather than dropped in silence.
  const mentionRefs = useMemo(() => mentionCandidates.slice(0, MAX_STAT_PATHS).map((c) => c.ref), [mentionCandidates]);
  /**
   * Asked as soon as the session is read, and not on the first press.
   *
   * It was lazy, so that a reader who never looks at the panel paid nothing — and
   * the price of that was a button reading `Mentioned` with no number until it had
   * been opened once, which is the one thing in that row that could not say what
   * it held. The count cannot be computed without this: which candidates are
   * FOLDERS and which two spellings are one file are both answers only the disk
   * has.
   *
   * What it costs is one local POST per session view, and only where the answers
   * named a path at all: a `stat` per distinct path, tens of microseconds each,
   * against a page that already makes half a dozen requests. Nothing waits for it
   * — a slow path (a UNC share that is not answering) means a late number, never a
   * late page.
   */
  const mentionStats = useQuery({
    queryKey: ['fileStats', id, mentionRefs],
    queryFn: () => api.fileStats(id, mentionRefs),
    enabled: mentionRefs.length > 0,
    staleTime: 30_000,
  });
  /**
   * And what is in the session's temp scratchpad, which is the one panel here
   * that asks the disk a question the transcript never raised.
   *
   * Eager for the reason the mention stats are: the rail decides whether the
   * item exists at all from the count, so a lazy walk would leave one button in
   * that strip unable to say what it holds — or, worse, absent until pressed.
   * Nothing waits for it, so a slow folder means a late item and never a late
   * page.
   */
  const scratchpad = useQuery({
    queryKey: ['scratchpad', id],
    queryFn: () => api.scratchpad(id),
    staleTime: 30_000,
  });
  /**
   * The plans, off the turns the page already holds — no request, because the
   * text is in `['session', id]` for the conversation to draw.
   */
  const plans = useMemo(() => (session ? collectPlans(session.turns) : []), [session]);
  /**
   * The remarks left on them. Eager for the `mentioned` panel's reason: the
   * number belongs on the rail button before anything is opened, and a stack
   * left unfinished is precisely what a reader needs telling about.
   */
  const planReviews = useQuery({
    queryKey: ['planReviews', id],
    queryFn: () => api.planReviews(id),
    enabled: plans.length > 0,
    staleTime: 30_000,
  });
  const planComments = (planReviews.data ?? []).reduce((n, r) => n + r.comments.length, 0);
  /**
   * Remarks that have NOT left yet — what the rail button counts.
   *
   * Every remark ever written was the first thing it counted, which made the
   * number a running total: a plan refused three weeks ago went on adding its
   * two for ever, and a button that always says something stops meaning
   * anything. A stack that has been sent is finished business; the badge is for
   * what is still in your hands.
   */
  const planUnsent = (planReviews.data ?? []).reduce((n, r) => n + (r.sentAt ? 0 : r.comments.length), 0);
  /**
   * The plan Claude has not submitted yet. Asked for here rather than inside
   * the panel because whether the panel EXISTS depends on it: a session that is
   * still planning has no `ExitPlanMode` line anywhere, and the file on disk is
   * the only thing that says it is writing one. Same query key the panel reads,
   * so the two share one request.
   */
  /**
   * The plan file, asked for HERE rather than only inside the panel, because
   * whether the panel exists at all depends on it — and polled while the CLI is
   * alive for the same reason.
   *
   * A terminal writes this file and then blocks on its own dialog without
   * persisting the `ExitPlanMode` line, so at the one moment the panel is
   * wanted the transcript says nothing and the only news comes from the disk.
   * Asking once on mount is how the rail button failed to appear at all: the
   * page had been open since before there was a plan.
   */
  const planFile = useQuery({
    queryKey: ['planFile', id],
    queryFn: () => api.planFile(id),
    staleTime: 5_000,
    refetchInterval: live.data?.some((l) => l.sessionId === id) ? 5_000 : false,
  });
  /**
   * Whether the panel exists at all. The remarks count too, and not as a
   * nicety: a stack whose plan has gone — commented on while Claude was
   * rewriting it — is still somebody's writing, and without this there would be
   * no door left to read it through, let alone discard it.
   */
  const planCount = plans.length + (planFile.data?.plan?.trim() ? 1 : 0) + (planComments > 0 ? 1 : 0);
  /**
   * The project's own folder, read here rather than inside the Files panel
   * because whether that panel EXISTS depends on the answer — the scratchpad's
   * reason exactly, and one cheap `readdir` per session view.
   *
   * It is a real question with a real NO: a project can be moved or deleted,
   * and a session whose transcript never recorded a cwd has no path at all —
   * `projectPath` falls back to the encoded directory name, which is a folder
   * nowhere. The same query key the tree's own root uses, so the two share one
   * request.
   */
  const filesRoot = useQuery({
    queryKey: ['fileTree', id, ''],
    queryFn: () => api.fileTree(id, ''),
    staleTime: 30_000,
  });
  /**
   * The remarks left on files of it. Eager for the plan stack's reason: the
   * number belongs on the rail button before anything is opened, and a basket
   * left uncopied is precisely what a reader needs telling about.
   */
  const fileReview = useQuery({
    queryKey: ['fileReview', id],
    queryFn: () => api.fileReview(id),
    staleTime: 30_000,
  });
  const fileComments = fileReview.data?.comments.length ?? 0;
  /** What has NOT left yet — the badge's rule, as with the plans. */
  const fileUnsent = fileReview.data?.copiedAt ? 0 : fileComments;
  /**
   * Which branch the review is against — held HERE because two things need to
   * agree about it: the panel, which chooses it, and the column beside the
   * session, which draws one file of that comparison. It deliberately stays
   * out of the URL; see `REV_FILE_PARAM`.
   *
   * `null` until the panel has worked one out, which it does from the
   * repository and from the review already under way.
   */
  const [revisionBase, setRevisionBase] = useState<string | null>(null);
  /**
   * Whether that folder is a git repository, and the remarks left on branch
   * comparisons of it. Asked here for the rail's reason — whether the panel
   * exists at all.
   *
   * **The CHEAP question, and that matters.** The panel's own `revisionInfo`
   * lists every branch and, when there is no review to resume, runs one
   * `git merge-base` per branch: on this repository, thirty-odd process
   * spawns. Asking that here would mean every session view of a repository
   * paid for a panel most readers never open — so the rail asks only "is there
   * a branch here", which is two spawns, and the rest happens when the panel
   * is mounted.
   */
  const revisionRepo = useQuery({
    queryKey: ['revisionRepo', id],
    queryFn: () => api.revisionIsRepo(id),
    staleTime: 30_000,
  });
  const revisionReviews = useQuery({
    queryKey: ['revisionReviews', id],
    queryFn: () => api.revisionReviews(id),
    staleTime: 30_000,
  });
  const revisionComments = (revisionReviews.data ?? []).reduce((n, r) => n + r.comments.length, 0);
  const revisionUnsent = (revisionReviews.data ?? []).reduce(
    (n, r) => n + (r.copiedAt ? 0 : r.comments.length),
    0,
  );
  /**
   * What the other two panels hold — absolute and normalised, one lookup each.
   *
   * For a CHIP on the row and not to hide it. Dropping a mention because another
   * panel knew the file took the most obvious mentions of a session with it: the
   * files an answer keeps pointing at are usually the ones it also worked on.
   */
  const changedPaths = useMemo(
    () => new Set((session?.fileChanges ?? []).map((fc) => normalisePath(fc.path))),
    [session],
  );
  const sentPaths = useMemo(
    () => new Set([...sessionFiles.sent, ...sessionFiles.artifacts, ...sessionFiles.plans].map((r) => r.key)),
    [sessionFiles],
  );
  const mentioned = useMemo(
    () =>
      mentionStats.data
        ? filterMentions(
            mentionCandidates.slice(0, MAX_STAT_PATHS),
            mentionStats.data.files,
            changedPaths,
            sentPaths,
            mentionCandidates.length - mentionRefs.length,
          )
        : null,
    [mentionStats.data, mentionCandidates, mentionRefs.length, changedPaths, sentPaths],
  );

  /**
   * A phone, where the three columns become one and everything that opened
   * BESIDE the conversation opens OVER it instead. Read here rather than in the
   * pieces because it decides the shape of the whole page: the layout arithmetic
   * (`useSideLayout`), where the rail is drawn, and what closes a panel.
   */
  const mobile = useIsMobile();
  /**
   * The session header steps aside while you read downwards.
   *
   * A negative margin rather than a transform or a `fixed` bar: the header is a
   * row of the same flex column the conversation is in, so pulling it up gives
   * the conversation the pixels instead of letting it slide under something.
   * The pane above it already clips ([overflow-hidden]), so there is nothing to
   * hide it with. Its height is measured rather than assumed — it is one row or
   * five, depending on `more`.
   *
   * A callback ref and not a ref object, for the reason `useFollowBottom` gives
   * about its own three: this page renders a loading state first, so the element
   * appears a render after the effects are armed — a ref object filled in
   * silently leaves an observer that never observed anything, and a header
   * height of 0, which is a fold that folds nothing.
   */
  const [headerBox, setHeaderBox] = useState<HTMLDivElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  useEffect(() => {
    if (!headerBox) return;
    const ro = new ResizeObserver(() => setHeaderHeight(headerBox.offsetHeight));
    ro.observe(headerBox);
    setHeaderHeight(headerBox.offsetHeight);
    return () => ro.disconnect();
  }, [headerBox]);
  const headerFold = useHideOnScroll(mobile);
  /**
   * A different conversation starts at the top, and the top is where the header
   * always shows. The page is NOT remounted between sessions — a notification
   * tapped from inside one reuses it — so a fold left over from the session
   * before would arrive folded over a conversation scrolled to 0, with the
   * strip below it standing empty because there is nothing above to fill it.
   */
  const terminalNeedsRoom = useTerminalNeedsRoom();
  const revealHeader = headerFold.reveal;
  useEffect(() => {
    revealHeader();
  }, [id, revealHeader]);
  /**
   * The on-screen keyboard is up, which on a phone leaves about 90px of
   * conversation between the header and the composer. The follow pill is lifted
   * by the composer's height and would be standing in the header; and somebody
   * typing a prompt is not somebody deciding whether to follow the end. So it
   * goes, and comes back when the keyboard does.
   */
  const typing = useIsTyping();
  /** The header, folded away: read past, on a phone, or in the way of a terminal. */
  const headerAway = terminalLayout.full ? terminalNeedsRoom : mobile && headerFold.hidden;
  /** Changes whenever the page goes to something in the conversation ([useGiveWay]). */
  const lookingAt = `${msg ?? ''} ${tool ?? ''} ${String(jumps)} ${String(finder.asked)}`;

  /** Written by CLI 2.1.303 or later: its replies know the request they answered. */
  const hasRequests = useMemo(
    () => !!session?.turns.some((t) => t.items.some((i) => i.request !== null)),
    [session?.turns],
  );

  const shells = useShells(id);

  /**
   * Which panel is open beside the conversation. Declared here because the
   * counts it needs are the last of them to be worked out, and read by the
   * Escape unwind just below.
   */
  const inspector = useInspector({
    shellCount: shells.shells.length,
    planCount,
    planUnsent,
    projectFolder: filesRoot.data ? filesRoot.data.exists && filesRoot.data.isDirectory : null,
    fileComments,
    fileUnsent,
    isRepo: revisionRepo.data ? revisionRepo.data.isRepo : null,
    revisionComments,
    revisionUnsent,
    changed: session?.fileChanges.length ?? 0,
    sent: sessionFiles.total,
    mentionCandidates: mentionCandidates.length,
    mentionCount: mentioned ? mentioned.rows.length : null,
    scratchpadCount: scratchpad.data?.entries.length ?? 0,
    agentCount: session?.subagents.length ?? 0,
    mcp: session?.mcp ?? null,
    hasLoadedContext: session?.hasLoadedContext ?? false,
    hasRequests,
    hasLineage: !!session && (session.ancestry.forkedFrom !== null || session.ancestry.descendants.length > 0),
    agents: { open: agentsOpen, toggle: toggleAgents, close: closeAgents },
  });

  // Through a ref, so the context never changes under a memoised `TurnList`:
  // `inspector` is a new object whenever a count in the rail moves.
  const showPanel = useRef(inspector.show);
  showPanel.current = inspector.show;
  // A link to one file of a review, or a reload of it: the base is the panel's to
  // work out, so without the panel the column could only ask for one. Asked of
  // how the page was arrived at, and not again when that changes.
  useEffect(() => {
    if (revFileParam && revisionBase === null) showPanel.current('revision');
  }, [id]);
  const openShell = shells.open;
  const runCode = useCallback<RunCode>(
    (block) => {
      showPanel.current('shells');
      openShell(block);
    },
    [openShell],
  );

  /**
   * The column that opens beside the session — a subagent's transcript, or the
   * file a link pointed at. ONE width for both, because there is one slot: the
   * reader sets a split, and swapping what is in the column is not a reason to
   * change it.
   *
   * Held HERE and not inside the panels for the same reason it survives the
   * swap: the file viewer is keyed on the reference, so it remounts on every new
   * file, and a width in its own state would go back to the default each time a
   * second path was clicked.
   */
  const column = useColumnWidth();
  /**
   * And how wide each thing beside the conversation is actually drawn. The
   * inspector goes in with the column: fitting only the column would let an
   * inspector dragged wide keep the room it was about to give up.
   */
  const sideLayout = useSideLayout({
    mobile,
    inspector: inspector.open === null ? null : inspector.width,
    column: columnOpen ? column.width : null,
    // Whichever seam is under the hand wins, and the other gives way to its
    // floor — the pane you are dragging is the one you mean. At rest it is the
    // column's, which is the thing just opened to be looked at.
    priority: inspector.dragging ? 'inspector' : 'column',
  });
  /** One binding for the one seam, whichever of the two panels is in the slot. */
  const startColumnResize = useCallback(
    (e: React.PointerEvent) => column.startResize(e, sideLayout.maxColumn),
    [column, sideLayout.maxColumn],
  );

  // The subagent list is closed by its parameter going, which the jump does
  // itself: closing it here as well would write the URL twice in one gesture.
  const closeInspector = inspector.close;
  const agentListOpen = inspector.open === 'agents';
  covering.current =
    mobile && (columnOpen || inspector.open !== null)
      ? { close: () => (agentListOpen ? undefined : closeInspector()) }
      : null;

  /**
   * Android's Back, on the things Escape unwinds.
   *
   * One registration each rather than one chain, because on a phone these are
   * sheets stacked over the conversation and Back means "close the one on top"
   * — which is the last one OPENED, not a fixed priority. The stack that makes
   * that work lives in `useBackDismiss`; all this does is say which layers are
   * up. Every one of them is a no-op on a desktop, where these are columns and
   * Escape is the way out.
   */
  // Whatever closing it did has landed.
  useEffect(() => {
    popping.current = false;
  }, [location.key]);
  useRouteLayer(columnOpen && !!(location.state as Partial<ColumnEntry> | null)?.column);
  // Under the column, both of them, on the phone this is about.
  useBackDismiss(inspector.open !== null, inspector.close, false, columnOpen);
  useBackDismiss(finder.isOpen, finder.close, false, columnOpen);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
      // Escape inside an embedded terminal is the CLI's — it closes ITS menus.
      // (The textarea check above already covers where xterm usually puts the
      // focus; this is the one that stays true when it moves.)
      if (isFromTerminal(e.target)) return;
      // Outermost first: the column beside the session, then the rail's panel
      // inside it, then the page. A column closes before the panel it was opened
      // from.
      //
      // The inspector is one branch for every panel, which is what makes this
      // list honest: only the subagent list was ever in it, because putting one
      // file panel in and not the other would have been worse than neither.
      //
      // The find bar comes last before going back, and it is the one thing here
      // that is not a pane: it belongs to the conversation's own column and
      // closing it closes nothing you are looking at. Its own input handles
      // Escape and stops it there, so this branch is for an Escape pressed while
      // reading, with the bar still open behind you.
      if (columnOpen) closeColumn();
      else if (inspector.open !== null) inspector.close();
      else if (finder.isOpen) finder.close();
      // Over a terminal that fills the page it is one keystroke away from being
      // the CLI's, where it cancels a turn: it must not leave the session.
      else if (!terminalLayout.full) navigate(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    columnOpen,
    closeColumn,
    inspector,
    finder.isOpen,
    finder.close,
    terminalLayout.full,
    navigate,
  ]);

  const { messageCount, thinkingCount, toolCount, compactionCount } = useMemo(() => {
    const items = (session?.turns ?? []).flatMap((t) => t.items);
    const blocks = items.flatMap((i) => i.blocks);
    return {
      // What the follow pill's badge counts: messages, the unit the header
      // already counts as prompts and responses. Not blocks — a turn's thirty
      // tool calls are one message doing thirty things — and not turns either,
      // which would sit at 1 through a whole answer arriving. A message whose
      // blocks are all tool calls draws a run rather than a bubble, so the badge
      // can read one ahead of the bubbles you can point at: something did arrive
      // below, which is all the badge claims.
      messageCount: items.length,
      thinkingCount: blocks.filter((b) => b.kind === 'thinking').length,
      toolCount: blocks.filter((b) => b.kind === 'tool').length,
      compactionCount: blocks.filter((b) => b.kind === 'compact').length,
    };
  }, [session]);

  /**
   * A turn we started gets a LiveInfo of its own rather than a second
   * indicator: `WorkingIndicator` already knows how to draw "working since",
   * and all it needs is when the turn began.
   *
   * It has to come FIRST, not as a fallback. Our own process registers itself
   * in ~/.claude/sessions like any other, but with no `status` field — so
   * /api/live answers `status: "unknown"` for this very session, and letting
   * that win meant the indicator never appeared at all while the composer was
   * working (the browser check missed it: it caught the seconds before the
   * watcher had picked the file up).
   *
   * Above the early returns, and memoised, because the two nodes below are
   * props of a memoised `TurnList`: rebuilt on every render they would defeat
   * the comparison and redraw the whole conversation for anything at all.
   */
  const liveInfo = useMemo<LiveInfo | null>(() => {
    // A question of OURS is on screen. It has to be asked before the busy
    // branch: the SDK keeps the turn open while a question stands, so
    // `turnStartedAt` is still set and reading it first would spin the foot at
    // a person — the one lie the indicator refuses to tell. The clock is the
    // question's own `askedAt`, which is exactly the flip a CLI would write.
    const question = chat.data?.state === 'asking' ? (chat.data.question ?? null) : null;
    // The turn our question interrupted is still open, and its start is the
    // composer's own stamp — the badge's turn clock must not restart on it.
    const turnStarted = chat.data?.turnStartedAt != null ? Date.parse(chat.data.turnStartedAt) : NaN;
    if (question) {
      const askedAt = Date.parse(question.askedAt);
      return {
        pid: 0,
        status: 'waiting',
        waitingFor: askingFor(question.toolName),
        name: null,
        startedAt: null,
        updatedAt: null,
        statusUpdatedAt: Number.isNaN(askedAt) ? null : askedAt,
        busySince: Number.isNaN(turnStarted) ? null : turnStarted,
      };
    }
    const own = live.data?.find((l) => l.sessionId === id) ?? null;
    // A terminal says how it is, and a prompt sent while it worked began nothing.
    if (chat.data?.turnStartedAt == null && (isWorking(own) || isWaiting(own))) return own;
    // The server's figure when it has arrived, and until then the moment the
    // prompt was accepted. Waiting for the round trip left the indicator dark
    // for about a second after the click, which on a short turn is most of it —
    // the prompt was already on screen with nothing to say it was being worked on.
    const busySince =
      chat.data?.turnStartedAt != null ? Date.parse(chat.data.turnStartedAt) : (pending[0]?.at ?? null);
    if (busySince !== null) {
      return {
        pid: 0,
        status: 'busy',
        waitingFor: null,
        name: null,
        startedAt: null,
        updatedAt: null,
        statusUpdatedAt: busySince,
        busySince,
      };
    }
    return own;
    // The question's two SCALARS, not the object: its identity changes on every
    // refetch of the status, and this memo feeds a memoised TurnList — an object
    // dep would redraw the whole conversation for a payload that said nothing new.
  }, [chat.data?.state, chat.data?.question?.askedAt, chat.data?.question?.toolName, chat.data?.turnStartedAt, pending, live.data, id]);

  /**
   * The two clocks the indicator shows beside the turn's own. Read off the
   * conversation rather than off `/api/live`, which knows when the turn started
   * and nothing about what has happened inside it — and memoised on the parse,
   * so a re-render that changed no message leaves the indicator's props alone.
   */
  const activity = useMemo(() => turnActivity(session?.turns ?? EMPTY_TURNS), [session]);

  /**
   * The clock the running-agent rule is read against, and it has to tick: an
   * agent is called running partly because it wrote recently
   * (`AGENT_SILENCE_MS`), so the row must be able to go away on its own. Nothing
   * else would take it away — an agent that stops writing without reporting back
   * sends no event, and an idle session may never be asked about again.
   *
   * Only while there is something to wait on, and coarse: a quarter of a minute
   * either way on a fifteen-minute grace is nobody's news.
   */
  const [now, setNow] = useState(() => Date.now());
  const sessionAlive = liveInfo !== null;
  /** What this conversation has seen no end of; `runningTasks`, below, asks the live process about each. */
  const openTasks = session?.openTasks ?? NO_OPEN_TASKS;
  /**
   * What the CLI is doing, for the Plan panel — and the only thing that tells a
   * plan being WRITTEN from one being put in front of you.
   *
   * There is nothing finer available: `waitingFor` is the CLI's own word and
   * reads `"permission prompt"` for every dialog it has no name for, plan
   * approval included. In plan mode there is little else it can be asking about
   * — the plan file is the only thing Claude may edit — and the cost of being
   * wrong is offering to comment on a plan a moment early.
   */
  const liveStatus: 'busy' | 'waiting' | null =
    liveInfo?.status === LIVE_BUSY ? 'busy' : liveInfo?.status === LIVE_WAITING ? 'waiting' : null;
  /**
   * Whether the stack can be SENT rather than copied, which needs a question
   * this app is actually holding open — only ever the composer.
   */
  const canSendPlan =
    chat.data?.state === 'asking' && chat.data.question?.toolName === 'ExitPlanMode' && !chat.data.blockedReason;
  // Only where an answer could still change: an agent that has already reported
  // back is settled, and a session with nothing outstanding needs no clock at all.
  // A task needs one only while it can still time out — a Monitor whose expiry
  // is ahead, which the CLI announces with no status; every other end of a task
  // arrives as a re-parse or a `live-changed`, and both re-render this page anyway.
  const mayHaveRunning =
    sessionAlive &&
    (subagentIndex.rows.some((r) => r.call !== null && r.reports.length === 0) ||
      openTasks.some((t) => t.expiresAt !== null && t.expiresAt > now));
  useEffect(() => {
    if (!mayHaveRunning) return;
    // `now` stood still while nothing needed it, so it starts from the present.
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), RUNNING_TICK_MS);
    return () => clearInterval(timer);
  }, [mayHaveRunning]);

  /**
   * Which agents are still out there, and since when. Decided here because this
   * is where both halves are: whether the session's process is alive at all
   * (`['live']`, and nowhere else) and the reports the agents filed into this
   * conversation. `subagentStatus` is the rule and the limits it will not step
   * over.
   */
  const running = useMemo(
    () => runningAgents(subagentIndex.rows, { sessionAlive, now }),
    [subagentIndex, sessionAlive, now],
  );
  // Off the same list rather than asked again, so the drawer and the count can
  // never disagree — and so a tick that changes nothing changes no prop.
  const agentRunning = agentId !== null && running.ids.split(',').includes(agentId);
  /** And which of the background tasks are still running: `runningTasks` is the rule. */
  const tasks = useMemo(() => runningTasks(openTasks, { info: liveInfo, now }), [openTasks, liveInfo, now]);
  /**
   * Everything the session has out there besides the turn, for the working row
   * to count. Keyed on what it SAYS rather than on the objects, which are both
   * rebuilt on every tick of the clock: this feeds the memoised `TurnList`, and a
   * tick that changes nothing must change no prop.
   */
  const outstandingKey = [running.ids, tasks.ids, ...running.labels, ...tasks.labels].join('\n');
  const outstanding = useMemo<Outstanding | null>(
    () =>
      running.count + tasks.count > 0
        ? { agents: running.count, tasks: tasks.count, agentLabels: running.labels, taskLabels: tasks.labels }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [outstandingKey],
  );
  /** Since when, for the foot's one clock once the turn is over: the first of them all to go out. */
  const outstandingSince =
    running.since !== null && tasks.since !== null ? Math.min(running.since, tasks.since) : (running.since ?? tasks.since);
  /**
   * The same counts as a sentence, for the follow pill's hover once the turn is
   * over: the pill is what is left on screen when the reader scrolls away from
   * the row that draws them.
   */
  const outstandingWhat = outstandingSentence(outstanding);

  /**
   * The column's real width, which is the limit OR the window when the window is
   * the smaller of the two. What does arithmetic with it is whatever the FOOT
   * puts in the follow pill's corner — the composer (its action row and its
   * blocked bar) or the terminal's start bar — so it is written once here rather
   * than at each of them.
   *
   * The working row does the same arithmetic, but only while the pill stands in
   * its band rather than over the foot: `pillRoom`, below.
   */
  // `--conv-box` and not `100vw`: the conversation is centred in what the rail
  // and the open panel leave behind, and everything that measures the column has
  // to be told in the same words. It falls back to the viewport, so a thread
  // drawn outside that subtree is unaffected.
  const columnWidth = view.width === WIDTH_FULL ? 'var(--conv-box, 100vw)' : `min(${view.width}px, var(--conv-box, 100vw))`;

  /**
   * Hung off the last turn's rail rather than after the list: an answer being
   * written belongs where the answers are. Passed only while it has something to
   * draw, and never while a prompt is still waiting for the transcript — the
   * indicator belongs under THAT instead, as the exchange being answered.
   */
  const workingFooter = useMemo(
    () =>
      !echoing && isWorking(liveInfo) ? (
        <WorkingIndicator since={flipOf(liveInfo)} activity={activity} outstanding={outstanding} />
      ) : /**
       * A dialog is on screen — a permission, a question, a plan to approve —
       * and the turn is blocked on the reader. The same row in its waiting
       * mode, in the same place: the ring rests into the amber pulse, the
       * cause is written out, and the clock beside `total` is how long the
       * dialog has been standing: `flipOf`, normally the busy→waiting flip.
       * What else re-stamps it is in AI_TRANSCRIPTS.md.
       */
      !echoing && isWaiting(liveInfo) ? (
        <WorkingIndicator
          since={flipOf(liveInfo)}
          activity={activity}
          waitingFor={liveInfo?.waitingFor ?? null}
          outstanding={outstanding}
        />
      ) : /**
       * The turn is over and something it sent out is not, which is a state the
       * foot of the conversation said nothing about: an agent is launched
       * asynchronously, the turn ENDS while it works, and the report is what
       * wakes the session up again — so the last thing on screen was a finished
       * answer while three agents were still going. A background task is the
       * same shape — its notification is what wakes the session — so the two
       * are counted together.
       *
       * The row's off-turn mode: `Claude is working` would be false here — Claude
       * is idle, and what it sent out is not. (Only a CLI that SAYS it stopped
       * is called idle; one that writes no status may be mid-turn.) One clock
       * only — since the first of them was sent out — because what has landed
       * inside their transcripts is in THEIR drawers, and `activity` describes
       * the parent's last turn, which is precisely the turn that already ended.
       */
      !echoing && outstanding !== null ? (
        <WorkingIndicator
          offTurn={LIVE_STOPPED.includes(liveInfo?.status ?? '') ? 'idle' : 'unknown'}
          since={outstandingSince}
          outstanding={outstanding}
        />
      ) : undefined,
    [echoing, liveInfo, activity, outstanding, outstandingSince],
  );
  /**
   * The follow-the-end pill. Keyed on the session id, so opening another one
   * starts unfollowed — unless something is being written into it: a live or
   * busy session opens at its end, following, which is what it was opened for.
   *
   * An anchor says otherwise and wins — the link's, or the ring a reload
   * restored. `?msg=` / `?tool=` is a request to stand somewhere in particular,
   * and the two would fight over the scroll for as long as the turn lasted.
   */
  const follow = useFollowBottom(id, {
    autoFollow: liveInfo !== null && !anchorUuid && !anchorTool,
    messageCount,
  });

  /**
   * Where the follow pill goes when a terminal is open.
   *
   * Beside it whenever there is room — that corner is where the pill has always
   * lived, and at the ordinary column width the gutter beside the panel is two
   * hundred pixels of nothing. It only climbs above the panel when the column
   * has grown enough to leave it nowhere to stand, which in practice means the
   * `Full` width. Measured, never assumed: `rightGap` is the real distance from
   * the panel's right edge to the scroller's. With no terminal too, whose place
   * the input and the bar that starts one fill just the same.
   */
  const pillLift = mobile
    ? // On a phone there is no gutter to float in: the conversation is the whole
      // window, so the pill sits ON the stuck box rather than in its corner.
      // Which is also what frees the composer's action row from reserving 120px
      // of a 360px screen for a pill that is no longer over it.
      follow.footerHeight
    : terminalMode && !terminalLayout.full && terminalLayout.rightGap < PILL_CORNER_PX
      ? terminalLayout.height
      : 0;
  /**
   * What the last thing in the conversation gives up on its right, so the pill
   * never stands on it (`--pill-room`, read by the working row).
   *
   * Only when the pill is in that band: lifted above what is stuck to the foot,
   * or with nothing stuck there at all. Otherwise it is over the foot, lower
   * down. Then the same arithmetic the foot does: the pill's corner, less the
   * gutter the column leaves beside itself — none of it at the ordinary width,
   * all of it on a phone, whose column is the window whatever width is saved.
   * Divided by the zoom because it is spent INSIDE the zoomed box, and the pill
   * is outside it.
   */
  const pillRoom =
    pillLift > 0 || follow.footerHeight === 0
      ? `max(0px, calc((${String(PILL_CORNER_PX)}px - var(--conv-box, 100vw) / 2 + ${mobile ? 'var(--conv-box, 100vw)' : columnWidth} / 2) / ${String(view.zoom / 100)}))`
      : '0px';
  /** Inside the list, so an echoed prompt is spaced like the turn it is about to become. */
  const pendingTurns = useMemo(
    () =>
      pending.map((p, i) => (
        <PendingTurn key={`${p.at}:${i}`} text={p.text} queued={p.queued}>
          {/* `activity` too, and it draws nothing here on purpose: while the echo
              stands, the last turn in the transcript is the PREVIOUS one, whose
              messages are all older than this turn's start and are filtered out
              by exactly the test that keeps the figures inside their own turn. */}
          {i === pending.length - 1 && !p.queued && isWorking(liveInfo) ? (
            <WorkingIndicator since={flipOf(liveInfo)} activity={activity} />
          ) : null}
        </PendingTurn>
      )),
    [pending, liveInfo, activity],
  );

  const sentFromHere = (text: string): void => {
    if (!follow.following) follow.toggle();
    // A command and a shell line are not written down as what was sent.
    if (/^[/!]/.test(text)) return;
    setPending((prev) => [
      ...prev,
      {
        text,
        at: Date.now(),
        queued: isWorking(liveInfo) || isWaiting(liveInfo),
        seen: timesSaid(session?.turns ?? EMPTY_TURNS).get(saidAs(text)) ?? 0,
      },
    ]);
  };

  if (!session && (detail.isLoading || chat.isLoading)) {
    return <div className="p-8 text-[var(--text-dim)]">Parsing conversation…</div>;
  }
  // Only now is it really missing: no transcript AND no reservation behind it.
  if (!session) {
    return <div className="p-8 text-red-400">Failed to load session: {String(detail.error ?? 'not found')}</div>;
  }

  const color =
    projects.data?.find((p) => p.key === session.summary.projectKey)?.color ?? FALLBACK_COLOR;
  /**
   * How this session was last answered — the composer's starting point. Read
   * from the end backwards, because that is the state the conversation is
   * actually in; the model at the top may be several changes old.
   */
  const lastAnswer = (() => {
    const turns = session.turns;
    for (let t = turns.length - 1; t >= 0; t--) {
      const items = turns[t].items;
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i];
        if (item.role === 'assistant' && item.model) return { model: item.model, effort: item.effort };
      }
    }
    return null;
  })();
  /**
   * And the mode it was last in — same rule, same reason. Only `user` lines
   * carry it, and only `plan` is worth restoring: every other value means the
   * ordinary way of sending, which is what the composer opens on anyway. It is
   * NOT widened to a mode the picker cannot represent, so a session Claude Code
   * left in `acceptEdits` opens in `auto` rather than claiming otherwise.
   */
  const lastMode: ChatPermissionMode | null = (() => {
    const turns = session.turns;
    for (let t = turns.length - 1; t >= 0; t--) {
      const items = turns[t].items;
      for (let i = items.length - 1; i >= 0; i--) {
        const mode = items[i].permissionMode;
        if (mode) return mode === 'plan' ? 'plan' : 'auto';
      }
    }
    return null;
  })();

  /** How much of the window the conversation does NOT get: the rail, every open column, every seam. */
  const convGutter = sideLayout.gutter;

  /**
   * Whichever panel the rail has open. One node rather than a conditional each,
   * because there is one place it can go now — and a panel with nothing to show
   * cannot be reached at all: the rail only offers the ones this session has.
   */
  // The file panels are keyed on the session: this page is reused from one to
  // the next, and a filter or a fold of the last would arrive in this one.
  const panel = (() => {
    switch (inspector.open) {
      case 'tokens':
        return (
          <TokenPanel
            summary={session.summary}
            turns={session.turns}
            requests={session.requests}
            drivers={session.costDrivers}
          />
        );
      case 'shells':
        return <ShellsPanel state={shells} yieldTo={lookingAt} />;
      case 'plan':
        return (
          <PlanPanel
            sessionId={id}
            plans={plans}
            planFile={planFile.data ?? null}
            composerPlan={chat.data?.question?.plan ?? null}
            liveStatus={liveStatus}
            canSend={canSendPlan}
            onSend={async (note) => {
              await api.chatAnswer(id, {}, { decision: 'keep-planning', note });
              await queryClient.invalidateQueries({ queryKey: ['chat', id] });
            }}
            onGoToCall={(toolUseId) => jumpTo(TOOL_PARAM, toolUseId)}
          />
        );
      case 'files':
        return <FilesPanel key={id} sessionId={id} root={filesRoot.data ?? null} openPath={openFilePath} />;
      case 'revision':
        return (
          <RevisionPanel
            key={id}
            sessionId={id}
            base={revisionBase}
            onBase={setRevisionBase}
            openPath={revFileParam}
            hrefFor={(path) => sessionUrl(id, { [REV_FILE_PARAM]: path })}
            onOpenFile={openRevisionFile}
          />
        );
      case 'changed':
        return (
          <FileChangesPanel
            key={id}
            sessionId={id}
            fileChanges={session.fileChanges}
            turns={session.turns}
            openPath={changedFile ? normalisePath(changedFile) : openFilePath}
            hrefFor={(path) => sessionUrl(id, { [CHANGED_FILE_PARAM]: path })}
            onOpen={openChangedFile}
          />
        );
      case 'sent':
        return (
          <SessionFilesPanel
            key={id}
            sessionId={id}
            files={sessionFiles}
            openPath={openFilePath}
            onGoToCall={(toolUseId) => jumpTo(TOOL_PARAM, toolUseId)}
            onGoToMessage={(uuid) => jumpTo('msg', uuid)}
          />
        );
      case 'mentioned':
        return (
          <MentionedFilesPanel
            key={id}
            sessionId={id}
            openPath={openFilePath}
            data={mentioned}
            pending={mentionStats.isPending && mentionRefs.length > 0}
            error={mentionStats.isError ? String(mentionStats.error) : null}
            /**
             * The anchor and the words to underline there, and nothing else.
             *
             * It opened the find bar for a while, to reach the OTHER namings of
             * the same file, and the numbers were what killed it: the bar counts
             * every occurrence in the transcript, so `AI_VIEWER.md` opened on 168
             * matches — 143 of them inside tool calls — against the four messages
             * whose prose actually names it. Walking four namings through 168
             * stops is not a way in. The panel knows exactly which four they are,
             * so the row steps through them itself.
             */
            onGoToMessage={(uuid, marks) => jumpTo('msg', uuid, marks)}
          />
        );
      case 'scratchpad':
        // The item only exists once the walk has answered, so by the time this
        // can be open the data is there; the guard is for the tick where a
        // refetch has emptied it.
        return scratchpad.data ? (
          <ScratchpadPanel key={id} sessionId={id} data={scratchpad.data} openPath={openFilePath} />
        ) : null;
      case 'agents':
        return (
          <SubagentsPanel
            sessionId={id}
            rows={subagentIndex.rows}
            openAgentId={agentId}
            sessionAlive={sessionAlive}
            now={now}
          />
        );
      case 'mcp':
        return <McpPanel sessionId={id} mcp={session.mcp} onGoToMessage={(uuid) => jumpTo('msg', uuid)} />;
      case 'loaded':
        return <LoadedPanel key={id} sessionId={id} projectPath={projectPath} />;
      case 'requests':
        return (
          <RequestsPanel
            sessionId={id}
            turns={session.turns}
            tables={session.requests}
            openRequestId={requestId}
            onOpen={openRequest}
          />
        );
      case 'lineage':
        return <LineagePanel sessionId={id} />;
      default:
        return null;
    }
  })();

  return (
    // Wraps the drawer as well as the conversation: a path written in a
    // subagent's report is a path in this session too.
    <FileRefContext value={fileRefs}>
      <SubagentContext value={subagentContext}>
        {/* The page is a ROW: the session — its own header and everything under
            it — and then the columns that open BESIDE it. That nesting is the
            whole of why those columns run the full height: the session's header
            is inside the box to their left, and the app's header, above all of
            this, is never covered by either of them. */}
        <div className="flex h-full min-w-0">
        {/* `overflow-hidden`, which is the same promise `SideColumn` makes and
            the other half of it: a pane is a BOX, and nothing in one may be
            drawn in its neighbour. Without it the header's own controls — a
            `shrink-0` row that simply runs out of room — were painted straight
            across the seam and over the file beside it. Clipping them is the
            right answer rather than a shame: a session squeezed that far is
            being squeezed on purpose, and a button that is temporarily out of
            reach costs one drag to get back. It clips nothing that matters:
            `position: fixed` escapes it, so the hover cards and the image
            overlay are untouched, and the two header
            menus open downward INSIDE the box. */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div
            ref={setHeaderBox}
            // Not transitioned under a terminal that fills the page: it is measured
            // on every frame, and each one is another size for the CLI to repaint at.
            className={mobile && !terminalLayout.full ? 'shrink-0 transition-[margin-top] duration-200 ease-out' : 'shrink-0'}
            style={headerAway ? { marginTop: -headerHeight } : undefined}
            // Anything that opens while it is tucked away — the title editor,
            // the ⋮ sheet — needs it back, and the sheet is `fixed` so only the
            // first of those would have been off screen.
            onFocusCapture={() => headerFold.reveal()}
          >
            <SessionHeader
              detail={session}
              draft={isDraft}
              color={color}
              // Not detail.summary.live: that one only moves when the transcript
              // grows, so the badge would still read "live" through a turn the
              // app itself is running.
              live={liveInfo}
              tasks={tasks}
              // The rail is not drawn on a phone, so the warning has to reach
              // the header there — and pressing it must OPEN, never toggle shut.
              onOpenMcp={() => {
                if (inspector.open !== 'mcp') inspector.toggle('mcp');
              }}
              actions={
                <>
                  <FindButton
                    open={finder.isOpen}
                    onToggle={() => (finder.isOpen ? finder.close() : finder.openBar())}
                  />
                  <ViewMenu
                    view={view}
                    reading={reading}
                    fold={fold}
                    counts={{ thinking: thinkingCount, tools: toolCount, compactions: compactionCount }}
                  />
                </>
              }
              // The same three, plus the inspector panels, as sections of the sheet
              // the ⋮ opens on a phone — where the title row has room for a name
              // and one button, and nothing else.
              menuSections={(close) => (
                <SessionSheetSections
                  inspector={inspector}
                  onFind={finder.openBar}
                  view={view}
                  reading={reading}
                  fold={fold}
                  counts={{ thinking: thinkingCount, tools: toolCount, compactions: compactionCount }}
                  close={close}
                />
              )}
            />
          </div>
          {/* Header above, and below it a ROW: the conversation, then whichever
              panel is open, then the rail. Every panel used to be stacked here,
              between the header and the scroller, which is why opening one
              pushed the conversation down — the thing the rail exists to stop. */}
          <div
            className="flex min-h-0 flex-1"
            // What is left of the window once the rail and the open panel have
            // taken theirs. The composer and the terminal give up the follow
            // pill's corner wherever the column reaches the edge of the box it
            // is centred in, and that box is no longer the viewport; inherited
            // as a variable rather than passed down, so the two of them and the
            // width below cannot disagree about it.
            style={{ '--conv-box': `calc(100vw - ${convGutter}px)` } as React.CSSProperties}
          >
            {/* A box of its own around the conversation and the inspector: it is
                what a PowerShell filling the page fills. The rail stays outside. */}
            <div className="relative flex min-w-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              {/* Inside the column, not above it: at full width it would run
                  under the inspector, and what it searches is the conversation. */}
              <FindBar {...finder.bar} />
              {/* The scroller reaches the foot of the window, and the composer rides
              INSIDE it, stuck to the bottom. Nothing is cut off half way down any
              more: the scrollbar runs the full height, the conversation slides
              under the box instead of stopping short of it, and the pill has a
              bottom to sit at. The pill is still a sibling of the scroller — a
              child of it would scroll away with the conversation. */}
          <div className="relative min-h-0 flex-1">
            {/* `both-edges` so the scrollbar does not shift the centre: reserving
                the gutter on one side only moved the conversation off the middle
                of the window by half a scrollbar (measured: 5 px). */}
            {/* Selecting a message is one listener on the scroller, and it is
                always on: it is a feature of the conversation, not of the find
                bar, which only reads it. On the SCROLLER and not on the
                width-limited box inside it, so the empty gutters either side
                count as clicking away — which deselects.
                `Bubble` still takes no `onClick`: React delegates from the root
                whatever you write, so one handler here and three hundred there
                cost the same to dispatch, and this one keeps the invariant and
                the closures. */}
            <div
              ref={follow.scrollRef}
              // The embedded terminal's drag handle measures this to run its bar
              // the full width of the scroller rather than of the column.
              data-conversation-scroller
              onClick={selectFromClick}
              // Reading downwards puts the session header away; scrolling back
              // up brings it straight back ([useHideOnScroll]). A no-op above
              // 48rem, where the header costs nothing worth reclaiming.
              onScroll={headerFold.onScroll}
              // `scrollbar-gutter` reserves 20px on a desktop to keep the thread
              // centred against a classic scrollbar. A phone draws an overlay bar
              // that takes no room, so there is nothing to reserve against and the
              // 20px would be 6% of the window given away.
              className={`h-full overflow-y-auto px-4 pt-4 [scrollbar-gutter:stable_both-edges] max-md:px-2 max-md:[scrollbar-gutter:auto] ${
                // With no composer there is nothing to keep the last bubble off
                // the window's edge, so the padding comes back.
                chatEnabled ? '' : 'pb-4'
              }`}
            >
              {/* Width on the outer box, zoom on an inner one — never both on the
                  same element: a max-width INSIDE a zoomed box is a length like any
                  other and would be scaled with it, so 896 px would drift to 1344
                  at 150 %. And `zoom` is only ever set when it is not 100, so the
                  default view runs through no zoom at all.
                  `min-h-full` and the column are what put the composer at the foot
                  of a SHORT conversation: the box fills the scroller exactly, so
                  `mt-auto` below has somewhere to push to and nothing becomes
                  scrollable that was not. */}
              {/* The pixels the folded header gave up, handed straight back at
                  the TOP of the conversation for exactly as long as it is folded.
                  **What moves when the header goes is not the scroll — it is the
                  box the scroll is measured from.** The scroller's top edge rises
                  by the header's height, so at an unchanged `scrollTop` every line
                  is drawn that much higher: the conversation jumps under whoever
                  is reading it, which is the one thing a header stepping aside
                  must not do. This margin grows by that same height, in the same 200 ms
                  with the same easing, so the two cancel frame by frame — nothing
                  on screen moves, and the strip opening above it fills with the
                  content that had already scrolled past.
                  It never touches `scrollTop`, which is what makes it right at the
                  END of a conversation as well: `scrollHeight` and `clientHeight`
                  grow by the same amount, the maximum does not move, and there is
                  nothing for the browser to clamp.
                  **A MARGIN here, and not a spacer box inside the scroller** —
                  measured, both ways round. A box that grows above the viewport is
                  content growing above the viewport, so Chrome's scroll anchoring
                  answers it by putting those same pixels straight back on
                  `scrollTop`, and the jump is back exactly as it was. A margin on the path between the anchor
                  and the scroller is a SUPPRESSION TRIGGER instead, so the
                  adjustment is skipped — on every frame of the transition, folding
                  and unfolding alike. Anchoring itself stays on, which is what goes
                  on keeping an image that loads above the view from moving it. */}
              <div
                ref={follow.contentRef}
                className="mx-auto flex min-h-full flex-col max-md:transition-[margin-top] max-md:duration-200 max-md:ease-out"
                style={{
                  maxWidth: mobile || view.width === WIDTH_FULL ? undefined : `${view.width}px`,
                  marginTop: headerAway ? headerHeight : undefined,
                }}
              >
                <div
                  style={
                    {
                      '--pill-room': pillRoom,
                      ...(view.zoom === ZOOM_DEFAULT ? {} : { zoom: `${view.zoom}%` }),
                    } as React.CSSProperties
                  }
                >
                  {/* Only the conversation, deliberately: the drawer below
                      renders the same `TurnList` over a SUBAGENT's transcript,
                      whose uuids are in that file and not in this session — a
                      star there would key on a message this session does not
                      have. No context, no star button. The request opener is
                      the conversation's for the same reason: an agent's
                      requests are in its own file, and not wired yet. */}
                  <MessageLinkContext value={messageLink}>
                    <StarContext value={starContext}>
                      <RunCodeContext value={runCode}>
                        <RequestContext value={openRequest}>
                          <TurnList
                            // Keyed on the session: what the user unfolded here must not
                            // carry over to the next session's segments and turns.
                            key={id}
                            turns={session.turns}
                            requests={session.requests}
                            showThinking={showThinking}
                            expandTools={expandTools}
                            fold={fold}
                            expandSegments={expandSegments}
                            scrollToUuid={anchorUuid}
                            scrollToTool={anchorTool}
                            jumpNonce={jumpNonce}
                            highlight={highlight}
                            find={finder.find}
                            onFindMarks={finder.onFindMarks}
                            onOpenAgent={openAgent}
                            footer={workingFooter}
                            lastTurnInFlight={isWorking(liveInfo) || isWaiting(liveInfo)}
                            pending={pendingTurns}
                          />
                        </RequestContext>
                      </RunCodeContext>
                    </StarContext>
                  </MessageLinkContext>
                  {session.turns.length === 0 && pending.length === 0 && (
                    <div className="p-8 text-center text-[var(--text-dim)]">
                      {isDraft
                        ? 'Nothing here yet — this conversation starts with your first message.'
                        : 'This session has no conversation content.'}
                    </div>
                  )}
                </div>
                {/* The last thing in the conversation's own column, and stuck to
                    the bottom of it: `mt-auto` puts it at the foot of a short
                    session, `sticky` keeps it there through a long one. Inside
                    the column it needs no width of its own to line up with the
                    bubbles, and `footerRef` is what makes growing it scroll the
                    conversation clear instead of covering it.
                    `pt-6` is a real gap in the flow, and the composer's own fade
                    is drawn exactly over it: at the end of the conversation the
                    last bubble stops above the fade rather than dissolving into
                    it, and the strip stays transparent, so what scrolls behind it
                    is faded out rather than cut off.
                    Never inside the zoomed div: an input is not the reading.
                    The click is stopped here, and only here: everywhere else in
                    the scroller a click means "nobody is selected", and typing a
                    prompt is not clicking away from the message you were on.
                    `data-sticky-bottom` is how `revealRange` knows the last
                    stretch of this scroller is behind something. */}
                {chatEnabled && (
                  <div
                    ref={follow.footerRef}
                    data-sticky-bottom
                    // Not sticky under a terminal that fills the page, which is placed
                    // against the box around the scroller: sticky would be a nearer one.
                    // In CSS so that no frame has one without the other.
                    className="sticky bottom-0 mt-auto pt-6 has-data-terminal-full:static"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* The two modes share this slot and everything it imposes.
                        The wrapper is the same for both deliberately: what
                        changes is how you talk to Claude, not where the
                        conversation ends. */}
                    {terminalMode ? (
                      <SessionTerminal
                        sessionId={id}
                        autoFocus={handedOver}
                        onLayout={onTerminalLayout}
                        live={liveInfo}
                        yieldTo={lookingAt}
                        onPrompt={sentFromHere}
                      />
                    ) : (
                      <Composer
                        sessionId={id}
                        // The box does arithmetic with it: without this, Send ends
                        // up under the follow pill at the widths where the column
                        // reaches the window's edge. Not on a phone, where the pill
                        // has been lifted clear of the box entirely (`pillLift`) and
                        // the reservation would only cost a third of the row.
                        columnWidth={mobile ? undefined : columnWidth}
                        onSent={sentFromHere}
                        lastModel={lastAnswer?.model ?? null}
                        lastEffort={lastAnswer?.effort ?? null}
                        lastMode={lastMode}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
            {/* `isWorking(liveInfo)` and not `workingFooter`: the footer is held
                back while a prompt of ours is still an echo, and the turn is in
                flight all the same. Agents outstanding spin it too — what the
                pill answers is whether anything more is coming, and their
                reports will land here — but they say so in their own words.
                Waiting is the third state, and it never spins: the pill wears
                the row's amber pulse and its hover says what is being waited
                for, because "is anything more coming" is then answered by the
                reader, not by Claude. */}
            {!(mobile && typing) && !terminalLayout.full && (
            <FollowBottomButton
              following={follow.following}
              toggle={follow.toggle}
              unseen={follow.unseen}
              working={isWorking(liveInfo) || outstanding !== null}
              workingWhat={isWorking(liveInfo) ? undefined : (outstandingWhat ?? undefined)}
              waiting={isWaiting(liveInfo) ? waitingSentence(liveInfo?.waitingFor ?? null) : undefined}
                  liftPx={pillLift}
                />
            )}
              </div>
            </div>
            <Inspector
              inspector={inspector}
              mobile={mobile}
              width={sideLayout.inspector}
              maxWidth={sideLayout.maxInspector}
            >
              {panel}
            </Inspector>
            </div>
            {!mobile && <InspectorRail inspector={inspector} />}
          </div>
        </div>
          {/* A subagent's transcript, then the file — in that order, and it is
              the old z-order restated as a position. A path is often clicked
              from inside a subagent's report, so the report has to stay
              readable while the file it named is read; the file panel used to
              buy that by being drawn OVER the drawer, and buys it now by being
              the column after it. */}
          {agentId && (
            <SideColumn kind="agent" mobile={mobile} width={sideLayout.column} onResizeStart={startColumnResize}>
              <MessageLinkContext value={agentMessageLink}>
                <SubagentDrawer
                  sessionId={id}
                  agentId={agentId}
                  showThinking={showThinking}
                  zoom={view.zoom}
                  scrollToTool={searchParams.get(AGENT_TOOL_PARAM)}
                  scrollToUuid={searchParams.get(AGENT_MSG_PARAM)}
                  jumpNonce={jumpNonce}
                  running={agentRunning}
                  onClose={closeColumn}
                />
              </MessageLinkContext>
            </SideColumn>
          )}
          {requestId && session && (
            <SideColumn kind="request" mobile={mobile} width={sideLayout.column} onResizeStart={startColumnResize}>
              <RequestColumn
                sessionId={id}
                requestId={requestId}
                turns={session.turns}
                tables={session.requests}
                mobile={mobile}
                onOpen={openRequest}
                onClose={closeColumn}
                onGoToMessage={(uuid) => jumpTo('msg', uuid)}
                onGoToCall={(toolUseId) => jumpTo(TOOL_PARAM, toolUseId)}
              />
            </SideColumn>
          )}
          {revFileParam && (
            <SideColumn kind="revision" mobile={mobile} width={sideLayout.column} onResizeStart={startColumnResize}>
              <RevisionDiffColumn
                // Keyed on the file AND the base: switching either starts a
                // fresh panel rather than scrolling the previous diff's state
                // onto a new body. The COLUMN is not keyed, so the width holds.
                key={`${revFileParam}:${revisionBase ?? ''}`}
                sessionId={id}
                base={revisionBase}
                path={revFileParam}
                onClose={closeColumn}
              />
            </SideColumn>
          )}
          {changedFile && session && (
            <SideColumn kind="changed" mobile={mobile} width={sideLayout.column} onResizeStart={startColumnResize}>
              <ChangedFileColumn
                // Keyed on the file: another one starts at the top of its own
                // changes rather than wherever the last was scrolled to.
                key={changedFile}
                path={changedFile}
                fileChanges={session.fileChanges}
                turns={session.turns}
                from={crossing?.file === normalisePath(changedFile) ? crossing.from : null}
                onShowFile={(spot, from) => {
                  setCrossing({ file: normalisePath(changedFile), spot, from });
                  setColumn({ [FILE_PARAM]: formatFileRef({ path: changedFile, kind: 'absolute' }) });
                }}
                onGoToCall={(toolUseId) => jumpTo(TOOL_PARAM, toolUseId)}
                onClose={closeColumn}
              />
            </SideColumn>
          )}
          {fileRef && (
            <SideColumn kind="file" mobile={mobile} width={sideLayout.column} onResizeStart={startColumnResize}>
              <FileViewerPanel
                // Keyed on the reference: opening another file starts a fresh panel
                // rather than scrolling the previous one's state onto a new body.
                // The COLUMN is not keyed, so its width survives the remount.
                key={formatFileRef(fileRef)}
                sessionId={id}
                projectPath={projectPath}
                fileRef={fileRef}
                spot={crossing && crossing.file === openFilePath ? crossing.spot : null}
                changes={
                  openFileChange && {
                    count: openFileChange.edits.length,
                    onShow: () => setColumn({ [CHANGED_FILE_PARAM]: openFileChange.path }),
                  }
                }
                onClose={closeColumn}
              />
            </SideColumn>
          )}
        </div>
      </SubagentContext>
    </FileRefContext>
  );
}

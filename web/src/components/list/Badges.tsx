import type { LiveInfo, SessionSummary } from '@claude-history/shared';
import { LIVE_BUSY, LIVE_STOPPED, LIVE_WAITING, runningTasks, type RunningTasks, unreadOf } from '@claude-history/shared';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { useActiveSessions } from '../../api/useActiveSessions.ts';
import { useNotifications } from '../../api/useNotifications.ts';
import { useReadMarks } from '../../api/useReadMarks.ts';
import { formatClock, formatDateTime } from '../../lib/format.ts';
import { stateSinceOf } from '../../lib/liveClock.ts';
import { BellIcon, MessageIcon } from '../icons.tsx';

export function Badge({ label, className, title }: { label: string; className: string; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center rounded px-1.5 py-px text-[10px] font-semibold tracking-wide uppercase ${className}`}
    >
      {label}
    </span>
  );
}

export function SessionBadges({
  session,
  omitPr = false,
  omitPinned = false,
  omitNews = false,
  live,
  tasks,
}: {
  session: SessionSummary;
  omitPr?: boolean;
  /**
   * The session page draws the pin as the ★ beside the title, so repeating it
   * here would be the same fact twice in one header. The list has no other
   * place for it and omits nothing.
   */
  omitPinned?: boolean;
  /**
   * The two marks about what you have NOT seen — the count of what has arrived
   * and the bell. Omitted on the page that is showing the session: down there
   * what has landed is what the follow pill counts, and the bell row is
   * withdrawn the moment the window holds the focus, so drawing either here
   * would be a flash and nothing more.
   */
  omitNews?: boolean;
  /**
   * Live state from a fresher source than the summary, when the caller has one.
   * The session page does: its summary comes from `['session', id]`, which is
   * only refetched when the transcript grows — so on that page the badge would
   * describe a turn that started before the last write and miss the one running
   * now. Undefined means "use the summary"; null means "nothing is running".
   */
  live?: LiveInfo | null;
  /**
   * The background tasks still running, when the caller counts them from
   * something fresher than the summary's enrichment — the session page again,
   * whose working row says the same number a few lines below.
   */
  tasks?: RunningTasks;
}) {
  const badges: ReactNode[] = [];
  const liveInfo = live === undefined ? session.live : live;

  // "In this state since": the turn's start for a working session, the flip for
  // a waiting or idle one. One function decides it, because the live sections
  // at the top of the list are ordered by this same figure.
  const stateSince = stateSinceOf(liveInfo);

  // The clocks have to move on their own: nothing refetches a list whose
  // sessions are merely getting older. Mounted only when there is one to move.
  const [, tick] = useState(0);
  const hasClock = liveInfo != null && (liveInfo.startedAt != null || stateSince != null);
  useEffect(() => {
    if (!hasClock) return;
    const timer = setInterval(() => tick((n) => n + 1), 1_000);
    return () => clearInterval(timer);
  }, [hasClock]);

  // How much of this session has been read, and what it has been told stopped.
  // Both are one query key across every visible row, so a hundred rows cost one
  // request between them and no copy of the reasoning — and both are answered
  // by the SERVER, which is what makes the two marks on a row behave alike when
  // the page is reloaded.
  const readMarks = useReadMarks();
  const notifications = useNotifications();

  if (session.pinned && !omitPinned) {
    badges.push(
      <Badge key="pinned" label="★" title="Pinned (local)" className="bg-amber-500/15 text-amber-400" />,
    );
  }

  // Whether THIS APP is the thing holding the session open — the composer or
  // the embedded terminal — and which, for the tooltip. One shared query across
  // every visible row (same key, one request), kept fresh by `chat-changed` /
  // `terminal-changed`. While it has not answered yet, a session reads as
  // outside: most live sessions are, and the flash lasts one render.
  const active = useActiveSessions();
  const ours = active.data?.sessions.find((a) => a.sessionId === session.id);

  if (liveInfo) {
    // Two badges for two facts. LIVE says "there is a process", in every state
    // alike, and carries how long that process has been there; the state badge
    // says what the process is doing NOW, and only when the CLI actually said
    // — a `--print` run writes no status, so "unknown" draws no state at all.
    // The pill itself says WHOSE process: tinted plain "live" when this app
    // holds the session, the hollow outline "live outside" when something
    // else does — the outline is the house it is not in.
    const since = liveInfo.startedAt !== null ? ` — since ${formatDateTime(liveInfo.startedAt)}` : '';
    badges.push(
      <span
        key="live"
        title={
          ours
            ? `Open in this app — ${ours.what}${since}`
            : `A Claude Code process has this session open outside this app${since}`
        }
        className={`inline-flex items-center gap-1 rounded px-1.5 py-px text-[10px] font-semibold tracking-wide text-green-400 uppercase ${
          ours ? 'bg-green-500/15' : 'ring-1 ring-green-400/45 ring-inset'
        }`}
      >
        <span className="size-1.5 rounded-full bg-green-400" />
        {ours ? 'live' : 'live outside'}
        {/* Lowercase units inside an uppercase pill, tabular digits so the
            ticking seconds don't wobble the badge. */}
        {liveInfo.startedAt !== null && (
          <span className="tabular-nums normal-case">{formatClock(Date.now() - liveInfo.startedAt)}</span>
        )}
      </span>,
    );
    if (liveInfo.status === LIVE_BUSY) {
      badges.push(
        <span
          key="state"
          title={`Answering right now${
            stateSince !== null ? `\nThis turn began ${formatDateTime(stateSince)}` : ''
          }`}
          className="inline-flex items-center gap-1 rounded bg-[var(--accent)]/15 px-1.5 py-px text-[10px] font-semibold tracking-wide text-[var(--accent)] uppercase"
        >
          <span className="size-2 animate-spin rounded-full border-[1.5px] border-[var(--accent)]/35 border-t-[var(--accent)]" />
          working
          {stateSince !== null && (
            <span className="tabular-nums normal-case">{formatClock(Date.now() - stateSince)}</span>
          )}
        </span>,
      );
    } else if (liveInfo.status === LIVE_WAITING) {
      // A dialog is on screen: a permission, a question, a plan to approve. It
      // is NOT green — green means "there is a process", and this one is stuck
      // until somebody answers it. Amber for the same reason `BlockedBar` is
      // amber, and the pulse lives here: movement means "it wants you".
      badges.push(
        <span
          key="state"
          title={`Waiting for you${liveInfo.waitingFor ? ` — ${liveInfo.waitingFor}` : ''}${
            stateSince !== null ? `\nSince ${formatDateTime(stateSince)}` : ''
          }`}
          className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold tracking-wide text-amber-400 uppercase"
        >
          <span className="size-1.5 animate-pulse rounded-full bg-amber-400" />
          waiting
          {stateSince !== null && (
            <span className="tabular-nums normal-case">{formatClock(Date.now() - stateSince)}</span>
          )}
        </span>,
      );
    } else if (LIVE_STOPPED.includes(liveInfo.status)) {
      // Two ways of being at rest, and telling them apart from the list is the
      // point: one is over until somebody types, the other will go on by itself
      // when what it left running reports. Still `idle` and not a state of its
      // own — Claude has stopped and will take a prompt, and a task can be a dev
      // server that never ends — but blue, the colour of what Claude sent out
      // (the ⑂), with the ring the working badge turns.
      const running = tasks ?? runningTasks(session.enrichment?.openTasks ?? [], { info: liveInfo, now: Date.now() });
      const out = running.count > 0;
      badges.push(
        <span
          key="state"
          title={[
            `Open and idle${out ? ', with work in the background: it goes on by itself when that reports' : ''}`,
            ...(stateSince !== null ? [`Since ${formatDateTime(stateSince)}`] : []),
            ...running.labels.map((l) => `• ${l}`),
          ].join('\n')}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-px text-[10px] font-semibold tracking-wide uppercase ${
            out ? 'bg-sky-500/15 text-sky-400' : 'bg-zinc-500/15 text-zinc-400'
          }`}
        >
          {out ? (
            <span className="size-2 animate-spin rounded-full border-[1.5px] border-sky-400/35 border-t-sky-400" />
          ) : (
            // A hollow dot: a process at rest, not absent.
            <span className="size-1.5 rounded-full border-[1.5px] border-zinc-400" />
          )}
          {out ? `idle · ${running.count} ${running.count === 1 ? 'task' : 'tasks'}` : 'idle'}
          {stateSince !== null && (
            <span className="tabular-nums normal-case">{formatClock(Date.now() - stateSince)}</span>
          )}
        </span>,
      );
    }
  }

  // Then, in the same breath, the two marks about what happened while nobody
  // was looking. They stand beside the state badges on purpose: those say what
  // a session is DOING, these say what it is HOLDING FOR YOU, and which rows
  // are which is the one question a person has in front of this list.
  //
  // Both are amber, this app's single colour for "there is something here you
  // have not seen" — `CountBadge`, the update button, the follow pill's badge.
  // What is NOT reused is `CountBadge` itself: it rides the top-right corner of
  // a control in absolute position, and a 64 px virtualised row has neither a
  // spare corner nor a positioned host to hang one on.
  const unread = omitNews ? 0 : unreadOf(session, readMarks.data?.marks[session.id]);
  if (unread > 0) {
    badges.push(
      <span
        key="unread"
        title={`${unread} new message${unread === 1 ? '' : 's'} since you last read this session`}
        className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold tabular-nums text-amber-400"
      >
        <MessageIcon className="h-3 w-3" />
        {unread}
      </span>,
    );
  }
  const stop = omitNews ? undefined : notifications.data?.stopped.find((s) => s.sessionId === session.id);
  if (stop) {
    badges.push(
      <span
        key="notice"
        // The CLI's own words, exactly as the bell's own rows carry them
        // (`NotificationRow`): nothing is translated here either.
        title={`${
          stop.kind === 'needs-you'
            ? `Needs you${stop.waitingFor ? ` — ${stop.waitingFor}` : ''}`
            : 'Finished answering'
        }\nStopped ${formatDateTime(stop.at)}\nStill in the bell — opening this session clears it`}
        className="inline-flex items-center rounded bg-amber-500/15 px-1.5 py-px text-amber-400"
      >
        <BellIcon className="h-3 w-3" />
      </span>,
    );
  }
  const shells = active.data?.shells.filter((s) => s.sessionId === session.id).length ?? 0;
  if (shells > 0) {
    badges.push(
      <Badge
        key="shells"
        label={shells === 1 ? 'shell' : `${shells} shells`}
        title={`${shells} PowerShell${shells === 1 ? '' : 's'} of this session still open in this app`}
        className="bg-sky-500/15 text-sky-400"
      />,
    );
  }
  if (!omitPr && session.enrichment && session.enrichment.prLinks.length > 0) {
    badges.push(
      <Badge
        key="pr"
        label={`PR #${session.enrichment.prLinks[0].prNumber}`}
        title={session.enrichment.prLinks[0].prUrl}
        className="bg-purple-500/15 text-purple-400"
      />,
    );
  }
  if (session.enrichment?.forkedFrom) {
    badges.push(
      <Badge
        key="fork"
        label="fork"
        title={`Branched off session ${session.enrichment.forkedFrom}`}
        className="bg-amber-500/15 text-amber-400"
      />,
    );
  }
  if (session.isBackground) {
    badges.push(<Badge key="bg" label="bg" title="Background session" className="bg-zinc-500/15 text-zinc-400" />);
  }
  if (session.isEmpty) {
    badges.push(<Badge key="empty" label="empty" title="Throwaway session stub" className="bg-zinc-600/15 text-zinc-500" />);
  }

  if (badges.length === 0) return null;
  return <span className="inline-flex items-center gap-1">{badges}</span>;
}

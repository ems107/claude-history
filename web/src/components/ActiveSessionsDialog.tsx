import type { ActiveAppSession, ActiveShell } from '@claude-history/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { ActiveSessionsError, api } from '../api/client.ts';
import { relativeTime } from '../lib/format.ts';

/**
 * What the app is running, in the way of what you just pressed.
 *
 * Six actions kill a live `claude` of ours — stopping the server, restarting it,
 * updating, clearing the cache, restoring userdata, and switching how prompts
 * are sent — and the server refuses all six while any of them is alive. This is
 * the other half of that refusal: the sentence alone would leave somebody
 * hunting through the session list for a process they cannot see, so the 409
 * carries the list and this draws it, one clickable row per session.
 *
 * It also offers to close them, which is what keeps the guard from being a wall.
 * The alternative was several trips to several sessions to press a button the
 * user had already decided to press — and a guard nobody can get past is a
 * guard that gets switched off.
 *
 * An update has a second way through: its sessions can be started again
 * afterwards. Its PowerShells cannot, so they are listed apart, under the
 * session each belongs to — what ends for good has to be recognisable before
 * the button is pressed.
 */

interface Refused {
  error: ActiveSessionsError;
  /** The thing that was refused, run again once the way is clear. */
  retry?: () => void | Promise<unknown>;
  /** The same thing without closing anything first: its sessions come back afterwards. */
  reopen?: () => void | Promise<unknown>;
}

interface GuardApi {
  /**
   * Was this failure the active-sessions refusal? Opens the dialog and answers
   * true if so, false for anything else — so a `catch` reads
   * `if (guard.refused(e, again)) return;` and keeps its own error path for
   * every other way the same call can fail.
   */
  refused: (
    err: unknown,
    retry?: () => void | Promise<unknown>,
    /** Only an update can give one ([Refused.reopen]). */
    reopen?: () => void | Promise<unknown>,
  ) => boolean;
}

const GuardContext = createContext<GuardApi>({ refused: () => false });

/** One dialog for the whole app, mounted once above the routes. */
export function ActiveSessionsGuardProvider({ children }: { children: React.ReactNode }) {
  const [refused, setRefused] = useState<Refused | null>(null);
  const guard = useMemo<GuardApi>(
    () => ({
      refused: (err, retry, reopen) => {
        if (!(err instanceof ActiveSessionsError)) return false;
        setRefused({ error: err, retry, reopen });
        return true;
      },
    }),
    [],
  );
  return (
    <GuardContext.Provider value={guard}>
      {children}
      {refused && (
        <ActiveSessionsDialog
          message={refused.error.message}
          sessions={refused.error.sessions}
          shells={refused.error.shells}
          onClose={() => setRefused(null)}
          onContinue={refused.retry}
          onReopen={refused.reopen}
        />
      )}
    </GuardContext.Provider>
  );
}

export function useActiveSessionsGuard(): GuardApi {
  return useContext(GuardContext);
}

/**
 * "claude-history — Folding a replayed turn", or, for a session with no
 * transcript yet, the same words its own page uses: `New session` and the folder
 * it will run in. The row links there, so the two must not disagree about what
 * this is ([draftSession.ts]).
 */
function nameOf(s: Pick<ActiveAppSession, 'sessionId' | 'projectName' | 'title' | 'cwd'>): string {
  if (s.projectName && s.title) return `${s.projectName} — ${s.title}`;
  if (s.projectName) return s.projectName;
  return s.cwd ? `New session — ${s.cwd}` : s.sessionId.slice(0, 8);
}

/** "2 Claude Code sessions and a PowerShell are open" */
function headline(sessions: number, shells: number): string {
  const parts: string[] = [];
  if (sessions > 0) parts.push(sessions === 1 ? 'a Claude Code session' : `${sessions} Claude Code sessions`);
  if (shells > 0) parts.push(shells === 1 ? 'a PowerShell' : `${shells} PowerShells`);
  const text = `${parts.join(' and ')} ${sessions + shells === 1 ? 'is' : 'are'} open`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The shells of each session together, in the order their first one was opened. */
function bySession(shells: ActiveShell[]): ActiveShell[][] {
  const groups = new Map<string, ActiveShell[]>();
  for (const s of shells) groups.set(s.sessionId, [...(groups.get(s.sessionId) ?? []), s]);
  return [...groups.values()];
}

const buttonClass =
  'cursor-pointer rounded border px-3 py-1.5 disabled:cursor-default disabled:opacity-40 max-md:min-h-11 max-md:text-sm';

function ActiveSessionsDialog({
  message,
  sessions,
  shells,
  onClose,
  onContinue,
  onReopen,
}: {
  message: string;
  sessions: ActiveAppSession[];
  /** Only on the actions that end the server. */
  shells: ActiveShell[];
  onClose: () => void;
  onContinue?: () => void | Promise<unknown>;
  onReopen?: () => void | Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  // The list the server sent, kept in state because closing them is allowed to
  // fail: what is LEFT afterwards is the answer, and it goes back on screen.
  const [live, setLive] = useState(sessions);
  const [liveShells, setLiveShells] = useState(shells);
  const total = live.length + liveShells.length;
  const reopenable = onReopen ? live.filter((s) => s.reopenable).length : 0;
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const closeThemAll = useCallback(() => {
    setClosing(true);
    setError(null);
    void api
      .closeActiveSessions(shells.length > 0)
      .then(async (left) => {
        void queryClient.invalidateQueries({ queryKey: ['activeSessions'] });
        const leftShells = shells.length > 0 ? left.shells : [];
        setLive(left.sessions);
        setLiveShells(leftShells);
        if (left.sessions.length + leftShells.length > 0) {
          setError('Some of them are still running. Try again, or close them from the session itself.');
          return;
        }
        // Only now is the way clear, so only now is the refused action tried
        // again — and the dialog goes first, because what it was guarding may
        // well be this page's own server exiting.
        onClose();
        await onContinue?.();
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setClosing(false));
  }, [onClose, onContinue, queryClient, shells.length]);

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      {/* The lists scroll and the buttons do not: with several sessions running
          on a short window, the buttons that answer the question would
          otherwise be off the bottom of the screen. */}
      <div
        className="flex max-h-full w-full max-w-2xl flex-col rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-h-0 overflow-y-auto p-4 pb-0">
          <h2 className="mb-2 text-sm font-semibold text-[var(--text)]">{headline(live.length, liveShells.length)}</h2>
          <p className="text-xs leading-relaxed text-[var(--text-dim)]">{message}</p>

          {/* First, because this is the list with something to lose for good. */}
          {liveShells.length > 0 && (
            <section className="mt-4">
              <h3 className="text-xs font-semibold text-[var(--text)]">
                PowerShells ({liveShells.length})
                {onReopen && <span className="font-normal text-amber-300"> — closed for good, never reopened</span>}
              </h3>
              <ul className="mt-1.5 space-y-2">
                {bySession(liveShells).map((group) => (
                  <li key={group[0].sessionId} className="rounded border border-[var(--border)] text-xs">
                    <Link
                      to={`/session/${group[0].sessionId}`}
                      onClick={onClose}
                      className="block truncate border-b border-[var(--border)] bg-[var(--bg-hover)] px-2 py-1.5 text-[var(--text)] hover:underline"
                    >
                      {nameOf(group[0])}
                    </Link>
                    <ul className="divide-y divide-[var(--border)]">
                      {group.map((s) => (
                        <li key={s.id} className="flex items-baseline gap-2 px-2 py-1.5">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[var(--text)]">
                              {s.elevated && <span title="Running as administrator">🛡 </span>}
                              {s.command === null ? 'Opened by hand' : <span className="font-mono">{s.command}</span>}
                            </div>
                            <div className="truncate font-mono text-[11px] text-[var(--text-dim)]">{s.cwd}</div>
                          </div>
                          <span className="text-[11px] text-[var(--text-dim)]">{relativeTime(s.startedAt)}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-dim)]">
                Closing a PowerShell ends whatever is still running in it, and its output is not kept.
              </p>
            </section>
          )}

          {live.length > 0 && (
            <section className="mt-4">
              <h3 className="text-xs font-semibold text-[var(--text)]">Claude Code sessions ({live.length})</h3>
              <ul className="mt-1.5 space-y-1">
                {live.map((s) => (
                  <li key={s.sessionId}>
                    <Link
                      to={`/session/${s.sessionId}`}
                      onClick={onClose}
                      className="flex items-baseline gap-2 rounded border border-[var(--border)] px-2 py-1.5 text-xs hover:border-[var(--text-dim)]"
                      title={s.cwd ?? undefined}
                    >
                      <span className="rounded bg-[var(--bg-hover)] px-1 text-[10px] uppercase tracking-wide text-[var(--text-dim)]">
                        {s.kind}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[var(--text)]">{nameOf(s)}</span>
                      {s.busy && <span className="text-[11px] text-amber-300">answering</span>}
                      {onReopen && !s.reopenable && <span className="text-[11px] text-amber-300">cannot be reopened</span>}
                      <span className="text-[11px] text-[var(--text-dim)]">{relativeTime(s.startedAt)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              {/* The one thing about closing that is not obvious, and it is the same
                  warning `CloseSessionDialog` carries: the cache is the cost. */}
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-dim)]">
                Closing a session keeps the conversation and loses anything typed and not sent. It can also cost the
                prompt cache: a CLI that starts again rebuilds its prompt, and when the rebuild differs the whole
                conversation is sent to Claude once more.
                {live.some((s) => s.busy) && (
                  <span className="text-amber-300"> One of them is answering right now, and that turn would be cut off.</span>
                )}
              </p>
              {reopenable > 0 && (
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-dim)]">
                  <span className="text-[var(--text)]">{reopenLabel(reopenable)}</span> leaves everything open while the
                  update downloads, closes it just before the restart and starts the sessions again right after. A turn
                  that gets cut off does not go on by itself.
                  {reopenable < live.length && ' A session with no first message yet has nothing to start again from.'}
                </p>
              )}
            </section>
          )}
        </div>

        <div className="p-4">
          {error && <p className="mb-3 text-[11px] text-red-300">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 text-xs max-md:flex-col-reverse">
            <button
              type="button"
              autoFocus
              onClick={onClose}
              className={`${buttonClass} ${reopenable > 0 ? 'border-[var(--border)] text-[var(--text-dim)] hover:border-[var(--text-dim)] hover:text-[var(--text)]' : 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'}`}
            >
              Leave them open
            </button>
            <button
              type="button"
              disabled={closing || total === 0}
              onClick={closeThemAll}
              className={`${buttonClass} border-red-500/40 text-red-300 hover:border-red-400`}
            >
              {closing ? 'Closing…' : onContinue ? 'Close them all and continue' : 'Close them all'}
            </button>
            {reopenable > 0 && (
              <button
                type="button"
                disabled={closing}
                onClick={() => {
                  onClose();
                  void onReopen?.();
                }}
                className={`${buttonClass} border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]`}
              >
                {reopenLabel(reopenable)}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function reopenLabel(sessions: number): string {
  return sessions === 1 ? 'Update and reopen the session' : `Update and reopen the ${sessions} sessions`;
}

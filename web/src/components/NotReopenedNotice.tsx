import type { NotReopened } from '@claude-history/shared';
import { useState } from 'react';
import { Link } from 'react-router';

/** Which report was put away, by its date: the next update's is a new one. */
const DISMISSED_KEY = 'notReopenedDismissed';

/**
 * The sessions an update closed and could not bring back.
 *
 * Said on every page, because the promise was made in a dialog that is gone:
 * a session that quietly stayed closed looks exactly like one nobody had open.
 */
export function NotReopenedNotice({ report }: { report: NotReopened }) {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED_KEY));
  if (dismissed === report.at) return null;
  return (
    <div className="flex items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs leading-relaxed text-amber-200/90 max-md:px-3">
      <div className="min-w-0 flex-1">
        {report.sessions.length === 1
          ? 'The update closed a session that could not be reopened:'
          : `The update closed ${report.sessions.length} sessions that could not be reopened:`}
        <ul>
          {report.sessions.map((s) => (
            <li key={s.sessionId} className="break-words">
              <Link to={`/session/${s.sessionId}`} className="underline hover:text-amber-100">
                {[s.projectName, s.title].filter(Boolean).join(' — ') || s.sessionId.slice(0, 8)}
              </Link>
              : {s.reason}
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => {
          localStorage.setItem(DISMISSED_KEY, report.at);
          setDismissed(report.at);
        }}
        className="shrink-0 cursor-pointer rounded px-1.5 hover:text-amber-100 max-md:min-h-10 max-md:px-3 max-md:text-lg"
      >
        ✕
      </button>
    </div>
  );
}

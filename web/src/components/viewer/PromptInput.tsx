import { CHAT_MESSAGE_MAX, type LiveInfo, type PromptBoxStatus } from '@claude-history/shared';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../api/client.ts';
import { pressFeedback } from '../../lib/haptics.ts';
import { useIsMobile } from '../../lib/mobile.ts';
import { patchPromptDraft, usePromptDraft } from '../../lib/promptDrafts.ts';
import { ArrowIcon } from '../icons.tsx';
import { isWaiting, isWorking, waitingSentence } from './WorkingIndicator.tsx';

/** Grow with the text, but never eat the conversation above. */
const MAX_TEXTAREA_PX = 220;
/** The CLI's box goes away for an instant as it redraws, and saying so would only flash. */
const SETTLE_MS = 700;

/** Why nothing can be sent now, and what would fix it. */
interface Obstacle {
  text: string;
  /** The terminal holds a draft that can be set aside to send this first. */
  canSetAside?: boolean;
  /** The conversation the terminal went to. */
  movedTo?: string;
}

function obstacleOf(box: PromptBoxStatus | null, live: LiveInfo | null, movedTo: string | null): Obstacle | null {
  if (movedTo) return { text: 'The terminal is on another conversation now.', movedTo };
  if (!box || box.state === 'starting' || box.state === 'empty') return null;
  if (isWaiting(live)) return { text: `${waitingSentence(live?.waitingFor ?? null)}.` };
  if (box.state === 'absent') return { text: 'The terminal is not at the prompt.' };
  return box.stashed
    ? { text: 'There is text written in the terminal, and another draft set aside.' }
    : { text: 'There is text written in the terminal.', canSetAside: true };
}

/**
 * A place to write to Claude from the conversation, without opening the terminal.
 *
 * What is written here is typed into the terminal's own prompt box and sent, so
 * there is still one CLI and one way in. The server decides whether it can go
 * (`core/promptBox.ts`): the text stays here until it has, and an obstacle is
 * said beside it with the way to clear it.
 */
export function PromptInput({
  sessionId,
  running,
  box,
  live,
  movedTo,
  onStart,
  onOpenTerminal,
  onSent,
}: {
  sessionId: string;
  /** Claude is running in the terminal. Without it, sending starts it first. */
  running: boolean;
  /** Null until the terminal has said it. */
  box: PromptBoxStatus | null;
  live: LiveInfo | null;
  movedTo: string | null;
  onStart: () => Promise<unknown>;
  onOpenTerminal: () => void;
  onSent: (text: string) => void;
}) {
  const mobile = useIsMobile();
  const { text, sending, error } = usePromptDraft(sessionId);
  const area = useRef<HTMLTextAreaElement>(null);
  /** Another session may be on screen by the time this one has been sent. */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${String(Math.min(el.scrollHeight, MAX_TEXTAREA_PX))}px`;
  }, [text, mobile]);

  const current = running ? obstacleOf(box, live, movedTo) : null;
  const [settled, setSettled] = useState(false);
  const blocked = current !== null;
  useEffect(() => {
    if (!blocked) {
      setSettled(false);
      return;
    }
    const t = window.setTimeout(() => setSettled(true), SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [blocked]);
  const obstacle = settled ? current : null;
  // What went wrong was with the box as it was: free again, it is worth another try.
  const failed = useRef(false);
  failed.current = error !== null;
  useEffect(() => {
    if (box?.state === 'empty' && failed.current) patchPromptDraft(sessionId, { error: null });
  }, [box, sessionId]);

  const length = text.trim().length;
  // Said, and not a `maxLength`: that one cuts a long paste without a word.
  const tooLong =
    length > CHAT_MESSAGE_MAX
      ? `Too long to send: ${length.toLocaleString()} characters, and the limit is ${CHAT_MESSAGE_MAX.toLocaleString()}.`
      : null;
  const canSend = length > 0 && !tooLong && !sending;

  const send = async (setAside: boolean): Promise<void> => {
    const prompt = text.trim();
    if (!canSend || (obstacle && !setAside)) return;
    patchPromptDraft(sessionId, { sending: true, error: null });
    try {
      if (!running) await onStart();
      await api.terminalPrompt(sessionId, { text: prompt, setAside });
      patchPromptDraft(sessionId, { text: '', sending: false });
      if (mounted.current) onSent(prompt);
    } catch (err) {
      patchPromptDraft(sessionId, { sending: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  const starting = sending && (!running || box === null || box.state === 'starting');
  const wrong = tooLong ?? error;
  const said = wrong ?? (starting ? null : obstacle?.text);

  return (
    <div
      // A press here is for this box: the panel around it takes one as a way
      // into the terminal.
      onMouseDown={(e) => e.stopPropagation()}
      className="mb-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-raised)] shadow-lg transition-colors focus-within:border-[var(--accent-dim)] max-md:mx-2"
    >
      {(said || starting) && (
        <div
          role="status"
          className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border)] py-1.5 pr-2 pl-4 text-xs max-md:pl-3 max-md:text-[13px] ${
            starting ? 'text-[var(--text-dim)]' : wrong ? 'text-red-300' : 'text-amber-200/90'
          }`}
        >
          <span className="min-w-0 flex-1 basis-48">{starting ? 'Starting Claude…' : said}</span>
          {!starting && (
            <span className="flex flex-wrap items-center gap-1">
              {obstacle?.canSetAside && (
                <NoticeButton
                  onClick={() => void send(true)}
                  disabled={!canSend}
                  title="Claude puts that text back in the terminal once this has been sent"
                >
                  Set it aside and send
                </NoticeButton>
              )}
              {obstacle?.movedTo && (
                <Link to={`/session/${obstacle.movedTo}`} className={noticeButtonClass}>
                  Go to it
                </Link>
              )}
              {running && !tooLong && <NoticeButton onClick={onOpenTerminal}>Open the terminal</NoticeButton>}
            </span>
          )}
        </div>
      )}
      <div className="flex items-end gap-1 p-1.5">
        <textarea
          ref={area}
          value={text}
          rows={1}
          readOnly={sending}
          aria-label="Message Claude"
          placeholder={isWorking(live) ? 'Message Claude — it waits its turn' : 'Message Claude…'}
          onChange={(e) => patchPromptDraft(sessionId, { text: e.target.value, error: null })}
          onKeyDown={(e) => {
            // A phone's keyboard has no Shift+Enter, so there Enter breaks the
            // line and the button sends. `isComposing`: an Enter that accepts what
            // an input method suggests is not one that sends.
            if (e.key !== 'Enter' || e.shiftKey || mobile || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void send(false);
          }}
          className={`block min-w-0 flex-1 resize-none bg-transparent px-2.5 py-1 text-sm leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-dim)] max-md:py-2 max-md:text-base ${
            sending ? 'opacity-60' : ''
          }`}
        />
        <button
          type="button"
          onPointerDown={mobile ? pressFeedback : undefined}
          onClick={() => {
            void send(false);
            if (!mobile) area.current?.focus();
          }}
          disabled={!canSend || obstacle !== null}
          title={mobile ? undefined : 'Send (Enter)'}
          aria-label="Send"
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] transition-colors hover:brightness-110 disabled:cursor-default disabled:bg-[var(--bg-hover)] disabled:text-[var(--text-dim)] disabled:hover:brightness-100 max-md:size-10"
        >
          <ArrowIcon className={`size-4 max-md:size-5 ${sending ? 'animate-pulse' : ''}`} />
        </button>
      </div>
    </div>
  );
}

const noticeButtonClass =
  'inline-flex cursor-pointer items-center rounded-md border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40 max-md:min-h-10 max-md:px-3 max-md:text-[13px]';

function NoticeButton({
  children,
  ...button
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button type="button" {...button} className={noticeButtonClass}>
      {children}
    </button>
  );
}

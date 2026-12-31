import { useSyncExternalStore } from 'react';

/**
 * What has been written to a session and not sent yet, and how sending it goes.
 *
 * Here and not in the input, which comes and goes while a send is in flight: the
 * terminal is opened over it, or another session is looked at while Claude
 * starts. The input that comes back has to find the same send still going, and
 * not a text that has already gone.
 */
export interface PromptDraft {
  text: string;
  sending: boolean;
  /** Why the last send did not go. */
  error: string | null;
}

/** The text alone is kept across a reload, and only until it is sent. */
const keyOf = (sessionId: string): string => `terminalPrompt.${sessionId}`;

const drafts = new Map<string, PromptDraft>();
const listeners = new Set<() => void>();

function draftOf(sessionId: string): PromptDraft {
  let draft = drafts.get(sessionId);
  if (!draft) {
    draft = { text: localStorage.getItem(keyOf(sessionId)) ?? '', sending: false, error: null };
    drafts.set(sessionId, draft);
  }
  return draft;
}

export function patchPromptDraft(sessionId: string, patch: Partial<PromptDraft>): void {
  drafts.set(sessionId, { ...draftOf(sessionId), ...patch });
  // Only when it is the text that changes: another tab may be on the same session,
  // with a newer one.
  if (patch.text) localStorage.setItem(keyOf(sessionId), patch.text);
  else if (patch.text === '') localStorage.removeItem(keyOf(sessionId));
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePromptDraft(sessionId: string): PromptDraft {
  return useSyncExternalStore(subscribe, () => draftOf(sessionId));
}

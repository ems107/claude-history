import type { ShellInfo, ShellOpenRequest } from '@claude-history/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './client.ts';

export interface ShellsState {
  shells: ShellInfo[];
  blockedReason: string | null;
  selected: ShellInfo | null;
  select: (id: string) => void;
  open: (shell: ShellOpenRequest) => void;
  opening: boolean;
  close: (id: string) => void;
  /** Why the last one asked for could not be opened or closed. */
  error: string | null;
  refresh: () => void;
  /**
   * The shell this page has just opened or picked, which takes the keys. A new
   * object each time, so picking the one already shown gives them back to it.
   */
  focusRequest: { id: string } | null;
  /** Good for one time: left pending, it would take the focus whenever the panel came back. */
  focusTaken: () => void;
}

/** The PowerShells of one session. Kept fresh by `shells-changed` in `useEvents`. */
export function useShells(sessionId: string): ShellsState {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['shells', sessionId], queryFn: () => api.shells(sessionId) });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The page is not remounted between sessions, so an answer can arrive with
  // another one on screen — an elevated shell takes seconds to open.
  const onScreen = useRef(sessionId);
  onScreen.current = sessionId;
  useEffect(() => {
    setSelectedId(null);
    setFocusRequest(null);
    setError(null);
  }, [sessionId]);

  const select = useCallback((id: string) => {
    setSelectedId(id);
    setFocusRequest({ id });
  }, []);

  const focusTaken = useCallback(() => setFocusRequest(null), []);

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['shells', sessionId] }),
    [queryClient, sessionId],
  );
  const opening = useMutation({
    mutationFn: (asked: { sessionId: string; shell: ShellOpenRequest }) => api.openShell(asked.sessionId, asked.shell),
    onMutate: () => setError(null),
    onSuccess: async (shell) => {
      await queryClient.invalidateQueries({ queryKey: ['shells', shell.sessionId] });
      if (onScreen.current !== shell.sessionId) return;
      select(shell.id);
    },
    onError: (err: Error, asked) => {
      if (onScreen.current === asked.sessionId) setError(err.message);
    },
  });
  const { mutate: requestShell } = opening;
  const open = useCallback(
    (shell: ShellOpenRequest) => requestShell({ sessionId, shell }),
    [requestShell, sessionId],
  );
  const { mutate: requestClose } = useMutation({
    mutationFn: (asked: { sessionId: string; id: string }) => api.closeShell(asked.id),
    onMutate: () => setError(null),
    onSuccess: (_answer, asked) => queryClient.invalidateQueries({ queryKey: ['shells', asked.sessionId] }),
    onError: (err: Error, asked) => {
      if (onScreen.current === asked.sessionId) setError(err.message);
    },
  });

  const shells = query.data?.shells ?? [];
  const selected = shells.find((s) => s.id === selectedId) ?? shells.at(-1) ?? null;
  // Held once shown, or a shell opened from another window would take the place
  // of the one being typed into.
  const shownId = selected?.id ?? null;
  useEffect(() => {
    if (shownId) setSelectedId(shownId);
  }, [shownId]);
  return {
    shells,
    blockedReason: query.data?.blockedReason ?? null,
    selected,
    select,
    open,
    opening: opening.isPending && opening.variables.sessionId === sessionId,
    close: (id) => requestClose({ sessionId, id }),
    error,
    refresh: () => void refresh(),
    focusRequest,
    focusTaken,
  };
}

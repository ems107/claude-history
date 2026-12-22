import type { ShellInfo } from '@claude-history/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { api } from './client.ts';

/** What a shell is born at. The panel sends its real size the moment it attaches. */
const FIRST_SIZE = { cols: 100, rows: 30 };

export interface OpenShell {
  command?: string;
  messageUuid?: string;
  elevated?: boolean;
}

export interface ShellsState {
  shells: ShellInfo[];
  blockedReason: string | null;
  selected: ShellInfo | null;
  select: (id: string) => void;
  open: (shell: OpenShell) => void;
  opening: boolean;
  close: (id: string) => void;
  /** Why the last one asked for could not be opened or closed. */
  error: string | null;
  refresh: () => void;
  /** The shell this page has just opened, which is the one that takes the keys. */
  justOpened: string | null;
}

/** The PowerShells of one session. Kept fresh by `shells-changed` in `useEvents`. */
export function useShells(sessionId: string): ShellsState {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['shells', sessionId], queryFn: () => api.shells(sessionId) });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [justOpened, setJustOpened] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The page is not remounted between sessions.
  useEffect(() => {
    setSelectedId(null);
    setJustOpened(null);
    setError(null);
  }, [sessionId]);

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['shells', sessionId] }),
    [queryClient, sessionId],
  );
  const { mutate: open, isPending } = useMutation({
    mutationFn: (shell: OpenShell) => api.openShell(sessionId, { ...shell, ...FIRST_SIZE }),
    onMutate: () => setError(null),
    onSuccess: async (shell) => {
      await refresh();
      setSelectedId(shell.id);
      setJustOpened(shell.id);
    },
    onError: (err: Error) => setError(err.message),
  });
  const { mutate: close } = useMutation({
    mutationFn: (id: string) => api.closeShell(id),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err: Error) => setError(err.message),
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
    select: setSelectedId,
    open,
    opening: isPending,
    close,
    error,
    refresh: () => void refresh(),
    justOpened,
  };
}

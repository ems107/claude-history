import { useQuery } from '@tanstack/react-query';
import { api } from './client.ts';

/**
 * One file of this machine, read for a session. A hook of its own so that
 * whatever shows the same file shows the same read of it: the file viewer, and
 * the diff of an instruction file against what a session was given.
 */
export function useFileRead(sessionId: string, path: string) {
  return useQuery({ queryKey: ['file', sessionId, path], queryFn: () => api.fileRead(sessionId, path) });
}

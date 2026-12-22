import { createContext, useContext } from 'react';

/**
 * Running a block of a message in a PowerShell of this session.
 *
 * Provided around the conversation and not around an open subagent's
 * transcript: the folder a block runs in is read off its message, and an
 * agent's messages are in another file. Absent means no button.
 */
export type RunCode = (block: { command: string; messageUuid: string; elevated: boolean }) => void;

export const RunCodeContext = createContext<RunCode | null>(null);

export function useRunCode(): RunCode | null {
  return useContext(RunCodeContext);
}

import { createContext, useContext } from 'react';

/**
 * The address of one message, for the toolbar inside a bubble. A context
 * because only the page knows the route, and because the same `TurnList` draws
 * two transcripts with different anchors: the conversation's (`?msg=`) and an
 * open subagent's (`?agent=` with `?agentMsg=`), so each gets its own provider.
 *
 * Absent means the message has no address, and the button is not drawn.
 */
export type MessageLink = (uuid: string) => string;

export const MessageLinkContext = createContext<MessageLink | null>(null);

export function useMessageLink(): MessageLink | null {
  return useContext(MessageLinkContext);
}

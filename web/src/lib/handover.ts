/**
 * The session `/new` has just started and is handing over, so that its terminal
 * goes on being typed into where it was.
 *
 * In memory, and not in the router's state: that one stays with the history
 * entry, so coming back to the session or reloading it would hand it over again
 * and open a terminal that had been put away.
 */
export const handover: { sessionId: string | null } = { sessionId: null };

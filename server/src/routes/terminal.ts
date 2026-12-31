import type { TerminalPromptRequest, TerminalStartRequest, TerminalStatus } from '@claude-history/shared';
import { CHAT_MESSAGE_MAX, TERMINAL_MIN_COLS, TERMINAL_MIN_ROWS } from '@claude-history/shared';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { pasteable } from '../core/promptBox.ts';
import { UUID_RE } from '../core/scanner.ts';
import { isAuthenticated } from './auth.ts';
import { serveTerminalSocket } from '../util/terminalSocket.ts';

export function registerTerminalRoutes(app: FastifyInstance, ctx: AppContext): void {
  /**
   * Unknown to BOTH the index and the chat service, and only then a 404 — the
   * same rule `routes/chat.ts` keeps, and for the same reason: a session being
   * started from the app has a reserved id and a folder long before it has a
   * transcript, and that is exactly when its terminal is opened.
   */
  const missing = (id: string): boolean => !ctx.index.get(id) && !ctx.chat.knows(id);

  app.get<{ Params: { id: string } }>(
    '/api/sessions/:id/terminal',
    async (request, reply): Promise<TerminalStatus | void> => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
      if (missing(id)) return reply.code(404).send({ error: 'Session not found' });
      return ctx.terminals.status(id);
    },
  );

  app.post<{ Params: { id: string }; Body: TerminalStartRequest }>(
    '/api/sessions/:id/terminal',
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
      if (missing(id)) return reply.code(404).send({ error: 'Session not found' });
      const cols = Number(request.body?.cols ?? TERMINAL_MIN_COLS);
      const rows = Number(request.body?.rows ?? TERMINAL_MIN_ROWS);
      // Not local-only, deliberately: the task is what made elevation silent,
      // and a start that raises no dialog has no desktop it needs to be at.
      const elevated = request.body?.elevated === true;
      try {
        await ctx.terminals.open(id, cols, rows, elevated);
        return { ok: true };
      } catch (err) {
        // 409 like the composer's: every refusal here is a state of the machine
        // — the feature is off, the folder is gone, a terminal already holds it
        // — and the message IS `blockedReason`, so the button and the endpoint
        // never disagree about why.
        return reply.code(409).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  /**
   * A prompt written in the page, sent through the terminal's prompt box. A POST
   * and not a frame of the socket because it can be refused, and the reason has to
   * reach the box it was written in.
   */
  app.post<{ Params: { id: string }; Body: Partial<TerminalPromptRequest> | null }>(
    '/api/sessions/:id/terminal/prompt',
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
      if (missing(id)) return reply.code(404).send({ error: 'Session not found' });
      const text = typeof request.body?.text === 'string' ? pasteable(request.body.text) : '';
      if (!text) return reply.code(400).send({ error: 'There is nothing to send.' });
      if (text.length > CHAT_MESSAGE_MAX) {
        return reply.code(400).send({
          error: `The message is too long (${String(text.length)} characters, and the limit is ${String(CHAT_MESSAGE_MAX)}).`,
        });
      }
      try {
        await ctx.terminals.sendPrompt(id, text, request.body?.setAside === true);
        return { ok: true };
      } catch (err) {
        return reply.code(409).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // Closing something that is not open is not an error, exactly as with
  // `/chat/stop`: the button may have been pressed twice, or the CLI may have
  // exited between the render and the click.
  app.post<{ Params: { id: string } }>('/api/sessions/:id/terminal/stop', async (request, reply) => {
    const { id } = request.params;
    if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
    ctx.terminals.close(id);
    return { ok: true };
  });

  /**
   * The socket. It only ever ATTACHES: starting is the POST above, so a refusal
   * arrives as a status code with a sentence rather than as a socket that opens
   * and immediately closes for reasons nobody can read.
   *
   * Three things guard it, and the third is the one that is easy to miss:
   *
   * - the session hook in `app.ts` runs on an upgrade like on any other GET, so
   *   a remote browser without a cookie never gets here;
   * - the id is validated and must be one the index or a reservation knows;
   * - **same-origin is checked in `serveTerminalSocket`**, because the global hook deliberately
   *   exempts GET — a plain-HTTP page sends neither `Sec-Fetch-Site` nor
   *   `Origin` on an ordinary same-origin GET, so asking there would refuse our
   *   own reads. A WebSocket upgrade is different: a browser always sends
   *   `Origin` on one, so its absence is meaningful and `isSameOrigin` gives the
   *   right answer for exactly this shape of request.
   */
  app.get<{ Params: { id: string } }>(
    '/api/sessions/:id/terminal/ws',
    { websocket: true },
    (socket, request) => {
      const { id } = request.params;
      const unknown = !UUID_RE.test(id) || missing(id) ? 'Session not found.' : null;
      serveTerminalSocket(socket, request, ctx.terminals, id, unknown, () => isAuthenticated(ctx, request));
    },
  );
}

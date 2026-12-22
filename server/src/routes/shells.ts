import type { SessionShellsResponse, ShellInfo, ShellOpenRequest } from '@claude-history/shared';
import { TERMINAL_MIN_COLS, TERMINAL_MIN_ROWS } from '@claude-history/shared';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { UUID_RE } from '../core/scanner.ts';
import { serveTerminalSocket } from '../util/terminalSocket.ts';

/**
 * The PowerShells of a session.
 *
 * Open to a signed-in remote browser, elevated ones included once administrator
 * terminals are on. The command comes from the request, and checking it against
 * the transcript would buy nothing: the socket below takes whatever is typed.
 */
export function registerShellRoutes(app: FastifyInstance, ctx: AppContext): void {
  const missing = (id: string): boolean => !ctx.index.get(id) && !ctx.chat.knows(id);

  app.get<{ Params: { id: string } }>(
    '/api/sessions/:id/shells',
    async (request, reply): Promise<SessionShellsResponse | void> => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
      if (missing(id)) return reply.code(404).send({ error: 'Session not found' });
      return {
        shells: ctx.shells.list(id),
        blockedReason: ctx.shells.blockedReason(id),
        elevatedBlockedReason: ctx.shells.elevatedBlockedReason(id),
      };
    },
  );

  app.post<{ Params: { id: string }; Body: Partial<ShellOpenRequest> | undefined }>(
    '/api/sessions/:id/shells',
    async (request, reply): Promise<ShellInfo | void> => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
      if (missing(id)) return reply.code(404).send({ error: 'Session not found' });
      const { command, messageUuid, elevated, cols, rows } = request.body ?? {};
      if (command !== undefined && (typeof command !== 'string' || !command.trim() || command.includes('\0'))) {
        return reply.code(400).send({ error: 'There is nothing to run in this block.' });
      }
      if (messageUuid !== undefined && (typeof messageUuid !== 'string' || !UUID_RE.test(messageUuid))) {
        return reply.code(400).send({ error: 'Invalid message id' });
      }
      try {
        return await ctx.shells.open({
          sessionId: id,
          command: command ?? null,
          messageUuid: messageUuid ?? null,
          elevated: elevated === true,
          cols: Number(cols ?? TERMINAL_MIN_COLS),
          rows: Number(rows ?? TERMINAL_MIN_ROWS),
        });
      } catch (err) {
        return reply.code(409).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post<{ Params: { shellId: string } }>('/api/shells/:shellId/close', async (request) => {
    ctx.shells.close(request.params.shellId);
    return { ok: true };
  });

  app.get<{ Params: { shellId: string } }>('/api/shells/:shellId/ws', { websocket: true }, (socket, request) => {
    const { shellId } = request.params;
    serveTerminalSocket(socket, request, ctx.shells, shellId, ctx.shells.has(shellId) ? null : 'This PowerShell is no longer open.');
  });
}

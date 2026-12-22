import type { LoadedContextResponse } from '@claude-history/shared';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { loadedContext } from '../core/loadedContext.ts';
import { createLogger } from '../core/logger.ts';
import { UUID_RE } from '../core/scanner.ts';
import { isSameOrigin } from '../util/sameOrigin.ts';

const log = createLogger('loaded');

/**
 * What a session was given to work with (`LoadedContextResponse`).
 *
 * It reads files outside `~/.claude` — the instruction files the transcript
 * names, the skills of the session's project — so it carries its own same-origin
 * check, as every GET that does. **The client sends no path**: the ones it reads
 * come from the transcript and from the index.
 */
export function registerLoadedRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get<{ Params: { id: string } }>(
    '/api/sessions/:id/loaded',
    async (request, reply): Promise<LoadedContextResponse | void> => {
      const { id } = request.params;
      if (!isSameOrigin(request)) {
        log.warn('refused a cross-origin read of the loaded context', { session: id });
        return reply.code(403).send({ error: 'Cross-origin requests are not allowed.' });
      }
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
      const summary = ctx.index.get(id);
      const scanned = ctx.index.getScanned(id);
      if (!summary || !scanned) return reply.code(404).send({ error: 'Session not found' });
      return loadedContext(scanned.filePath, summary.projectPath, ctx.config.dataRoot);
    },
  );
}

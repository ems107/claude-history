import type { TerminalClientMessage } from '@claude-history/shared';
import type { FastifyRequest } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import { createLogger } from '../core/logger.ts';
import type { TerminalClient } from '../core/terminalScreen.ts';
import { isSameOrigin } from './sameOrigin.ts';

const log = createLogger('terminal');

/**
 * A frame larger than this is not a keystroke and not a paste anyone made — it
 * is something wrong at the other end. Bounded so one socket cannot make the
 * server hold an arbitrary string.
 */
const MAX_INPUT_BYTES = 64 * 1024;

/** Final: the browser does not retry it. */
const CLOSE_REFUSED = 1008;
/**
 * Not final, so the browser does retry: this socket carries the cookie it was
 * opened with, and another tab may have signed in again since.
 */
const CLOSE_SIGNED_OUT = 4401;

/** Whatever keeps terminals by id: the embedded ones, or the shells. */
interface TerminalHost {
  attach(id: string, client: TerminalClient): () => void;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
}

/**
 * Wires one browser socket to one terminal.
 *
 * `unknown` is why there is nothing to attach to, or null. It is closed with
 * 1008 like a cross-origin request, which is what stops the browser retrying.
 *
 * `allowed` is asked for every frame in both directions and not only at the
 * upgrade: a socket stays open for hours, and signing every device out has to
 * reach the one with a terminal already on its screen.
 */
export function serveTerminalSocket(
  socket: WebSocket,
  request: FastifyRequest,
  host: TerminalHost,
  id: string,
  unknown: string | null,
  allowed: () => boolean,
): void {
  const refuse = (reason: string, code = CLOSE_REFUSED): void => {
    try {
      socket.send(JSON.stringify({ t: 'error', message: reason }));
    } catch {
      // Already gone.
    }
    socket.close(code, reason.slice(0, 120));
  };

  if (!isSameOrigin(request)) {
    log.warn(`refused a cross-origin terminal socket for ${id}`, { origin: request.headers.origin ?? null });
    refuse('Cross-origin requests are not allowed.');
    return;
  }
  if (unknown) {
    refuse(unknown);
    return;
  }

  const usable = (): boolean => {
    if (socket.readyState !== socket.OPEN) return false;
    if (allowed()) return true;
    log.warn(`cut off a terminal socket for ${id}: its browser is no longer signed in`);
    refuse('Sign in again to use this terminal.', CLOSE_SIGNED_OUT);
    return false;
  };

  const detach = host.attach(id, {
    sendBytes: (data) => {
      if (usable()) socket.send(data, { binary: true });
    },
    sendJson: (message) => {
      if (usable()) socket.send(JSON.stringify(message));
    },
  });

  socket.on('message', (raw: Buffer) => {
    if (raw.length > MAX_INPUT_BYTES || !usable()) return;
    let msg: TerminalClientMessage;
    try {
      msg = JSON.parse(raw.toString('utf8')) as TerminalClientMessage;
    } catch {
      return; // a frame we cannot read is a frame we ignore
    }
    if (msg.t === 'i' && typeof msg.d === 'string') host.write(id, msg.d);
    else if (msg.t === 'r') host.resize(id, Number(msg.cols), Number(msg.rows));
  });

  // Detaching is NOT closing: the PTY outlives the browser on purpose, so a
  // closed tab loses the view and nothing else.
  socket.on('close', detach);
  socket.on('error', detach);
}

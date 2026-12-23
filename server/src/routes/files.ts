import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_SCRATCHPAD_ENTRIES,
  MAX_STAT_PATHS,
  MAX_TREE_ENTRIES,
  type FileOpenRequest,
  type FileOpenResponse,
  type FileReadResponse,
  type FileStatEntry,
  type FileStatsRequest,
  type FileStatsResponse,
  type FileTreeEntry,
  type FileTreeResponse,
  type ScratchpadEntry,
  type ScratchpadResponse,
} from '@claude-history/shared';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { createLogger } from '../core/logger.ts';
import { UUID_RE } from '../core/scanner.ts';
import { openFile, openFileInVsCode, openInExplorer, revealInExplorer } from '../util/launcher.ts';
import { isSameOrigin } from '../util/sameOrigin.ts';

const log = createLogger('files');

/** Enough for any source file worth reading in a panel; a 300 MB log is not. */
const MAX_BYTES = 2 * 1024 * 1024;
/** A NUL in the head is the classic "this is not text" test. */
const SNIFF_BYTES = 8 * 1024;
/**
 * Generous for a 4K screenshot — the ones in this corpus run from 6 KB to
 * 160 KB. Over it the answer is 413 and never a truncated image: half a PNG
 * draws as a broken one, and a reader reads that as "the file is gone".
 */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * What `/api/files/image` will serve, and the content type it serves it as.
 *
 * OUR list, keyed on the extension — never the `media_type` the transcript
 * carries. That field is written by another process into a file we only ever
 * read, and echoing it back as a header would turn this into arbitrary content
 * served from our own origin.
 *
 * `svg` is absent deliberately. An SVG is a document that can carry script, and
 * `image/svg+xml` from `127.0.0.1:7433` is same-origin script execution reached
 * from a transcript. The panel shows one as the XML it is, which is also more
 * useful.
 */
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
};

type Resolved = { ok: true; path: string } | { ok: false; code: number; error: string };

/**
 * Turn a reference written in a transcript into an absolute path.
 *
 * The base is the session's project path taken from the INDEX, never from the
 * request — the same model as `/api/sessions/:id/resume`. It is the launch cwd,
 * so a relative reference written after Claude `cd`'d somewhere else resolves to
 * a file that is not there; that is reported as "not found" with the base named,
 * which is all anybody can honestly say about it.
 */
function resolveRef(ctx: AppContext, session: string, ref: string): Resolved {
  if (!UUID_RE.test(session)) return { ok: false, code: 400, error: 'Invalid session id' };
  if (typeof ref !== 'string' || !ref.trim()) return { ok: false, code: 400, error: 'Invalid path' };
  const summary = ctx.index.get(session);
  if (!summary) return { ok: false, code: 404, error: 'Session not found' };
  // A NUL in a path is never anything but an attempt to cut one short.
  if (ref.includes('\0')) return { ok: false, code: 400, error: 'Invalid path' };
  // `~/.claude/settings.json` is written constantly in these transcripts and
  // means the home directory to everyone who reads it. Resolved against the
  // project it becomes `<project>\~\.claude\settings.json`, which exists
  // nowhere — a "not found" for a file that is right there.
  const expanded = /^~[\\/]/.test(ref) ? path.join(os.homedir(), ref.slice(2)) : ref;
  return { ok: true, path: path.resolve(summary.projectPath, expanded) };
}

/**
 * `Content-Disposition` for a file saved under its own name.
 *
 * Only the `filename*` form, which every browser this app supports reads: a
 * header is Latin-1, so a plain `filename=` could not carry `añadir.sql` or a
 * quote. The four characters `encodeURIComponent` leaves alone are not allowed
 * in that form either.
 */
function attachmentNamed(name: string): string {
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename*=UTF-8''${encoded}`;
}

export function registerFileRoutes(app: FastifyInstance, ctx: AppContext): void {
  /**
   * Read one local file for the viewer panel.
   *
   * It reads outside `~/.claude`, wherever a transcript points, so it carries its
   * own same-origin check: the global hook in app.ts guards only the methods
   * that change state, and a GET that can read any file the user can read has
   * no business answering a page that is not ours. (A cross-origin fetch could
   * not read the reply anyway — this is about not doing the work at all.)
   */
  app.get<{ Querystring: { session?: string; path?: string } }>(
    '/api/files/read',
    async (request, reply): Promise<FileReadResponse | void> => {
      if (!isSameOrigin(request)) {
        log.warn('refused a cross-origin file read', { path: request.query.path });
        return reply.code(403).send({ error: 'Cross-origin requests are not allowed.' });
      }
      const resolved = resolveRef(ctx, request.query.session ?? '', request.query.path ?? '');
      if (!resolved.ok) return reply.code(resolved.code).send({ error: resolved.error });
      const file = resolved.path;

      let stat: Awaited<ReturnType<typeof fsp.stat>>;
      try {
        stat = await fsp.stat(file);
      } catch (err) {
        // Missing is a state the panel draws (it still offers the folder), not
        // an error: 200 with `exists: false`.
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          log.debug(`file not found: ${file}`);
          return {
            path: file,
            exists: false,
            isDirectory: false,
            sizeBytes: 0,
            modifiedAt: null,
            text: null,
            truncated: false,
            binary: false,
          };
        }
        log.warn(`could not stat ${file}: ${String(err)}`);
        return {
          path: file,
          exists: true,
          isDirectory: false,
          sizeBytes: 0,
          modifiedAt: null,
          text: null,
          truncated: false,
          binary: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      const base: FileReadResponse = {
        path: file,
        exists: true,
        isDirectory: stat.isDirectory(),
        sizeBytes: stat.size,
        modifiedAt: new Date(stat.mtimeMs).toISOString(),
        text: null,
        truncated: false,
        binary: false,
      };
      if (base.isDirectory) return base;

      try {
        const fh = await fsp.open(file, 'r');
        try {
          const len = Math.min(stat.size, MAX_BYTES);
          const buf = Buffer.alloc(len);
          if (len > 0) await fh.read(buf, 0, len, 0);
          if (buf.subarray(0, SNIFF_BYTES).includes(0)) {
            log.debug(`binary file: ${file} (${stat.size} bytes)`);
            return { ...base, binary: true };
          }
          const truncated = stat.size > len;
          let text = buf.toString('utf8');
          // The cut lands wherever MAX_BYTES falls, which is usually inside a
          // character; the decoder leaves a replacement mark there and it is
          // the one place it cannot be part of the file.
          if (truncated) text = text.replace(/\uFFFD+$/, '');
          if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
          log.debug(`read ${file} (${stat.size} bytes${truncated ? ', truncated' : ''})`);
          return { ...base, text, truncated };
        } finally {
          await fh.close();
        }
      } catch (err) {
        log.warn(`could not read ${file}: ${String(err)}`);
        return { ...base, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  /**
   * The bytes of one image, for an `<img src>`.
   *
   * `/api/files/read` cannot do this and could not be made to: a PNG has NUL
   * bytes in its signature, so it is structurally a `binary: true` with no bytes
   * — and an `<img>` needs a URL the browser fetches itself, not a field in a
   * JSON reply. Nor can the bytes ride along in the conversation: `SendUserFile`
   * keeps none of them in the transcript, so the payload would have to read disk
   * on every parse, and a live session re-parses on every SSE event.
   *
   * Same `resolveRef` and same own `isSameOrigin` as the read route above, for
   * the same reason. It holds for an `<img>` too, which is what makes this safe
   * to point one at: a subresource of our own page sends
   * `Sec-Fetch-Site: same-origin`, and a foreign page embedding the same URL
   * sends `cross-site` and gets 403.
   *
   * **On a page served over plain HTTP that last sentence stops being true** —
   * `Sec-Fetch-*` only reaches trustworthy origins, and an `<img>` sends no
   * `Origin`, so neither embed can be told from the other. What is left is that
   * a foreign page cannot read the pixels (a cross-origin image taints the
   * canvas), only learn that a path exists. Named in
   * [AI_REMOTE_ACCESS.md](../../../docs/AI_REMOTE_ACCESS.md) rather than fixed:
   * the fix is HTTPS.
   *
   * Unlike the read route this answers 404 for a missing file rather than a 200
   * saying so. The consumer is an `<img>`: it has no state to draw, only
   * `onError`. The scratchpad these files live in is swept, so that is an
   * ordinary answer here and not a failure.
   */
  app.get<{ Querystring: { session?: string; path?: string } }>(
    '/api/files/image',
    async (request, reply): Promise<void> => {
      if (!isSameOrigin(request)) {
        log.warn('refused a cross-origin image read', { path: request.query.path });
        return reply.code(403).send({ error: 'Cross-origin requests are not allowed.' });
      }
      const resolved = resolveRef(ctx, request.query.session ?? '', request.query.path ?? '');
      if (!resolved.ok) return reply.code(resolved.code).send({ error: resolved.error });
      const file = resolved.path;

      const ext = /\.([A-Za-z0-9]+)$/.exec(file)?.[1].toLowerCase() ?? '';
      const contentType = IMAGE_TYPES[ext];
      if (!contentType) {
        // Not 404: the file may be right there. "We do not serve this" is a
        // different fact, and the panel says which one it got.
        return reply.code(415).send({ error: `Not an image this app will serve: .${ext || '(no extension)'}` });
      }

      let stat: Awaited<ReturnType<typeof fsp.stat>>;
      try {
        stat = await fsp.stat(file);
      } catch {
        log.debug(`image not found: ${file}`);
        return reply.code(404).send({ error: `File no longer exists: ${file}` });
      }
      if (stat.isDirectory()) return reply.code(404).send({ error: `Not a file: ${file}` });
      if (stat.size > MAX_IMAGE_BYTES) {
        return reply.code(413).send({ error: `Image is ${String(stat.size)} bytes, over the ${String(MAX_IMAGE_BYTES)} limit.` });
      }

      // Revalidated rather than cached: the scratchpad is temporary and
      // rewritable, which is the same reason the panel puts `modifiedAt` on
      // screen. The tag makes the zoom overlay free — it mounts a SECOND `<img>`
      // on the same src.
      const etag = `"${String(stat.size)}-${String(Math.floor(stat.mtimeMs))}"`;
      reply.header('Cache-Control', 'no-cache').header('ETag', etag).header('X-Content-Type-Options', 'nosniff');
      if (request.headers['if-none-match'] === etag) return reply.code(304).send();

      try {
        const buf = await fsp.readFile(file);
        log.debug(`served ${file} (${String(buf.length)} bytes, ${contentType})`);
        return reply.type(contentType).send(buf);
      } catch (err) {
        log.warn(`could not read image ${file}: ${String(err)}`);
        return reply.code(500).send({ error: `Failed to read: ${String(err)}` });
      }
    },
  );

  /**
   * The whole file, to keep: what the panel's Download link points at.
   *
   * The only read here with no size cap, because the two above have one: a file
   * they cut or refuse is exactly the one somebody needs to take away, and from
   * another machine "Open file" is refused too. So it is streamed — a
   * scratchpad really does hold files of 100 MB and more.
   *
   * **Always an attachment, always `application/octet-stream`.** This serves any
   * file at all from our own origin, `.html` and `.svg` included, and one drawn
   * instead of saved would be a script of somebody else's running as this app.
   *
   * It answers a signed-in browser anywhere, like every other read here, and
   * carries its own `isSameOrigin` for the reason they do.
   */
  app.get<{ Querystring: { session?: string; path?: string } }>(
    '/api/files/download',
    async (request, reply): Promise<void> => {
      if (!isSameOrigin(request)) {
        log.warn('refused a cross-origin file download', { path: request.query.path });
        return reply.code(403).send({ error: 'Cross-origin requests are not allowed.' });
      }
      const resolved = resolveRef(ctx, request.query.session ?? '', request.query.path ?? '');
      if (!resolved.ok) return reply.code(resolved.code).send({ error: resolved.error });
      const file = resolved.path;

      // Opened first and measured through the handle: measured by path, a file
      // replaced in between would go out under the old one's size, cut short and
      // reported as complete. And before anything is answered, so one that will
      // not open is a 500 with its reason.
      let fh: Awaited<ReturnType<typeof fsp.open>> | undefined;
      let stat: Awaited<ReturnType<typeof fsp.stat>>;
      try {
        fh = await fsp.open(file, 'r');
        stat = await fh.stat();
      } catch (err) {
        await fh?.close();
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          log.debug(`nothing to download: ${file}`);
          return reply.code(404).send({ error: `File no longer exists: ${file}` });
        }
        log.warn(`could not open ${file} to download it: ${String(err)}`);
        return reply.code(500).send({ error: `Failed to read: ${String(err)}` });
      }
      if (!stat.isFile()) {
        await fh.close();
        return reply.code(404).send({ error: `Not a file: ${file}` });
      }

      reply
        .type('application/octet-stream')
        .header('Content-Disposition', attachmentNamed(path.basename(file)))
        .header('Content-Length', stat.size)
        .header('Cache-Control', 'no-store')
        .header('X-Content-Type-Options', 'nosniff');
      log.info(`sending ${file} as a download (${String(stat.size)} bytes)`);
      if (stat.size === 0) {
        await fh.close();
        return reply.send('');
      }
      // Stops at the size just announced: a live transcript or a log goes on
      // growing while it is read, and bytes past `Content-Length` are a
      // protocol error rather than a longer file.
      const body = fh.createReadStream({ start: 0, end: stat.size - 1 });
      // One that SHRINKS ends short of it with no error, and the browser would
      // wait for the rest until the idle connection times out. Closing it is the
      // only way left to say so: the headers are gone.
      body.on('end', () => {
        if (body.bytesRead >= stat.size) return;
        log.warn(`${file} got shorter while it was being downloaded: sent ${String(body.bytesRead)} of ${String(stat.size)} bytes`);
        reply.raw.destroy();
      });
      return reply.send(body);
    },
  );

  /**
   * What the disk says about a batch of paths: `stat` and nothing else.
   *
   * It exists for one question the transcript cannot answer. A delivery's files
   * live in the session's temp scratchpad, which Windows sweeps, so a panel
   * listing everything a session ever handed over is mostly a list of paths that
   * may or may not still be there — and a list of dead links that does not say
   * so is worse than no list. `size` and `media_type` in the transcript are what
   * was SENT; only this says what is there now.
   *
   * One request for the whole panel, deliberately. Per row it would be a fetch
   * per file every time the panel opened, which is the same trade the delivery
   * card refuses when it declines to draw thumbnails.
   *
   * A POST for a pure read, also deliberately: these are absolute scratchpad
   * paths of 130–400 characters, and a session's worth of them in a query string
   * runs at Node's request-line limit, whose failure is an opaque 431. The method
   * is what earns it the global same-origin hook (`app.ts`) instead of the
   * private `isSameOrigin` the two GETs above need — on a GET the absence of
   * `Origin` means nothing, on a POST it means plenty. It opens nothing on the
   * server's desktop, so it is NOT in `localOnlyRoutes` and works from a signed-in
   * browser elsewhere, like every other read.
   */
  app.post<{ Body: FileStatsRequest }>(
    '/api/files/stats',
    async (request, reply): Promise<FileStatsResponse | void> => {
      const body = request.body ?? ({} as FileStatsRequest);
      const session = body.session ?? '';
      const refs = body.paths;
      if (!Array.isArray(refs)) return reply.code(400).send({ error: 'paths must be an array' });
      // The cap is what keeps this from being a filesystem scanner. No panel is
      // anywhere near it — the busiest session in this corpus delivered 5 files.
      if (refs.length > MAX_STAT_PATHS) {
        return reply.code(400).send({ error: `At most ${String(MAX_STAT_PATHS)} paths per request.` });
      }
      // The session is the only thing worth refusing the whole batch over: it is
      // what every path is resolved against, so a bad one makes every answer
      // meaningless rather than one of them wrong.
      if (!UUID_RE.test(session)) return reply.code(400).send({ error: 'Invalid session id' });
      if (!ctx.index.get(session)) return reply.code(404).send({ error: 'Session not found' });

      // Statted once per distinct REF, answered once per path asked about: a
      // panel that lists the same file in two sections must still get two rows
      // it can join by identity. Keyed on the raw string rather than on a
      // normalised one, because the key has to be what the answer is stamped
      // with — two spellings of one path is two stats, and that is cheap.
      const seen = new Map<string, Promise<Omit<FileStatEntry, 'ref'>>>();
      const stat = async (ref: string): Promise<Omit<FileStatEntry, 'ref'>> => {
        const resolved = resolveRef(ctx, session, ref);
        if (!resolved.ok) {
          return { path: ref, exists: false, isDirectory: false, sizeBytes: 0, modifiedAt: null, error: resolved.error };
        }
        const file = resolved.path;
        try {
          const s = await fsp.stat(file);
          return {
            path: file,
            exists: true,
            isDirectory: s.isDirectory(),
            sizeBytes: s.size,
            modifiedAt: new Date(s.mtimeMs).toISOString(),
          };
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          const gone = code === 'ENOENT' || code === 'ENOTDIR';
          return {
            path: file,
            exists: false,
            isDirectory: false,
            sizeBytes: 0,
            modifiedAt: null,
            // Missing is the ordinary answer here and says nothing worth
            // repeating; anything else is a finding and keeps its own words.
            ...(gone ? {} : { error: err instanceof Error ? err.message : String(err) }),
          };
        }
      };

      const files = await Promise.all(
        refs.map(async (ref): Promise<FileStatEntry> => {
          const key = typeof ref === 'string' ? ref : String(ref);
          let pending = seen.get(key);
          if (!pending) {
            pending = stat(key);
            seen.set(key, pending);
          }
          return { ref: key, ...(await pending) };
        }),
      );
      // One line for the batch, not one per file: this runs every time a panel
      // opens and the interesting number is how much of it is still there.
      log.debug(`statted ${String(files.length)} path(s), ${String(files.filter((f) => f.exists).length)} present`);
      return { files };
    },
  );

  /**
   * Hand a file to the shell: its own association, Explorer with it selected,
   * or VS Code at a line. State-changing, so the global same-origin hook
   * already covers it — a page that is not ours must not be able to launch
   * anything on this machine.
   */
  app.post<{ Body: FileOpenRequest }>(
    '/api/files/open',
    async (request, reply): Promise<FileOpenResponse | void> => {
      const body = request.body ?? ({} as FileOpenRequest);
      const target = body.target;
      if (target !== 'file' && target !== 'folder' && target !== 'vscode') {
        return reply.code(400).send({ error: 'target must be file, folder or vscode' });
      }
      const resolved = resolveRef(ctx, body.session ?? '', body.path ?? '');
      if (!resolved.ok) return reply.code(resolved.code).send({ error: resolved.error });
      const file = resolved.path;

      try {
        await fsp.stat(file);
      } catch {
        return reply.code(404).send({ error: `File no longer exists: ${file}` });
      }

      try {
        if (target === 'file') {
          await openFile(file);
          log.info(`opened ${file}`);
          return { ok: true };
        }
        if (target === 'vscode') {
          await openFileInVsCode(file, body.line);
          log.info(`opened ${file} in VS Code${body.line ? ` at line ${body.line}` : ''}`);
          return { ok: true };
        }
        // A folder reference has nothing to select; a file does.
        const stat = await fsp.stat(file);
        if (stat.isDirectory()) {
          await openInExplorer(file);
          log.info(`opened folder ${file}`);
          return { ok: true };
        }
        const selected = await revealInExplorer(file);
        log.info(`revealed ${file}${selected ? '' : ' (folder only — /select failed)'}`);
        return { ok: true, selected };
      } catch (err) {
        log.warn(`could not open ${file}: ${String(err)}`);
        return reply.code(500).send({ error: `Failed to open: ${String(err)}` });
      }
    },
  );

  /**
   * Everything in one session's scratchpad, as a flat depth-first walk.
   *
   * The other reads here follow a path a TRANSCRIPT named. This one enumerates
   * a directory, which is the app looking around on its own initiative, so it
   * is the strictest resolution in this file rather than the loosest: the
   * client sends no path at all. The root is composed from `os.tmpdir()`, the
   * session's `encodedDir` — Claude Code names the temp folder with the same
   * slug it names the `~/.claude/projects` one, so this is the index's own
   * string rather than a re-implementation of its encoding — and the session
   * id. There is nothing in the request for a `..` to hide in.
   *
   * The walk is capped (`MAX_SCRATCHPAD_ENTRIES`) for the reason the stat batch
   * is: real scratchpads hold unpacked toolchains and browser profiles, and a
   * listing with no ceiling is a filesystem scanner with a friendly name.
   *
   * A GET, so it carries its own `isSameOrigin` — the hook in `app.ts` guards
   * only the methods that change state. It opens nothing on this desktop, so it
   * is NOT in `localOnlyRoutes` and answers a signed-in browser anywhere, like
   * every other read here.
   */
  app.get<{ Params: { id: string } }>(
    '/api/sessions/:id/scratchpad',
    async (request, reply): Promise<ScratchpadResponse | void> => {
      if (!isSameOrigin(request)) {
        log.warn('refused a cross-origin scratchpad listing', { session: request.params.id });
        return reply.code(403).send({ error: 'Cross-origin requests are not allowed.' });
      }
      const id = request.params.id;
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
      const summary = ctx.index.get(id);
      if (!summary) return reply.code(404).send({ error: 'Session not found' });

      const root = path.join(os.tmpdir(), 'claude', summary.encodedDir, id, 'scratchpad');
      const entries: ScratchpadEntry[] = [];
      let truncated = false;

      /**
       * One directory, then each of its subdirectories.
       *
       * `count` is what `readdir` saw, not what the walk listed, so a folded row
       * and a row the cap cut short both say how much is really under them.
       * `error` is hung on the row ABOVE by the caller: a folder that refuses to
       * open is a fact about that folder, and it has no row of its own to carry.
       */
      const visit = async (dir: string, depth: number): Promise<{ error: string | null; count: number }> => {
        let dirents;
        try {
          dirents = await fsp.readdir(dir, { withFileTypes: true });
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err), count: 0 };
        }
        // Folders first, then by name — what a file manager does, and what puts
        // the thing a person came looking for above the noise.
        dirents.sort((a, b) => {
          const da = a.isDirectory() ? 0 : 1;
          const db = b.isDirectory() ? 0 : 1;
          if (da !== db) return da - db;
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        });
        for (const d of dirents) {
          if (entries.length >= MAX_SCRATCHPAD_ENTRIES) {
            truncated = true;
            break;
          }
          const full = path.join(dir, d.name);
          // A junction or a symlink is listed and never walked: Windows temp
          // folders collect them, and one cycle would spend the whole cap going
          // round it. `isDirectory()` is already false for a link (a Dirent
          // reflects `lstat`), so this is the belt to that braces.
          const isDirectory = d.isDirectory() && !d.isSymbolicLink();
          const entry: ScratchpadEntry = {
            path: full,
            name: d.name,
            depth,
            isDirectory,
            sizeBytes: null,
            modifiedAt: null,
            childCount: null,
          };
          if (!isDirectory) {
            try {
              const s = await fsp.lstat(full);
              entry.sizeBytes = s.size;
              entry.modifiedAt = new Date(s.mtimeMs).toISOString();
            } catch (err) {
              // The row stays: something IS there, we just cannot measure it.
              entry.error = err instanceof Error ? err.message : String(err);
            }
          }
          entries.push(entry);
          if (isDirectory) {
            const below = await visit(full, depth + 1);
            entry.childCount = below.error === null ? below.count : null;
            if (below.error !== null) entry.error = below.error;
          }
        }
        return { error: null, count: dirents.length };
      };

      const top = await visit(root, 0);
      // Gone is the ordinary end of a scratchpad — Windows sweeps it — so it is
      // a 200 the panel draws rather than a 404, and `root` is answered either
      // way because it is what the panel's own button opens.
      //
      // Three outcomes and not two, which is why `exists` is not simply "the
      // walk succeeded": a root that is THERE but refuses to open is neither
      // gone nor listed, and saying `exists: false` about it would be the one
      // untrue answer this endpoint can give. It reports the folder as present
      // with nothing in it, and the log carries the reason — because that case
      // is a finding, where a swept folder is not.
      const gone = top.error !== null && /ENOENT|ENOTDIR|no such file/i.test(top.error);
      if (top.error !== null && !gone) log.warn(`could not list scratchpad ${root}: ${top.error}`);
      const exists = !gone;
      log.debug(
        `scratchpad ${id}: ${
          top.error === null
            ? `${String(entries.length)} entr${entries.length === 1 ? 'y' : 'ies'}`
            : gone
              ? 'not there'
              : 'there but unreadable'
        }${truncated ? ' (capped)' : ''}`,
      );
      return { root, exists, entries, truncated };
    },
  );

  /**
   * ONE LEVEL of the session's project folder, for the tree in the Files panel.
   *
   * The scratchpad above walks its whole folder because that one is ours — a
   * temp directory this app's own sessions filled, and small. This is
   * somebody's project, which holds `node_modules`: a recursive listing of it
   * would be a filesystem scanner with a friendly name, and the cap would be
   * spent on the deep end of a tree nobody asked to see. So the client asks for
   * one directory and expands under demand, which is also what makes the first
   * paint instant however large the project is.
   *
   * The path comes from the request and is resolved against the index's own
   * `projectPath`, exactly as `resolveRef` does for a file — the difference is
   * that an EMPTY path is legal here and means the project root, which a file
   * reference can never mean.
   *
   * A GET, so it carries its own `isSameOrigin`: the hook in `app.ts` guards
   * only the methods that change state, and a listing of any folder the user
   * can read has no business answering a page that is not ours.
   */
  app.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    '/api/sessions/:id/files/tree',
    async (request, reply): Promise<FileTreeResponse | void> => {
      if (!isSameOrigin(request)) {
        log.warn('refused a cross-origin tree listing', { session: request.params.id });
        return reply.code(403).send({ error: 'Cross-origin requests are not allowed.' });
      }
      const id = request.params.id;
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'Invalid session id' });
      const summary = ctx.index.get(id);
      if (!summary) return reply.code(404).send({ error: 'Session not found' });

      const raw = request.query.path ?? '';
      if (raw.includes('\0')) return reply.code(400).send({ error: 'Invalid path' });
      const expanded = /^~[\\/]/.test(raw) ? path.join(os.homedir(), raw.slice(2)) : raw;
      const dir = raw.trim() ? path.resolve(summary.projectPath, expanded) : summary.projectPath;

      const nothing = (exists: boolean, isDirectory: boolean): FileTreeResponse => ({
        path: dir,
        exists,
        isDirectory,
        entries: [],
        truncated: false,
      });

      let stat;
      try {
        stat = await fsp.stat(dir);
      } catch {
        // Ordinary, and in two ways at once: a project folder that has been
        // moved or deleted, and a session whose transcript never recorded a
        // cwd — that one's `projectPath` is the lossy encoded directory name,
        // which is not a path anywhere. Both are states the panel draws.
        log.debug(`no folder to list: ${dir}`);
        return nothing(false, false);
      }
      if (!stat.isDirectory()) return nothing(true, false);

      let dirents;
      try {
        dirents = await fsp.readdir(dir, { withFileTypes: true });
      } catch (err) {
        log.warn(`could not list ${dir}: ${String(err)}`);
        return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
      }
      // Folders first, then by name — what a file manager does, and the same
      // order the scratchpad walk sorts by.
      dirents.sort((a, b) => {
        const da = a.isDirectory() ? 0 : 1;
        const db = b.isDirectory() ? 0 : 1;
        if (da !== db) return da - db;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });
      const truncated = dirents.length > MAX_TREE_ENTRIES;
      const entries = await Promise.all(
        dirents.slice(0, MAX_TREE_ENTRIES).map(async (d): Promise<FileTreeEntry> => {
          // A junction or a symlink is listed as a FILE and never as a folder,
          // so the tree cannot be walked round a cycle — the same rule the
          // scratchpad walk follows, and `isDirectory()` on a Dirent is already
          // false for a link because it reflects `lstat`.
          const isDirectory = d.isDirectory() && !d.isSymbolicLink();
          const full = path.join(dir, d.name);
          if (isDirectory) return { path: full, name: d.name, isDirectory: true, sizeBytes: null, modifiedAt: null };
          try {
            const s = await fsp.lstat(full);
            return {
              path: full,
              name: d.name,
              isDirectory: false,
              sizeBytes: s.size,
              modifiedAt: new Date(s.mtimeMs).toISOString(),
            };
          } catch {
            // The row stays: something IS there, we just cannot measure it.
            return { path: full, name: d.name, isDirectory: false, sizeBytes: null, modifiedAt: null };
          }
        }),
      );
      log.debug(`listed ${String(entries.length)} entr${entries.length === 1 ? 'y' : 'ies'} in ${dir}${truncated ? ' (capped)' : ''}`);
      return { path: dir, exists: true, isDirectory: true, entries, truncated };
    },
  );
}

import type { FileCommentRecord } from '@claude-history/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import hljs from 'highlight.js/lib/common';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import { useFileRead } from '../../api/useFileRead.ts';
import { useHideLocalOnly, useLocalOnly } from '../../api/useLocal.ts';
import { offsetsOf } from '../../lib/anchors.ts';
import { lineAt, resolveFileAnchor } from '../../lib/fileAnchors.ts';
import { type FileRef, isImagePath, languageForPath, refBasename, relativeToProject } from '../../lib/fileRefs.ts';
import { formatBytes, formatDateTime } from '../../lib/format.ts';
import { copyPlain } from '../../lib/clipboard.ts';
import { newId } from '../../lib/ids.ts';
import { SelectionCommentLayer, useCommentHighlights } from './SelectionCommentLayer.tsx';
import { ZoomableImage } from './ZoomableImage.tsx';

/**
 * One constant for the gutter rows, the code and the target stripe. The three
 * are separate elements lined up by arithmetic alone, so the moment two of them
 * disagree the numbers point at the wrong lines — which is worse than no
 * numbers at all.
 */
const LINE_H = 18;
/** Past this, colouring costs more than it gives, and the file is usually cut anyway. */
const HIGHLIGHT_MAX_BYTES = 200_000;
const HIGHLIGHT_MAX_LINES = 5_000;
const FLASH_MS = 1500;

const btn =
  'shrink-0 cursor-pointer rounded border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--text-dim)] hover:border-[var(--text-dim)] disabled:cursor-default disabled:opacity-50';

/** The same button in the row under the header, a thumb tall on a phone. */
const barBtn = `${btn} max-md:inline-flex max-md:min-h-10 max-md:items-center max-md:px-2.5`;

/**
 * The same button, drawn over the code. `btn` is transparent, and transparent
 * over a line of syntax-highlighted text is unreadable — so it brings a fill and
 * a shadow of its own.
 */
const overlayBtn = `${btn} bg-[var(--bg-raised)] shadow-lg`;

/** Which of the three copy buttons is flashing. */
type CopyKind = 'path' | 'text' | 'range';

/** Registered under their own names — `CSS.highlights` is the page's, not a component's. */
const HIGHLIGHT_NAME = 'file-comment';
const CURRENT_NAME = 'file-comment-current';

/** One empty array for every file with no remarks — see where it is read. */
const NO_COMMENTS: FileCommentRecord[] = [];

/**
 * The file a link in the conversation points at.
 *
 * It reads the file over the API rather than from anything in the transcript:
 * what Claude quoted months ago is not what is on disk now, and the panel's job
 * is to show the file, with `modifiedAt` on screen so the difference is
 * answerable. Nothing invalidates it on an SSE event — `sessions-changed` means
 * a transcript grew and says nothing about a file — so the refresh is a button.
 */
export function FileViewerPanel({
  sessionId,
  projectPath,
  fileRef,
  onClose,
}: {
  sessionId: string;
  /** The launch cwd a relative reference was resolved against, for the not-found case. */
  projectPath: string;
  fileRef: FileRef;
  onClose: () => void;
}) {
  // The PATH, never the formatted reference: the line number is the viewer's
  // business and would otherwise be resolved as part of the filename. Keying on
  // it as well means two links into the same file at different lines share one
  // read.
  const refPath = fileRef.path;
  const query = useFileRead(sessionId, refPath);
  const data = query.data;

  const scroller = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState<{ which: CopyKind; ok: boolean } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState('');
  /**
   * The endpoint refused the picture, or it went away between the read and the
   * fetch. Reset whenever the panel points somewhere else or the file changes
   * underneath — otherwise one failure sticks to every image opened after it.
   */
  const [imageFailed, setImageFailed] = useState(false);

  /**
   * Drawn as a picture, decided on the PATH and not on the text sniff.
   *
   * `binary` would be the tempting test and it is the wrong one: it means "there
   * is a NUL in the first 8 KB", which a small GIF can miss — and then the panel
   * would draw a picture's bytes as mojibake instead. What the extension names
   * is what the app can show, and it is the same list the endpoint serves.
   */
  const isPicture = !!data?.exists && !data.isDirectory && isImagePath(data.path);
  const showAsImage = isPicture && !data.error && data.sizeBytes > 0 && !imageFailed;

  const lines = useMemo(() => (data?.text ? data.text.split('\n') : []), [data?.text]);
  const language = useMemo(() => (data ? languageForPath(data.path) : null), [data]);
  const highlightSkipped =
    !!data?.text && (data.text.length > HIGHLIGHT_MAX_BYTES || lines.length > HIGHLIGHT_MAX_LINES);
  /**
   * The whole text at once, never line by line: a hljs span crosses newlines
   * (block comments, template literals), so splitting the markup produces
   * unbalanced HTML. The gutter is a separate column for exactly that reason.
   */
  const html = useMemo(() => {
    if (!data?.text || !language || highlightSkipped) return null;
    try {
      return hljs.highlight(data.text, { language }).value;
    } catch {
      // An unregistered language in the common bundle: plain text is fine.
      return null;
    }
  }, [data?.text, language, highlightSkipped]);

  const target = data?.text && fileRef.line && fileRef.line <= lines.length ? fileRef.line : null;
  const targetEnd = target ? Math.min(fileRef.endLine ?? target, lines.length) : null;

  /**
   * Remarks, and the half of the feature that lives here: this panel ADDS one
   * and PAINTS the rest. Editing, removing and copying are the Files panel's,
   * so that the list of what you have said exists in exactly one place.
   *
   * It follows from the panel rather than from the tree that the file was
   * opened from: this viewer is reached from a path chip in a tool call, from a
   * plan's file link, from the scratchpad. All of those become commentable, and
   * that is the point rather than a side effect — the remark is about the file,
   * not about how you got to it.
   */
  const queryClient = useQueryClient();
  const relPath = data?.exists && !data.isDirectory ? relativeToProject(data.path, projectPath) : null;
  const review = useQuery({
    queryKey: ['fileReview', sessionId],
    queryFn: () => api.fileReview(sessionId),
    staleTime: 30_000,
  });
  // `NO_COMMENTS` and a memo rather than `?? []`: a fresh array every render
  // re-runs the painting effect for a file that has no remarks at all.
  const fileComments = useMemo(
    () => (relPath ? (review.data?.comments.filter((c) => c.path === relPath) ?? NO_COMMENTS) : NO_COMMENTS),
    [review.data, relPath],
  );
  const codeBox = useRef<HTMLDivElement>(null);
  /**
   * A remark is somebody's writing, so losing one has to be LOUD — the rule
   * the plan panel already follows. Here there is no list to put the error
   * above, so it goes in the toolbar, where the other thing that can fail
   * (opening the file) already reports.
   */
  const [commentError, setCommentError] = useState('');
  const write = useMutation({
    mutationFn: (comment: Parameters<typeof api.saveFileComment>[1]) => api.saveFileComment(sessionId, comment),
    onSuccess: () => {
      setCommentError('');
      return queryClient.invalidateQueries({ queryKey: ['fileReview', sessionId] });
    },
    onError: (err: unknown) => setCommentError(err instanceof Error ? err.message : String(err)),
  });
  const unanchored = useCommentHighlights(codeBox, {
    comments: fileComments,
    // Nothing here is "the one being read": the list those are picked from is
    // in the panel, on the other side of the session.
    current: null,
    content: data?.text,
    name: HIGHLIGHT_NAME,
    currentName: CURRENT_NAME,
    resolve: resolveFileAnchor,
  });

  useEffect(() => setImageFailed(false), [refPath, data?.modifiedAt]);

  // After the body is in the DOM, and again if the file is reloaded. The fixed
  // line height is what makes this arithmetic rather than a ref per line.
  useEffect(() => {
    const el = scroller.current;
    if (!el || target === null) return;
    el.scrollTop = Math.max(0, (target - 1) * LINE_H - el.clientHeight / 2 + LINE_H / 2);
  }, [target, html, data?.text]);

  // Handing a file to the shell only means something where the shell is. The
  // panel itself works from anywhere — the server reads the bytes and sends
  // them — so this greys out three buttons and leaves the reading half alone.
  const handOff = useLocalOnly('openFile');
  // Reading the file works from anywhere — the server sends the bytes — so
  // only the three hand-offs go, and Copy path, Copy contents and Download stay.
  const hideLocal = useHideLocalOnly();
  const canOpen = !!data?.exists && !data.error && !handOff.disabled;
  const canDownload = !!data?.exists && !data.isDirectory && !data.error;
  const openWhy =
    handOff.reason ??
    (!data
      ? 'still reading the file'
      : !data.exists
        ? 'the file does not exist'
        : data.error
          ? data.error
          : '');

  const open = (target_: 'file' | 'folder' | 'vscode') => {
    setOpening(target_);
    setOpenError('');
    api
      .fileOpen({ session: sessionId, path: refPath, target: target_, line: fileRef.line })
      .then((r) => {
        // Explorer was asked to select the file and could not; say so rather
        // than let the button imply it did.
        if (target_ === 'folder' && r.selected === false) {
          setOpenError('Explorer opened the folder without selecting the file.');
        }
      })
      .catch((e: unknown) => setOpenError(String(e instanceof Error ? e.message : e)))
      .finally(() => setOpening(null));
  };

  /**
   * One state and one helper for all three copy buttons. Sharing a boolean made
   * every one of them read `Copied ✓` at once, and dropping the rejection —
   * which is what a browser refusing the clipboard looks like — had them claim a
   * success that never happened. The label says which way it went instead.
   *
   * The sequence number is what stops the first copy’s timer clearing the
   * second copy’s confirmation a moment after it appeared.
   */
  const flashSeq = useRef(0);
  const flashCopy = (which: CopyKind, text: string) => {
    const settle = (ok: boolean) => {
      const seq = ++flashSeq.current;
      setCopied({ which, ok });
      setTimeout(() => {
        if (flashSeq.current === seq) setCopied(null);
      }, FLASH_MS);
    };
    void copyPlain(text).then(
      () => settle(true),
      () => settle(false),
    );
  };
  const copyLabel = (which: CopyKind, idle: string) =>
    copied?.which === which ? (copied.ok ? 'Copied ✓' : 'Copy failed') : idle;

  return (
    // The contents of a `SideColumn`, which owns the width, the border and the
    // seam — hence a fragment and not a box. It used to be a `fixed` overlay
    // laid over the conversation and over the app's own header, stepping around
    // the rail with `right: RAIL_PX`; beside the session there is nothing to
    // step around and nothing covered. It is the RIGHTMOST column, to the right
    // of a subagent's transcript, for the reason the old z-order had: a path is
    // often clicked from inside a subagent report, and the report has to stay
    // readable while the file it named is read.
    <>
      {/* Everything here truncates except the two buttons, which is what makes
          the row survive the narrowest the column can be dragged to. `shrink-0`
          on the name and the size read fine at 832 px of overlay and pushed the
          ✕ past the window's edge the moment this became a column somebody can
          squeeze — a button 12 px off the screen, and a horizontal scrollbar
          under the whole app to reach it. */}
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-4 py-2">
        <span className="min-w-0 shrink truncate rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-semibold text-amber-300">
          {isImagePath(fileRef.path) ? '🖼' : '📄'} {refBasename(fileRef.path)}
          {fileRef.line ? `:${fileRef.line}` : ''}
        </span>
        <span
          className="min-w-0 flex-1 truncate font-mono text-xs text-[var(--text-dim)]"
          title={data?.path ?? fileRef.path}
        >
          {data?.path ?? fileRef.path}
        </span>
        {data?.exists && (
          <span className="min-w-0 shrink truncate text-[11px] text-[var(--text-dim)]">
            {formatBytes(data.sizeBytes)}
            {data.modifiedAt ? ` · ${formatDateTime(data.modifiedAt)}` : ''}
          </span>
        )}
        <button
          type="button"
          onClick={() => void query.refetch()}
          className={btn}
          title="Read the file again"
          disabled={query.isFetching}
        >
          ↻
        </button>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 cursor-pointer rounded px-2 py-0.5 text-[var(--text-dim)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          title="Close (Esc)"
        >
          ✕
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-4 py-1.5">
        {hideLocal ? null : data?.isDirectory ? (
          <button
            type="button"
            onClick={() => open('folder')}
            className={barBtn}
            disabled={opening !== null || handOff.disabled}
            title={handOff.reason ?? `Open ${data.path} in Explorer`}
          >
            📁 Open folder
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => open('file')}
              className={barBtn}
              disabled={!canOpen || opening !== null}
              title={canOpen ? 'Open the file with its default program' : openWhy}
            >
              {opening === 'file' ? 'Opening…' : '↗ Open file'}
            </button>
            <button
              type="button"
              onClick={() => open('folder')}
              className={barBtn}
              disabled={!canOpen || opening !== null}
              title={canOpen ? 'Show the file in Explorer, selected in its folder' : openWhy}
            >
              {opening === 'folder' ? 'Opening…' : '📁 Show in Explorer'}
            </button>
            <button
              type="button"
              onClick={() => open('vscode')}
              className={barBtn}
              disabled={!canOpen || opening !== null}
              title={canOpen ? `Open in VS Code${fileRef.line ? ` at line ${fileRef.line}` : ''}` : openWhy}
            >
              {opening === 'vscode' ? 'Opening…' : `{ } VS Code${fileRef.line ? ` :${fileRef.line}` : ''}`}
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => flashCopy('path', data?.path ?? fileRef.path)}
          className={barBtn}
          title={data?.path ?? fileRef.path}
        >
          {copyLabel('path', '📋 Copy path')}
        </button>
        {/* Last, because it is the one that is not always there. A link and not
            a fetch, so a file of any size goes to disk without passing through
            the page; and `download` on it, so a refusal is a failed download
            rather than the app replaced by a line of JSON. */}
        {canDownload && (
          <a
            href={api.fileDownloadUrl(sessionId, refPath)}
            download={refBasename(data.path)}
            className={barBtn}
            title={`Save a copy of the whole file (${formatBytes(data.sizeBytes)}) on this device`}
          >
            ⬇ Download
          </a>
        )}
        {openError && <span className="text-xs text-red-400">{openError}</span>}
        {commentError && <span className="text-xs text-red-400">Comment not saved — {commentError}</span>}
        {/* What this panel says about remarks, because the list of them is in
            the Files panel and a reader looking at the code has no other way to
            know one is there. Silent when there are none, which is most files. */}
        {fileComments.length > 0 && (
          <span className="ml-auto shrink-0 text-[11px] text-amber-300/80" title="Shown in the Files panel, where they can be edited, removed and copied">
            {fileComments.length} comment{fileComments.length === 1 ? '' : 's'}
            {unanchored.length > 0 ? ` · ${unanchored.length} no longer in this file` : ''}
          </span>
        )}
      </div>

      {data?.truncated && (
        <div className="border-b border-[var(--border)] px-4 py-1 text-[11px] text-amber-400">
          truncated — {formatBytes(data.sizeBytes)} total
          {fileRef.line && fileRef.line > lines.length
            ? ` · line ${fileRef.line.toLocaleString()} is past the truncation — open or download the file to see it`
            : ''}
        </div>
      )}
      {!data?.truncated && data?.text && fileRef.line && fileRef.line > lines.length && (
        <div className="border-b border-[var(--border)] px-4 py-1 text-[11px] text-[var(--text-dim)]">
          the file has only {lines.length.toLocaleString()} lines
        </div>
      )}
      {highlightSkipped && (
        <div className="border-b border-[var(--border)] px-4 py-1 text-[11px] text-[var(--text-dim)]">
          syntax highlighting skipped — {formatBytes(data?.text?.length ?? 0)} of text
        </div>
      )}

      {query.isLoading && <div className="p-4 text-[var(--text-dim)]">Reading {refBasename(fileRef.path)}…</div>}
      {query.isError && <div className="p-4 text-red-400">Failed: {String(query.error)}</div>}

      {data && !data.exists && (
        <div className="p-4 text-sm">
          <div className="mb-2 font-semibold text-amber-300">Not found</div>
          <div className="mb-2 font-mono text-xs break-all text-[var(--text-dim)]">{data.path}</div>
          {fileRef.kind === 'relative' && (
            <p className="text-xs text-[var(--text-dim)]">
              <span className="font-mono">{fileRef.path}</span> was resolved against this session's launch
              folder, <span className="font-mono">{projectPath}</span>. That is the only folder a transcript
              records — if Claude moved somewhere else before writing this path, the folder it was relative to
              cannot be recovered.
            </p>
          )}
        </div>
      )}
      {data?.error && (
        <div className="p-4 text-sm text-red-400">
          Could not read it — <span className="font-mono text-xs">{data.error}</span>
        </div>
      )}
      {data?.isDirectory && <div className="p-4 text-sm text-[var(--text-dim)]">This is a folder, not a file.</div>}
      {/* The picture itself, off the image endpoint — the read above answered
          `binary` and carries no bytes, which is what it is for. It is a second
          request, made only for the files this panel can draw. */}
      {showAsImage && (
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <ZoomableImage
            src={api.fileImageUrl(sessionId, refPath)}
            alt={refBasename(data.path)}
            label="click to view full size"
            onError={() => setImageFailed(true)}
            size="fill"
          />
        </div>
      )}
      {imageFailed && data?.exists && (
        <div className="p-4 text-sm text-[var(--text-dim)]">
          The image could not be loaded — it may be larger than this app will show, or it may have gone since
          the file was read. If it is still there, Download above saves it whole.
        </div>
      )}
      {data?.binary && !isPicture && (
        <div className="p-4 text-sm text-[var(--text-dim)]">
          Binary file — {formatBytes(data.sizeBytes)}. Not shown.
        </div>
      )}
      {data?.exists && !data.isDirectory && !data.binary && !data.error && data.sizeBytes === 0 && (
        <div className="p-4 text-sm text-[var(--text-dim)]">Empty file.</div>
      )}

      {/* `!isPicture`, not `!showAsImage`: a small GIF can carry no NUL in its
          first 8 KB, come back as `text`, and be drawn as mojibake under the
          picture that failed to load. */}
      {data?.text && data.text.length > 0 && !isPicture && (
        <div className="group relative min-h-0 flex-1">
          <div
            ref={scroller}
            data-code-scroller
            className="absolute inset-0 overflow-auto bg-black/40 font-mono text-xs"
          >
            {/* min-w-max so the row grows to the longest line: otherwise the stripe
                would stop at the viewport edge instead of running the whole line. */}
            <div className="flex min-w-max">
              <div
                aria-hidden
                className="sticky left-0 z-10 shrink-0 border-r border-[var(--border)] bg-[var(--bg-raised)] px-2 text-right text-[var(--text-dim)] select-none"
              >
                {lines.map((_, i) => (
                  <div
                    // The line number IS the identity here, and the list only
                    // changes when the whole file does.
                    key={i}
                    style={{ height: LINE_H, lineHeight: `${LINE_H}px` }}
                    className={target !== null && i + 1 >= target && i + 1 <= (targetEnd ?? target) ? 'text-amber-300' : undefined}
                  >
                    {i + 1}
                  </div>
                ))}
              </div>
              {/* `min-w-max` and not `flex-1` alone: with a zero basis the box
                  collapses to nothing while the <pre> paints past it, and the
                  stripe — which spans this box — became a sliver at the gutter. */}
              <div className="relative min-w-max flex-1">
                {target !== null && (
                  <div
                    className="pointer-events-none absolute inset-x-0 bg-amber-400/10 ring-1 ring-amber-400/30 ring-inset"
                    style={{ top: (target - 1) * LINE_H, height: LINE_H * ((targetEnd ?? target) - target + 1) }}
                  />
                )}
                {/* The code, and only the code, is what a remark can be made
                    about: the layer's box is what offsets are counted in, and
                    the gutter beside it — a SIBLING, deliberately — would put
                    every one of them out by however many digits precede it.
                    The stripe stays outside too, though it carries no text; it
                    is positioned against the box above, which is unchanged. */}
                <SelectionCommentLayer
                  boxRef={codeBox}
                  placeholder="What should change here?"
                  onAdd={({ range, root, quote, text }) => {
                    const text_ = data.text;
                    if (!relPath || !text_) return;
                    const off = offsetsOf(root, range);
                    const start = off?.start ?? -1;
                    const end = off?.end ?? -1;
                    const line = start >= 0 ? lineAt(text_, start) : 1;
                    write.mutate({
                      id: newId(),
                      path: relPath,
                      quote,
                      line,
                      // The last character INSIDE the selection, not the one
                      // after it: a drag that ends on a line break would
                      // otherwise claim the line below, which it never touched.
                      endLine: end > start ? lineAt(text_, end - 1) : line,
                      text,
                      start,
                      end,
                    });
                  }}
                >
                  {/* whitespace-pre, never pre-wrap: one wrapped line puts the gutter
                      and the stripe out of step with every line below it. */}
                  <pre
                    className="relative m-0 bg-transparent p-0 pl-3 whitespace-pre"
                    style={{ lineHeight: `${LINE_H}px` }}
                  >
                    {html ? (
                      // Markup produced by hljs from text we read, not from
                      // anything a transcript wrote — hljs escapes its input.
                      //
                      // These are STYLES and not classes because `github-dark.css`
                      // loads after Tailwind and `.hljs` wins every tie. Its
                      // background covered the target stripe; its `padding: 1em`
                      // then pushed the text 12 px below its own line number and
                      // the stripe, so the highlight sat two thirds of a line off —
                      // and only in files that got highlighted at all, which is
                      // what made it look intermittent. Its `overflow-x: auto`
                      // would make this a second scroll container inside the one
                      // that already scrolls.
                      <code
                        className="hljs"
                        style={{ background: 'transparent', padding: 0, overflow: 'visible' }}
                        dangerouslySetInnerHTML={{ __html: html }}
                      />
                    ) : (
                      <code className="bg-transparent p-0">{data.text}</code>
                    )}
                  </pre>
                </SelectionCommentLayer>
              </div>
            </div>
          </div>
          {/* The pair that copies the text lives OUTSIDE the scroller. Inside it,
              `absolute` scrolls away with the code and sticky is no help either —
              the row it would sit in is `min-w-max`, as wide as the longest line.
              Out here it takes no space at all, so appearing on hover resizes
              nothing; `right-4` clears the vertical scrollbar it now floats over,
              and `z-20` puts it above the gutter's sticky `z-10`. */}
          <div
            data-copy-overlay
            className={`absolute top-2 right-4 z-20 flex gap-1.5 transition-opacity focus-within:opacity-100 ${
              // Visible while the flash lasts, whatever the pointer is doing:
              // moving away right after the click would otherwise take the
              // confirmation with it.
              copied ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            <button
              type="button"
              // `data.text` verbatim: no line numbers, and not the hljs markup
              // drawn from it.
              onClick={() => flashCopy('text', data.text ?? '')}
              className={overlayBtn}
              title={
                data.truncated
                  ? `The file was cut on the way here — this copies only the ${lines.length.toLocaleString()} lines shown, of ${formatBytes(data.sizeBytes)}`
                  : `Copy all ${lines.length.toLocaleString()} lines to the clipboard`
              }
            >
              {/* A truncated read is half a file, and a button saying "contents"
                  over one is the panel's own `truncated — N total` notice being
                  contradicted three rows below itself. */}
              {copyLabel('text', data.truncated ? '📋 Copy what was read' : '📋 Copy contents')}
            </button>
            {/* Only where there is a band to copy: the same `target`/`targetEnd`
                the stripe is drawn from, so the two cannot disagree about which
                lines the link meant. */}
            {target !== null && (
              <button
                type="button"
                onClick={() => flashCopy('range', lines.slice(target - 1, targetEnd ?? target).join('\n'))}
                className={overlayBtn}
                title="Copy just the lines this link pointed at — the ones under the amber band"
              >
                {copyLabel(
                  'range',
                  (targetEnd ?? target) > target
                    ? `📋 Copy lines ${target}-${targetEnd}`
                    : `📋 Copy line ${target}`,
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

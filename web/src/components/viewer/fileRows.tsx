import type { ReactNode } from 'react';
import { type FileRef, isImagePath } from '../../lib/fileRefs.ts';
import { splitName } from '../../lib/filePlaces.ts';
import type { LineTally } from '../../lib/changedFiles.ts';
import { jumpClass, segmentClass, segmentedClass } from '../controlClass.ts';
import { FoldHeader } from '../FoldHeader.tsx';
import { useFileRefs } from './FileRefContext.ts';
import { FileLink, opensHere } from './FileRefLink.tsx';

/**
 * What the file panels are made of, so that they are one idea and not six.
 *
 * Each of them had a row of its own — the name, a type, a size, two dates, a
 * chip, a folder, a jump, all on one wrapping line — and at the 400 px a panel
 * opens at no two rows broke in the same place, while in the busiest of them the
 * dates left the NAME one letter wide. So the row is a shape now: an icon, the
 * name with the line to itself, the folder and the facts under it, and one
 * thing on the right. What a panel has to say goes into those slots, and what
 * is true of most rows is said once, in a heading or at the foot.
 */

type FileKind = 'code' | 'data' | 'image' | 'doc' | 'other';

const DATA = /\.(jsonl?|ya?ml|toml|xml|csv|tsv|sql|ini|config|env|lock|resx|db|sqlite)$/i;
const DOC = /\.(md|mdx|txt|pdf|docx?|rtf|log|out|diff|patch)$/i;
const OTHER = /\.(zip|7z|gz|tar|apk|exe|dll|bin|nupkg)$/i;

function kindOf(name: string): FileKind {
  if (isImagePath(name) || /\.svg$/i.test(name)) return 'image';
  if (DATA.test(name)) return 'data';
  if (DOC.test(name)) return 'doc';
  if (OTHER.test(name) || !name.includes('.')) return 'other';
  return 'code';
}

/** Neither amber, red nor emerald: those three already mean something in a row. */
const KIND_TONE: Record<FileKind, string> = {
  code: 'text-sky-400/80',
  data: 'text-violet-400/80',
  image: 'text-teal-300/80',
  doc: 'text-[var(--text-dim)]',
  other: 'text-[var(--text-dim)]/70',
};

const KIND_PATH: Record<FileKind, ReactNode> = {
  code: (
    <>
      <path d="m5.6 4.6-3.4 3.4 3.4 3.4" />
      <path d="m10.4 4.6 3.4 3.4-3.4 3.4" />
    </>
  ),
  data: (
    <>
      <path d="M6 2.8c-1.6 0-1.9.8-1.9 2v1.3c0 1-.5 1.9-1.6 1.9 1.1 0 1.6.9 1.6 1.9v1.3c0 1.2.3 2 1.9 2" />
      <path d="M10 2.8c1.6 0 1.9.8 1.9 2v1.3c0 1 .5 1.9 1.6 1.9-1.1 0-1.6.9-1.6 1.9v1.3c0 1.2-.3 2-1.9 2" />
    </>
  ),
  image: (
    <>
      <rect x="2.2" y="3" width="11.6" height="10" rx="1.4" />
      <path d="m2.6 11.4 3.2-3.2 2.4 2.4 1.8-1.7 3.4 3.2" />
      <circle cx="10.4" cy="6" r="0.9" />
    </>
  ),
  doc: (
    <>
      <path d="M9.4 2.2H4.6a1 1 0 0 0-1 1v9.6a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1V5.2Z" />
      <path d="M6 7.6h4M6 10.3h4" />
    </>
  ),
  other: <path d="M9.4 2.2H4.6a1 1 0 0 0-1 1v9.6a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1V5.2ZM9.2 2.4v3h3" />,
};

const svg = {
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function FileKindIcon({ name }: { name: string }) {
  const kind = kindOf(name);
  return (
    <svg {...svg} className={`size-4 shrink-0 ${KIND_TONE[kind]}`}>
      {KIND_PATH[kind]}
    </svg>
  );
}

export function FolderIcon() {
  return (
    <svg {...svg} className="size-4 shrink-0 text-[var(--text-dim)]">
      <path d="M2 12.2V4a1 1 0 0 1 1-1h3.2l1.4 1.6H13a1 1 0 0 1 1 1v6.6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z" />
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg {...svg} className={`size-3 shrink-0 text-[var(--text-dim)] ${open ? 'rotate-90' : ''}`}>
      <path d="m6 3.5 4.5 4.5L6 12.5" />
    </svg>
  );
}

/** The name on one line, an ellipsis in the middle of it when it does not fit. */
export function FileName({ name, dim = false }: { name: string; dim?: boolean }) {
  const cut = splitName(name);
  return (
    <span
      className={`flex min-w-0 text-[13px] leading-5 whitespace-pre max-md:text-sm ${
        dim ? 'text-[var(--text-dim)]' : 'text-[var(--text)]'
      }`}
    >
      {cut ? (
        <>
          <span className="truncate">{cut.head}</span>
          <span className="shrink-0">{cut.tail}</span>
        </>
      ) : (
        <span className="truncate">{name}</span>
      )}
    </span>
  );
}

export function Tally({ tally, title }: { tally: LineTally; title?: string }) {
  if (!tally.counted) return null;
  return (
    <span className="shrink-0 text-[11px] tabular-nums" title={title}>
      <span className="text-emerald-400">+{tally.additions.toLocaleString()}</span>{' '}
      <span className="text-red-400">−{tally.deletions.toLocaleString()}</span>
    </span>
  );
}

/** The parts of a row's second line, a dot between the ones that are there. */
export function Facts({ dir, facts }: { dir?: string; facts: ReactNode[] }) {
  const shown = facts.filter((f) => f !== null && f !== undefined && f !== false && f !== '');
  if (!dir && shown.length === 0) return null;
  return (
    <span className="flex min-w-0 items-baseline text-[11px] leading-4 text-[var(--text-dim)]">
      {dir && <span className="truncate-start min-w-0 truncate">{dir}</span>}
      {shown.map((fact, i) => (
        <span key={i} className="shrink-0 whitespace-pre">
          {(i > 0 || dir) && <span className="opacity-50"> · </span>}
          {fact}
        </span>
      ))}
    </span>
  );
}

export const rowClass = (active: boolean): string =>
  `flex min-w-0 items-center rounded ${
    active ? 'bg-[var(--accent)]/10 shadow-[inset_2px_0_0_var(--accent)]' : 'hover:bg-[var(--bg-hover)]'
  }`;

const HIT = 'flex min-w-0 flex-1 cursor-pointer gap-2.5 px-2 py-1 text-left max-md:min-h-11 max-md:py-1.5';

/**
 * One file.
 *
 * The WHOLE row opens it, up to the one control that may stand beside it: a name
 * is a small thing to aim at with a thumb, and nothing else in the row does
 * anything. That control is a sibling of the link and never inside it.
 */
export function FileRow({
  name,
  title,
  dir,
  facts = [],
  note,
  marks,
  right,
  action,
  dim = false,
  active = false,
  open,
}: {
  name: string;
  /** The full path, and whatever else belongs on a hover. */
  title: string;
  dir?: string;
  facts?: ReactNode[];
  /** Somebody's own words about it, on up to two lines. */
  note?: string | null;
  /** Beside the name: what makes this file unlike its neighbours. */
  marks?: ReactNode;
  right?: ReactNode;
  action?: ReactNode;
  /** There is nothing to open at the other end, or not any more. */
  dim?: boolean;
  /** It is the one on screen beside the list. */
  active?: boolean;
  /** A file opens in the viewer; anything else says what opening it means. */
  open: FileRef | { href: string; run: () => void };
}) {
  const ctx = useFileRefs();
  // Three lines and more, and what stands beside them belongs to the first.
  const hit = `${HIT} ${note ? 'items-start [&>svg]:mt-0.5' : 'items-center'}`;
  const body = (
    <>
      <FileKindIcon name={name} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <FileName name={name} dim={dim} />
          {marks}
        </span>
        <Facts dir={dir} facts={facts} />
        {note && <span className="line-clamp-2 text-[11px] leading-4 text-[var(--text-dim)] italic">{note}</span>}
      </span>
      {right}
    </>
  );
  return (
    <div data-file-row className={rowClass(active)}>
      {'run' in open ? (
        <a
          href={open.href}
          title={title}
          aria-current={active || undefined}
          className={hit}
          onClick={(e) => {
            if (!opensHere(e)) return;
            e.preventDefault();
            open.run();
          }}
        >
          {body}
        </a>
      ) : ctx ? (
        <FileLink ctx={ctx} fileRef={open} title={title} current={active} className={hit}>
          {body}
        </FileLink>
      ) : (
        <span className={hit}>{body}</span>
      )}
      {action && <span className="shrink-0 pr-2 max-md:pl-1">{action}</span>}
    </div>
  );
}

/** A jump into the conversation, at the end of a row. */
export function JumpButton({
  onJump,
  title,
  children,
}: {
  /** Null draws it dead, and the title still says why. */
  onJump: (() => void) | null;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={!onJump}
      onClick={onJump ?? undefined}
      title={title}
      aria-label={title}
      className={`${jumpClass} disabled:cursor-default disabled:opacity-40 max-md:text-xs`}
    >
      {children}
    </button>
  );
}

/** What a run of rows has in common, said once above them. */
export function RowsHeading({
  title,
  count,
  note,
  right,
  open,
  onToggle,
}: {
  title: string;
  count: number;
  note?: string;
  right?: ReactNode;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="mt-3 mb-0.5 first:mt-0">
      <FoldHeader
        open={open}
        onToggle={onToggle}
        className="flex min-w-0 items-center gap-1.5 rounded px-1 py-1 hover:bg-[var(--bg-hover)] max-md:min-h-10"
      >
        <Chevron open={open} />
        <span className="min-w-0 truncate text-xs font-semibold text-[var(--text)]">{title}</span>
        <span className="shrink-0 text-[11px] text-[var(--text-dim)] tabular-nums">{count}</span>
        <span className="flex-1" />
        {right}
      </FoldHeader>
      {open && note && <p className="px-2 pb-1 text-[11px] text-[var(--text-dim)]">{note}</p>}
    </div>
  );
}

/** Past this a list is something to search rather than to read. */
const FILTER_FROM = 8;

/**
 * The bar over a list: a filter once there is enough to need one, how the rows
 * are arranged, and what they add up to. It stays while the rows go past.
 */
export function ListBar<T extends string>({
  total,
  query,
  onQuery,
  arrange,
  right,
}: {
  total: number;
  query: string;
  onQuery: (q: string) => void;
  arrange?: { value: T; options: { key: T; label: string; title: string }[]; onChange: (key: T) => void };
  right?: ReactNode;
}) {
  // Kept while it holds anything, or a list that shrank would stay filtered by
  // a box that is no longer there to clear.
  const filter = total >= FILTER_FROM || query !== '';
  if (!filter && !arrange && !right) return null;
  return (
    <div className={BAR}>
      {filter && (
        <div className="relative">
          <input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !query) return;
              e.stopPropagation();
              onQuery('');
            }}
            placeholder={`Filter ${total.toLocaleString()} files by name or folder`}
            aria-label="Filter files"
            className="w-full rounded border border-[var(--border)] bg-[var(--bg)] py-1 pr-7 pl-2.5 text-xs placeholder:text-[var(--text-dim)] focus:border-[var(--accent-dim)] focus:outline-none max-md:min-h-10 max-md:pr-11 max-md:text-sm"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQuery('')}
              aria-label="Clear the filter"
              title="Clear the filter (Esc)"
              className="absolute inset-y-0 right-0 cursor-pointer px-2 text-[var(--text-dim)] hover:text-[var(--text)] max-md:w-10 max-md:text-lg"
            >
              ×
            </button>
          )}
        </div>
      )}
      {(arrange || right) && (
        <div className="flex items-center gap-2">
          {arrange && <Segmented {...arrange} />}
          <span className="flex-1" />
          {right}
        </div>
      )}
    </div>
  );
}

/** Opaque, because rows pass under it — the panel's own background, worked out. */
const BAR =
  'sticky top-0 z-10 space-y-1.5 border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--bg-raised)_50%,var(--bg))] px-3 py-2 max-md:bg-[var(--bg)]';

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { key: T; label: ReactNode; title?: string }[];
  onChange: (key: T) => void;
}) {
  return (
    <span className={segmentedClass}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          aria-pressed={value === o.key}
          title={o.title}
          className={`${segmentClass(value === o.key)} !flex-auto !px-2.5 whitespace-nowrap`}
        >
          {o.label}
        </button>
      ))}
    </span>
  );
}

/** Two halves of one panel, across the top of it. */
export function PanelTabs<T extends string>(props: {
  value: T;
  options: { key: T; label: string; count?: number }[];
  onChange: (key: T) => void;
}) {
  return (
    <div className={`${BAR} flex`}>
      <Segmented
        value={props.value}
        onChange={props.onChange}
        options={props.options.map((o) => ({
          key: o.key,
          label: (
            <>
              {o.label}
              {!!o.count && (
                <span className="rounded bg-[var(--accent)]/20 px-1 text-[10px] text-[var(--accent)] tabular-nums">
                  {o.count}
                </span>
              )}
            </>
          ),
        }))}
      />
    </div>
  );
}

/** What qualifies the whole list, under it: true, and not the first thing to read. */
export function PanelNote({ children }: { children: ReactNode }) {
  return <p className="px-2 pt-3 pb-1 text-[11px] leading-4 text-[var(--text-dim)]/80">{children}</p>;
}

export function NoMatch({ query }: { query: string }) {
  return <p className="px-2 py-3 text-xs text-[var(--text-dim)]">No file here matches “{query}”.</p>;
}

/**
 * How many levels of a tree still move to the right.
 *
 * Every one of them is width taken off the name, in a panel that can be 320 px
 * wide. Past the cap the rows sit level: you got there by opening that many
 * folders, so where you are is not in doubt.
 */
const MAX_INDENT = 8;

/** One rule per level, so a row four folders in still says which four. */
function Indent({ depth }: { depth: number }) {
  return (
    <>
      {Array.from({ length: Math.min(depth, MAX_INDENT) }, (_, i) => (
        <span key={i} aria-hidden className="ml-[13px] w-px shrink-0 self-stretch bg-[var(--border)]" />
      ))}
    </>
  );
}

export function TreeFolder({
  name,
  title,
  depth,
  open,
  onToggle,
  right,
}: {
  name: string;
  title: string;
  depth: number;
  open: boolean;
  onToggle: () => void;
  right?: ReactNode;
}) {
  return (
    <FoldHeader
      open={open}
      onToggle={onToggle}
      title={title}
      className="flex min-w-0 items-stretch rounded pr-2 pl-1 hover:bg-[var(--bg-hover)]"
    >
      <Indent depth={depth} />
      <span className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 pl-1 max-md:min-h-11">
        <Chevron open={open} />
        <FolderIcon />
        <span className="min-w-0 flex-1 truncate text-[13px] leading-5 max-md:text-sm">{name}</span>
        {right && <span className="shrink-0 text-[11px] text-[var(--text-dim)]">{right}</span>}
      </span>
    </FoldHeader>
  );
}

export function TreeFile({
  name,
  path,
  depth,
  active,
  right,
}: {
  name: string;
  /**
   * Absolute, and BUILT into the reference rather than parsed: it came from a
   * `readdir`, so every character of it is really in the name. `parseFileRef`
   * would read a line number off `notes#L2.md`, and finds no file at all in a
   * bare `LICENSE`.
   */
  path: string;
  depth: number;
  active: boolean;
  right?: ReactNode;
}) {
  const ctx = useFileRefs();
  const body = (
    <>
      <Indent depth={depth} />
      {/* The chevron's width, so names line up under the folders beside them. */}
      <span className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 pl-[22px] max-md:min-h-11">
        <FileKindIcon name={name} />
        <span className="min-w-0 flex-1">
          <FileName name={name} />
        </span>
        {right && <span className="shrink-0 text-[11px] text-[var(--text-dim)] tabular-nums">{right}</span>}
      </span>
    </>
  );
  const className = `${rowClass(active)} cursor-pointer !items-stretch pr-2 pl-1`;
  return ctx ? (
    <FileLink ctx={ctx} fileRef={{ path, kind: 'absolute' }} title={`Open ${path}`} current={active} className={className}>
      {body}
    </FileLink>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** Something the tree has to say where a row would be. */
export function TreeNote({ depth, tone = 'dim', children }: { depth: number; tone?: 'dim' | 'warn' | 'error'; children: ReactNode }) {
  return (
    <div className="flex items-stretch pl-1 text-[11px]">
      <Indent depth={depth} />
      <span
        className={`py-1 pl-[22px] ${
          tone === 'error' ? 'text-red-400' : tone === 'warn' ? 'text-amber-400/80' : 'text-[var(--text-dim)]/70'
        }`}
      >
        {children}
      </span>
    </div>
  );
}

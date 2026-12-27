import type { FileTreeEntry } from '@claude-history/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client.ts';
import { normalisePath } from '../../lib/fileRefs.ts';
import { formatBytes } from '../../lib/format.ts';
import { useRememberedSet } from '../../lib/remembered.ts';
import { TreeFile, TreeFolder, TreeNote } from './fileRows.tsx';

/**
 * The session's project folder, expanded one directory at a time.
 *
 * The scratchpad panel beside it folds a flat walk the server already did;
 * this asks per folder instead, and the route says why the two go opposite
 * ways — that one is a temp directory of ours, this is somebody's project and
 * holds `node_modules`. What it costs here is a request per expansion, which
 * is also what makes the first paint instant in a project of any size.
 *
 * Nothing is hidden. A file explorer showing everything but `.git` is a file
 * explorer somebody has to argue with, and the folders worth skipping are
 * exactly the ones nobody clicks.
 */

interface Tree {
  sessionId: string;
  open: ReadonlySet<string>;
  toggle: (path: string) => void;
  openPath: string | null;
}

function Node({ entry, depth, tree }: { entry: FileTreeEntry; depth: number; tree: Tree }) {
  const open = tree.open.has(entry.path);
  const children = useQuery({
    queryKey: ['fileTree', tree.sessionId, entry.path],
    queryFn: () => api.fileTree(tree.sessionId, entry.path),
    enabled: entry.isDirectory && open,
    staleTime: 30_000,
  });

  if (!entry.isDirectory) {
    return (
      <TreeFile
        name={entry.name}
        path={entry.path}
        depth={depth}
        active={normalisePath(entry.path) === tree.openPath}
        right={entry.sizeBytes !== null && formatBytes(entry.sizeBytes)}
      />
    );
  }

  return (
    <>
      <TreeFolder
        name={entry.name}
        title={entry.path}
        depth={depth}
        open={open}
        onToggle={() => tree.toggle(entry.path)}
        right={open && children.isFetching && '…'}
      />
      {open && <Level data={children.data} error={children.error} depth={depth + 1} tree={tree} />}
    </>
  );
}

/** One directory's worth of rows, and the three things it can say instead. */
function Level({
  data,
  error,
  depth,
  tree,
}: {
  data: Awaited<ReturnType<typeof api.fileTree>> | undefined;
  error: unknown;
  depth: number;
  tree: Tree;
}) {
  if (error) {
    return (
      <TreeNote depth={depth} tone="error">
        {String(error instanceof Error ? error.message : error)}
      </TreeNote>
    );
  }
  if (!data) return null;
  if (!data.exists) {
    return (
      <TreeNote depth={depth} tone="warn">
        gone since it was listed
      </TreeNote>
    );
  }
  if (data.entries.length === 0) return <TreeNote depth={depth}>empty</TreeNote>;
  return (
    <>
      {data.entries.map((e) => (
        <Node key={e.path} entry={e} depth={depth} tree={tree} />
      ))}
      {/* Never silent about a cut: the folder has more in it than this. */}
      {data.truncated && (
        <TreeNote depth={depth} tone="warn">
          too many entries to list them all
        </TreeNote>
      )}
    </>
  );
}

export function FileTree({ sessionId, openPath }: { sessionId: string; openPath: string | null }) {
  const [open, toggle] = useRememberedSet(`tree:${sessionId}`);
  const root = useQuery({
    queryKey: ['fileTree', sessionId, ''],
    queryFn: () => api.fileTree(sessionId, ''),
    staleTime: 30_000,
  });
  if (root.isPending) return <TreeNote depth={0}>Reading the folder…</TreeNote>;
  return <Level data={root.data} error={root.error} depth={0} tree={{ sessionId, open, toggle, openPath }} />;
}

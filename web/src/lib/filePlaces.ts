import { foldText } from '@claude-history/shared';
import { normalisePath, refBasename, relativeToProject } from './fileRefs.ts';

/**
 * Where a file lives, as a reader would say it.
 *
 * Every file panel draws the same row: the NAME, and under it the folder. An
 * absolute path cannot be that second line, because the front of one is always
 * the same (`C:/Users/…/AppData/Local/Temp/claude/…`) and the front is what fills
 * the width. So the folder is said relative to whichever of the places a session
 * writes in holds it, and the place itself is the heading above the rows.
 */
export type PlaceKind = 'project' | 'scratchpad' | 'elsewhere';

export interface FilePlace {
  kind: PlaceKind;
  name: string;
  /** The folder inside the place, `/` separated. Empty at its root. */
  dir: string;
}

export const PLACE_TITLE: Record<PlaceKind, string> = {
  project: 'In the project',
  scratchpad: 'Scratchpad',
  elsewhere: 'Outside the project',
};

/** Reading order: what the session was for, then what it left lying around. */
export const PLACE_ORDER: PlaceKind[] = ['project', 'elsewhere', 'scratchpad'];

/** Any session's: a resumed or forked one writes in the folder it was given then. */
const SCRATCHPAD_RE = /\/temp\/claude\/(?:[^/]+\/)*?scratchpad(?=\/)/i;
const HOME_RE = /^[a-z]:\/users\/[^/]+(?=\/)/i;

function dirOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut === -1 ? '' : path.slice(0, cut);
}

export function placeOf(path: string, projectPath: string): FilePlace {
  const name = refBasename(path);
  const inProject = relativeToProject(path, projectPath);
  const forward = path.replaceAll('\\', '/');
  // A path that was never absolute is one an answer wrote by hand, relative to
  // the project by the same reading the server resolves it with.
  if (inProject !== forward || !/^(?:[a-z]:)?\//i.test(forward)) {
    return { kind: 'project', name, dir: dirOf(inProject) };
  }
  const scratch = SCRATCHPAD_RE.exec(forward);
  if (scratch) return { kind: 'scratchpad', name, dir: dirOf(forward.slice(scratch.index + scratch[0].length + 1)) };
  return { kind: 'elsewhere', name, dir: dirOf(forward.replace(HOME_RE, '~')) };
}

/** The folder on its own, for a row with no heading to say which place it is in. */
export function placeLabel(place: FilePlace): string {
  if (place.kind === 'scratchpad') return place.dir ? `scratchpad/${place.dir}` : 'scratchpad';
  return place.dir || (place.kind === 'project' ? 'project root' : '');
}

/**
 * A name cut in two so an ellipsis can fall in the MIDDLE of it.
 *
 * The end of a file name says what it is (`…Controller.cs`, `…Controller.Tests.cs`)
 * and the start says which one, so the usual ellipsis throws away the half that
 * tells neighbours apart. The cut falls where a word starts, or the half that is
 * always drawn opens on the middle of one. Null for a name short enough not to
 * be cut at the narrowest a panel goes.
 */
export function splitName(name: string): { head: string; tail: string } | null {
  if (name.length <= 24) return null;
  const from = name.length - 18;
  const word = /[_\-. ][^_\-. ]|[a-z0-9][A-Z]/.exec(name.slice(from, -6));
  const cut = word ? from + word.index + 1 : name.length - 12;
  return { head: name.slice(0, cut), tail: name.slice(cut) };
}

/** Whether a path holds every word typed, in any order. Both slashes match both. */
export function pathMatches(path: string, query: string): boolean {
  const hay = foldText(normalisePath(path));
  return foldText(normalisePath(query))
    .split(/\s+/)
    .every((word) => hay.includes(word));
}

import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LoadedSkill, SkillOrigin } from '@claude-history/shared';
import { isRec, str } from './jsonl.ts';
import { createLogger } from './logger.ts';

const log = createLogger('skills');

/**
 * Which file on disk an offered skill came from.
 *
 * The transcript lists skills by name and description and never says where one
 * lives, unless it was used. So the folders Claude Code reads are walked, here
 * and now, and a skill is matched to a file by name and then by description —
 * which is why every answer carries how good it is (`LoadedSkill.evidence`):
 * this is today's disk against a list that may be months old.
 *
 * Read-only, and no path here comes from a request: the session's folder is the
 * index's, and the rest is Claude Code's own data folder.
 */

interface SkillFile {
  folder: string;
  origin: SkillOrigin;
  source: string | null;
  description: string;
}

/** The prefix Claude Code gives the skills claude.ai syncs down, plugins aside. */
const SYNCED_PREFIX = 'anthropic-skills';

/** Where a skill came from, as far as anything says. */
export type SkillSource = Pick<LoadedSkill, 'origin' | 'source' | 'evidence' | 'folders'>;

async function entries(dir: string, recursive = false): Promise<string[]> {
  try {
    return await fsp.readdir(dir, { recursive });
  } catch {
    return []; // most of these folders do not exist, and that is the ordinary case
  }
}

/** What comes before the colon of a name: a plugin, or the subfolder of a command. */
const prefixOf = (name: string): string | null => (name.includes(':') ? name.slice(0, name.indexOf(':')) : null);

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * `description:` out of a file's frontmatter: plain, quoted, or a block scalar.
 * Not a YAML parser — it feeds a comparison, and a spelling it cannot read costs
 * a row its `matched`, never its origin.
 */
function statedDescription(front: string): string | null {
  const lines = front.split(/\r?\n/);
  const at = lines.findIndex((l) => /^description:/.test(l));
  if (at < 0) return null;
  const first = lines[at].slice('description:'.length).trim();
  const rest: string[] = [];
  // Everything indented under the key is its value, blank lines included.
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== '' && !/^\s/.test(l)) break;
    rest.push(l);
  }
  const value = oneLine([/^[>|][+-]?\d*$/.test(first) ? '' : first, ...rest].join(' '));
  if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) {
    // Its escapes are JSON's, near enough: a description can end in a written-out `\n`.
    try {
      return oneLine(String(JSON.parse(value)));
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.length > 1 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

/**
 * What the list says of a file: the description it states, or else its first
 * line, heading or not, cut the way the CLI cuts it.
 */
function describedAs(text: string): string {
  const [, front = '', body = ''] = /^\uFEFF?(?:---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$))?([\s\S]*)$/.exec(text) ?? [];
  const stated = statedDescription(front);
  if (stated) return stated;
  const line = (body.split(/\r?\n/).find((l) => l.trim() !== '') ?? '').trim().replace(/^#+\s+/, '');
  return line.length > 100 ? `${line.slice(0, 97)}...` : line;
}

/**
 * Whether the list's wording is that file's. The list appends the file's
 * `when_to_use` after a dash and can cut a long text short, so it is a prefix in
 * one direction or the other rather than an equality.
 */
function sameDescription(offered: string, file: string): boolean {
  const a = oneLine(offered);
  const b = oneLine(file);
  if (a === '' || b === '') return false;
  if (a === b || a.startsWith(`${b} - `)) return true;
  return a.endsWith('…') && b.startsWith(a.slice(0, -1).trimEnd());
}

/** Every folder from `dir` up to the root of its drive: a skill of a parent folder reaches the ones below. */
function upwards(dir: string): string[] {
  const out: string[] = [];
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    out.push(d);
    if (path.dirname(d) === d) return out;
  }
}

/** The skill files this machine has for a session that ran in `cwd`, by the name each is offered under. */
export async function skillFiles(cwd: string, dataRoot: string): Promise<Map<string, SkillFile[]>> {
  const found = new Map<string, SkillFile[]>();
  const add = async (name: string, file: string, origin: SkillOrigin, source: string | null): Promise<void> => {
    let text: string;
    try {
      text = await fsp.readFile(file, 'utf8');
    } catch {
      return; // a folder with no SKILL.md in it is not a skill
    }
    const entry: SkillFile = { folder: path.dirname(file), origin, source, description: describedAs(text) };
    found.set(name, [...(found.get(name) ?? []), entry]);
  };
  const addSkills = async (dir: string, prefix: string, origin: SkillOrigin, source: string | null): Promise<void> => {
    for (const name of await entries(dir)) await add(prefix + name, path.join(dir, name, 'SKILL.md'), origin, source);
  };
  /**
   * What a folder laid out as Claude Code expects brings: its skills, and its
   * commands, the older form of one. Those are a file each, named by where it
   * is — `frontend/build.md` is `frontend:build` — and offered in the same list.
   */
  const addRoot = async (root: string, prefix: string, origin: SkillOrigin, source: string | null): Promise<void> => {
    await addSkills(path.join(root, 'skills'), prefix, origin, source);
    const commands = path.join(root, 'commands');
    for (const file of await entries(commands, true)) {
      if (!file.endsWith('.md')) continue;
      await add(prefix + file.slice(0, -3).replaceAll(path.sep, ':'), path.join(commands, file), origin, source);
    }
  };

  for (const dir of upwards(cwd)) {
    const claude = path.join(dir, '.claude');
    // The data folder is a `.claude` too, and it is the user's rather than a project's.
    if (path.resolve(claude).toLowerCase() === path.resolve(dataRoot).toLowerCase()) continue;
    await addRoot(claude, '', 'project', dir);
  }
  await addRoot(dataRoot, '', 'user', null);

  for (const account of await entries(path.join(dataRoot, 'skills', 'synced'))) {
    await addSkills(path.join(dataRoot, 'skills', 'synced', account), `${SYNCED_PREFIX}:`, 'claude-ai', null);
  }
  const syncedPlugins = path.join(dataRoot, 'plugins', 'synced');
  for (const account of await entries(syncedPlugins)) {
    for (const dir of await entries(path.join(syncedPlugins, account))) {
      // `name~g3` is the third generation of `name`, not another plugin.
      const plugin = dir.replace(/~g\d+$/, '');
      await addRoot(path.join(syncedPlugins, account, dir), `${plugin}:`, 'plugin', plugin);
    }
  }
  for (const { plugin, installPath } of await installedPlugins(dataRoot)) {
    await addRoot(installPath, `${plugin}:`, 'plugin', plugin);
  }
  return found;
}

async function installedPlugins(dataRoot: string): Promise<Array<{ plugin: string; installPath: string }>> {
  const file = path.join(dataRoot, 'plugins', 'installed_plugins.json');
  let raw: unknown;
  try {
    raw = JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (err) {
    // No plugins at all is ordinary; a file that is there and cannot be read is not.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn(`could not read ${file}: ${String(err)}`);
    return [];
  }
  const out: Array<{ plugin: string; installPath: string }> = [];
  const plugins = isRec(raw) && isRec(raw.plugins) ? raw.plugins : {};
  for (const [key, installs] of Object.entries(plugins)) {
    for (const install of Array.isArray(installs) ? installs : []) {
      const installPath = isRec(install) ? str(install.installPath) : null;
      // `name@marketplace`, and the skill is offered under the name alone.
      const plugin = key.split('@')[0];
      // One entry per project it is installed for, and all of them can share the folder.
      if (installPath && !out.some((p) => p.plugin === plugin && p.installPath === installPath)) out.push({ plugin, installPath });
    }
  }
  return out;
}

/** What the transcript itself said about a skill that was used. */
export interface RecordedSkill {
  /** The folder it was read from. */
  folder: string | null;
  /** `plugin`, `bundled`, `projectSettings`… — the CLI's word, where it gave one. */
  kind: string | null;
}

const KIND_ORIGIN: Record<string, SkillOrigin> = {
  bundled: 'bundled',
  plugin: 'plugin',
  projectSettings: 'project',
  localSettings: 'project',
  userSettings: 'user',
};

const inside = (child: string, parent: string): boolean => {
  const rel = path.relative(parent.toLowerCase(), child.toLowerCase());
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

function recordedOrigin(name: string, recorded: RecordedSkill, dataRoot: string): SkillSource | null {
  const { folder, kind } = recorded;
  // That it ran is all there is, and a prefix is no evidence: a command in a
  // subfolder has one too. The disk knows better.
  if (!folder && !kind) return null;
  const plugin = prefixOf(name);
  const project = folder ? /^(.*)[\\/]\.claude[\\/]skills[\\/]/i.exec(folder)?.[1] : undefined;
  let origin: SkillOrigin | null = null;
  // The folder first: the CLI's word calls a skill claude.ai synced down a plugin's.
  if (folder) {
    if (/[\\/]bundled-skills[\\/]/i.test(folder)) origin = 'bundled';
    else if (inside(folder, path.join(dataRoot, 'skills', 'synced'))) origin = 'claude-ai';
    else if (inside(folder, path.join(dataRoot, 'plugins'))) origin = 'plugin';
    else if (inside(folder, path.join(dataRoot, 'skills'))) origin = 'user';
  }
  if (plugin === SYNCED_PREFIX) origin ??= 'claude-ai';
  origin ??= (kind && KIND_ORIGIN[kind]) || (project ? 'project' : plugin ? 'plugin' : null);
  if (!origin) return null;
  return {
    origin,
    source: origin === 'plugin' ? plugin : origin === 'project' ? (project ?? null) : null,
    evidence: 'recorded',
    // A bundled skill is unpacked into a temp folder of that one CLI version.
    folders: folder && origin !== 'bundled' ? [folder] : [],
  };
}

/** Where a skill came from: what the transcript says, or the best of the files that carry its name. */
export function originOf(
  { name, description }: { name: string; description: string | null },
  recorded: RecordedSkill | null,
  files: Map<string, SkillFile[]>,
  dataRoot: string,
): SkillSource {
  const said = recorded && recordedOrigin(name, recorded, dataRoot);
  if (said) return said;
  const named = files.get(name) ?? [];
  const matched = named.filter((f) => description !== null && sameDescription(description, f.description));
  const fitting = matched.length > 0 ? matched : named;
  if (fitting.length > 0) {
    const { origin, source } = fitting[0];
    return {
      origin,
      source,
      evidence: matched.length > 0 ? 'matched' : 'named',
      // Of two project folders the nearest wins, and they were looked in from
      // there up. Nothing says so of any other pair.
      folders: fitting.filter((f, i) => i === 0 || f.origin !== 'project').map((f) => f.folder),
    };
  }
  const prefix = prefixOf(name);
  return {
    origin: prefix === null ? 'bundled' : prefix === SYNCED_PREFIX ? 'claude-ai' : 'unknown',
    source: prefix === SYNCED_PREFIX ? null : prefix,
    evidence: 'assumed',
    folders: [],
  };
}

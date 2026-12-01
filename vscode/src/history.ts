// Branches and history from `branch --json` and `log --json` (docs/cli-json.md in pyn); no vscode import.

import { Changes } from './model';

export interface Branch {
  name: string;
  head: string | null;
  ahead?: number;
}

export interface BranchDoc {
  current: string | null;
  branches: Branch[];
}

export interface LogEntry {
  commit: string;
  author: string;
  at: string;
  summary: string;
  published: boolean;
  revision?: number | null;
  deleted?: boolean;
  restored_from?: number | null;
}

export function shortId(id: string | null | undefined): string {
  return (id ?? '').slice(0, 8);
}

// `main*` working changes, `+` staged, `!` merge conflicts, as the git extension marks them.
export function branchTitle(current: string | null, changes: Changes): string {
  const name = current ?? 'detached';
  const marks = (changes.working.length ? '*' : '') + (changes.staged.length ? '+' : '') + (changes.merge.length ? '!' : '');
  return name + marks;
}

export interface BranchPick {
  name: string;
  description: string;
  current: boolean;
}

export function branchPicks(doc: BranchDoc): BranchPick[] {
  return [...doc.branches]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b) => {
      const ahead = b.ahead ? `${b.ahead}↑` : '';
      const description = [shortId(b.head), ahead, b.name === doc.current ? 'current' : ''].filter(Boolean).join(' · ');
      return { name: b.name, description, current: b.name === doc.current };
    });
}

// Whitespace runs become `-`, as the git extension does by default.
export function branchName(input: string): string {
  return input.trim().replace(/\s+/g, '-');
}

export function branchNameError(name: string, existing: readonly string[]): string | undefined {
  if (!name) return 'Please provide a branch name.';
  if (existing.includes(name)) return `Branch "${name}" already exists.`;
  return undefined;
}

const UNITS: [number, string][] = [
  [365 * 24 * 3600, 'year'],
  [30 * 24 * 3600, 'month'],
  [7 * 24 * 3600, 'week'],
  [24 * 3600, 'day'],
  [3600, 'hour'],
  [60, 'minute'],
];

export function relativeTime(iso: string, now: number = Date.now()): string {
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (Number.isNaN(seconds)) return '';
  if (seconds < 60) return 'now';
  for (const [size, unit] of UNITS) {
    const n = Math.floor(seconds / size);
    if (n >= 1) return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  }
  return 'now';
}

// A file's content by published revision (`get --rev`) or by commit (`get --commit`, for unpublished commits).
export type FileRef = { revision: number } | { commit: string };

export interface FileRevision {
  entry: LogEntry;
  // Content this entry shows; undefined for a deletion, or an unpublished commit when the CLI cannot read one.
  ref?: FileRef;
  // Content before it, the left side of its diff.
  previous?: FileRef;
}

export function fileRevisions(entries: readonly LogEntry[], local = false): FileRevision[] {
  const readable = (e: LogEntry | undefined): FileRef | undefined => {
    if (!e || e.deleted) return undefined;
    if (e.published) return typeof e.revision === 'number' ? { revision: e.revision } : undefined;
    return local ? { commit: e.commit } : undefined;
  };
  return entries.map((entry, i) => ({ entry, ref: readable(entry), previous: readable(entries[i + 1]) }));
}

export function refLabel(ref: FileRef): string {
  return 'revision' in ref ? String(ref.revision) : shortId(ref.commit);
}

export function getArgs(rel: string, ref: FileRef): string[] {
  return ['get', rel, ...('revision' in ref ? ['--rev', String(ref.revision)] : ['--commit', ref.commit])];
}

// Changes when the branch, its head, or what is to publish or fetch does.
export function historyKey(doc: BranchDoc | undefined, unpublished: number, behind: number): string {
  const head = doc?.branches.find((b) => b.name === doc.current)?.head ?? '';
  return [doc?.current ?? '', head, unpublished, behind].join('|');
}

// Branches and history from `branch --json` and `log --json` (docs/cli-json.md in pyn); no vscode import.

import { Changes, MarkdownSink, revisionNumber } from './model';

export interface Branch {
  name: string;
  head: string | null;
  ahead?: number;
}

export interface BranchDoc {
  current: string | null;
  // The HEAD commit; null with the local store off, absent from older CLIs.
  head?: string | null;
  branches: Branch[];
}

export interface LogEntry {
  commit: string;
  author: string;
  at: string;
  summary: string;
  // The message after the subject; absent from CLIs older than 0.4.8.
  body?: string;
  published: boolean;
  revision?: number | null;
  deleted?: boolean;
  restored_from?: number | null;
  // Absent from older CLIs; null for an unpublished commit or a revision made before modes were recorded.
  mode?: 'shared' | 'exclusive' | null;
}

// The detached commit: the CLI's `head` when it names one, else the one this extension checked out (older CLIs).
export function detachedCommit(
  status: { branch?: string | null; detached?: boolean; head?: string },
  remembered?: string,
): string | undefined {
  if (status.branch !== null && status.detached !== true) return undefined;
  return status.head || remembered;
}

const HOVER_LIMIT = 4000;

// A commit's description as plain text for a hover: it is never rendered as Markdown, so nothing in it is fetched or run.
export function bodyText(entry: { body?: string }): string {
  const text = entry.body?.trim() ?? '';
  return text.length > HOVER_LIMIT ? `${text.slice(0, HOVER_LIMIT)}\n\n…` : text;
}

// The hover of a commit. Only the syntax is Markdown; the author, message, description and state are escaped text.
export function commitTooltip(
  md: MarkdownSink,
  entry: LogEntry,
  state: string,
  when: (iso: string) => string,
): void {
  md.appendMarkdown('$(account) **');
  md.appendText(entry.author);
  md.appendMarkdown('**, ');
  md.appendText(when(entry.at));
  md.appendMarkdown('\n\n');
  md.appendText(entry.summary);
  if (moreMark(entry)) {
    md.appendMarkdown('\n\n');
    md.appendText(bodyText(entry));
  }
  md.appendMarkdown('\n\n---\n\n$(git-commit) ');
  md.appendText(shortId(entry.commit));
  if (state) {
    md.appendMarkdown(' · ');
    md.appendText(state);
  }
}

// After the author: `…` marks a commit that has more to read than its subject.
export function moreMark(entry: { body?: string }): string {
  return entry.body?.trim() ? '…' : '';
}

// Ten hex digits, as `pyn log` abbreviates.
export function shortId(id: string | null | undefined): string {
  return (id ?? '').slice(0, 10);
}

// `main*` working changes, `+` staged, `!` merge conflicts, as the git extension marks them. A detached HEAD shows its
// commit's short hash when known.
export function branchTitle(current: string | null, changes: Changes, detachedAt?: string): string {
  const name = current ?? (detachedAt ? shortId(detachedAt) : 'detached');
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
  if (name.startsWith('-')) return 'A branch name cannot start with "-".';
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

// A file's content by published revision (`get --rev`), by commit (`get --commit`), or the server's newest (`get`),
// where `latest` is its content id so that each version has its own document.
export type FileRef = { revision: number } | { commit: string } | { latest: string };

export interface FileRevision {
  entry: LogEntry;
  // Content this entry shows; undefined for a deletion, or an unpublished commit when the CLI cannot read one.
  ref?: FileRef;
  // Content before it, the left side of its diff, and the commit that made it.
  previous?: FileRef;
  previousCommit?: string;
  // Whether revision numbers are shown for this path.
  numbered: boolean;
}

// Numbered when the newest published revision is exclusive, as `pyn log` decides; a CLI without `mode` numbers every path.
export function numberedPath(entries: readonly LogEntry[]): boolean {
  if (entries.every((e) => e.mode === undefined)) return true;
  const newest = entries.find((e) => e.published);
  return newest?.mode === 'exclusive';
}

export function fileRevisions(entries: readonly LogEntry[], local = false): FileRevision[] {
  const readable = (e: LogEntry | undefined): FileRef | undefined => {
    if (!e || e.deleted) return undefined;
    const revision = e.published ? revisionNumber(e.revision) : null;
    if (revision !== null) return { revision };
    return local ? { commit: e.commit } : undefined;
  };
  const numbered = numberedPath(entries);
  return entries.map((entry, i) => ({
    entry,
    ref: readable(entry),
    previous: readable(entries[i + 1]),
    previousCommit: entries[i + 1]?.commit,
    numbered,
  }));
}

// The published commit an unpushed change of a path starts from. None when the server is ahead too: `log` lists the
// commits HEAD lacks as published as well.
export function publishedBase(states: readonly string[], entries: readonly LogEntry[]): string | undefined {
  if (states.includes('behind')) return undefined;
  const entry = entries.find((e) => e.published);
  return entry && !entry.deleted ? entry.commit : undefined;
}

// A revision number for a numbered path, else the commit's short hash.
export function refLabel(ref: FileRef, commit: string, numbered: boolean): string {
  return numbered && 'revision' in ref ? String(ref.revision) : shortId(commit);
}

// The hover's state after the hash: unpushed, deleted, or the revision number of a numbered path.
export function revisionState(entry: LogEntry, numbered: boolean): string {
  if (!entry.published) return 'Not pushed yet';
  const rev = (numbered && revisionNumber(entry.revision)) || undefined;
  if (entry.deleted) return rev === undefined ? 'Deleted' : `Deleted in revision ${rev}`;
  return rev === undefined ? '' : `Revision ${rev}`;
}

// A branch with no upstream has no `ahead`; a detached HEAD or a CLI without `branch --json` never needs publishing.
export function unpublishedBranch(doc: BranchDoc | undefined, current: string | null | undefined): string | undefined {
  if (!doc || !current) return undefined;
  // With the local store off no branch has `ahead` and `head` is null, so its absence says nothing.
  if (!doc.head && !doc.branches.some((b) => b.ahead !== undefined)) return undefined;
  const branch = doc.branches.find((b) => b.name === current);
  return branch && branch.ahead === undefined ? current : undefined;
}

export function publishArgs(branch: string): string[] {
  return ['push', '--set-upstream', 'origin', branch];
}

export function checkoutArgs(rel: string, commit: string): string[] {
  return ['checkout', '--yes', commit, '--', rel];
}

// `--force` discards local changes the switch would overwrite; without it the CLI stops and changes nothing.
export function detachArgs(commit: string, force = false): string[] {
  return ['checkout', '--detach', ...(force ? ['--force'] : []), commit];
}

export function getArgs(rel: string, ref: FileRef): string[] {
  const version = 'revision' in ref ? ['--rev', String(ref.revision)] : 'commit' in ref ? ['--commit', ref.commit] : [];
  return ['get', ...version, '--', rel];
}

// Changes when the branch, its head, or what is to publish or fetch does.
export function historyKey(doc: BranchDoc | undefined, unpublished: number, behind: number): string {
  const head = doc?.branches.find((b) => b.name === doc.current)?.head ?? '';
  return [doc?.current ?? '', head, doc?.head ?? '', unpublished, behind].join('|');
}

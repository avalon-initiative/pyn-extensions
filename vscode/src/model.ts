// Pure state derived from the CLI's JSON documents (docs/cli-json.md in pyn); no vscode import so it unit-tests in node.

export type Mode = 'shared' | 'exclusive' | '-';

export interface LockInfo {
  owner: string;
  mine?: boolean;
  acquired_at?: string;
  expires_at?: string | null;
}

export interface StatusFile {
  path: string;
  mode: Mode;
  revision: number | null;
  staged: '-' | 'added' | 'modified' | 'deleted';
  states: string[];
  lock: LockInfo | null;
}

export interface StatusDoc {
  // Absent from CLIs older than `branch --json`; null on a detached HEAD.
  branch?: string | null;
  files: StatusFile[];
  counts: Record<string, number>;
  unpublished_commits: number;
  // The HEAD commit id; absent from CLIs older than 0.4.x.
  head?: string;
  detached?: boolean;
}

export interface FileEntry {
  path: string;
  mode: Mode;
  revision: number | null;
  // Blob id of the newest version; absent from older servers.
  content?: string;
  lock: LockInfo | null;
}

export type ChangeKind = 'modified' | 'added' | 'deleted' | 'untracked' | 'conflict' | 'committed';

export interface Change {
  path: string;
  kind: ChangeKind;
  mode: Mode;
  revision: number | null;
  head?: number | null;
  // An incoming file's content id on the server, set when it has no revision number.
  content?: string;
}

export interface Changes {
  staged: Change[];
  working: Change[];
  merge: Change[];
  incoming: Change[];
  // Files in unpublished local commits; the CLI does not say how they changed, so the kind is 'committed'.
  outgoing: Change[];
}

// A shared file has no revision (null, or 0 from some CLI output), so it says nothing about whether the file exists.
export function revisionNumber(revision: number | null | undefined): number | null {
  return revision || null;
}

// `files` is the server listing; an incoming change's `head` is the server's revision of the path.
export function changesOf(status: StatusDoc, files: FileEntry[] = [], serverless = false): Changes {
  const out: Changes = { staged: [], working: [], merge: [], incoming: [], outgoing: [] };
  const server = new Map(files.map((f) => [f.path, f]));
  for (const f of status.files) {
    const revision = revisionNumber(f.revision);
    const base = { path: f.path, mode: f.mode, revision };
    if (f.states.includes('unmerged')) {
      out.merge.push({ ...base, kind: 'conflict' });
      continue;
    }
    // A file only the server has is `new` with no revision here, and nothing staged for it.
    const onServer = !serverless && f.states.includes('new') && f.staged === '-' && revision === null && server.has(f.path);
    if (!serverless && (f.states.includes('behind') || onServer)) {
      const there = server.get(f.path);
      const head = revisionNumber(there?.revision);
      const kind: ChangeKind = onServer ? 'added' : there ? 'modified' : 'deleted';
      out.incoming.push({ ...base, kind, head, ...(head === null && there?.content ? { content: there.content } : {}) });
    }
    if (!serverless && f.states.includes('local_commit')) out.outgoing.push({ ...base, kind: 'committed' });
    if (f.staged !== '-') {
      out.staged.push({ ...base, kind: f.staged === 'added' ? 'added' : f.staged });
    }
    const kind = onServer ? undefined : workingKind(f.states);
    if (kind) out.working.push({ ...base, kind });
  }
  return out;
}

function workingKind(states: string[]): ChangeKind | undefined {
  if (states.includes('deleted_locally')) return 'deleted';
  if (states.includes('untracked')) return 'untracked';
  if (states.includes('new')) return 'added';
  if (states.includes('modified')) return 'modified';
  return undefined;
}

// `offline`: an exclusive file in a repository with no server, where nobody can hold a lock yet.
export type LockState = 'shared' | 'free' | 'mine' | 'other' | 'offline';

export interface PathState {
  path: string;
  mode: Mode;
  lock: LockState;
  owner?: string;
  acquiredAt?: string;
  expiresAt?: string | null;
  revision: number | null;
  needsLock: boolean;
  // Edited on an older revision than the head its lock was taken at; commit and push refuse it until one side is kept.
  needsResolve: boolean;
  // Changed in a local commit that is not pushed yet.
  unpushed?: boolean;
}

// Server files merged with local status: status wins for paths it lists (new local files, workspace revisions).
export function pathStates(files: FileEntry[], status: StatusDoc, me: string, serverless = false): Map<string, PathState> {
  const out = new Map<string, PathState>();
  const put = (
    path: string,
    mode: Mode,
    lock: LockInfo | null,
    revision: number | null,
    needsLock: boolean,
    needsResolve: boolean,
    unpushed = false,
  ) => {
    if (mode === '-') return;
    const state: LockState =
      mode === 'shared' ? 'shared' : !lock ? (serverless ? 'offline' : 'free') : lock.mine === true || lock.owner === me ? 'mine' : 'other';
    out.set(path, {
      path,
      mode,
      lock: state,
      owner: lock?.owner,
      acquiredAt: lock?.acquired_at,
      expiresAt: lock?.expires_at,
      revision,
      needsLock,
      needsResolve,
      unpushed,
    });
  };
  for (const f of files) put(f.path, f.mode, f.lock, revisionNumber(f.revision), false, false);
  for (const f of status.files) {
    const needsLock = f.states.includes('needs_lock') || f.states.includes('blocked_by_lock');
    const known = out.get(f.path);
    if (f.states.includes('deleted_locally') && !known) continue;
    const mode = f.mode === '-' ? (known?.mode ?? '-') : f.mode;
    put(f.path, mode, f.lock ?? null, revisionNumber(f.revision) ?? known?.revision ?? null, needsLock, f.states.includes('needs_resolve'), f.states.includes('local_commit'));
  }
  return out;
}

export interface LockGroups {
  mine: PathState[];
  others: PathState[];
  free: PathState[];
}

export function lockGroups(states: Iterable<PathState>): LockGroups {
  const g: LockGroups = { mine: [], others: [], free: [] };
  for (const s of states) {
    if (s.lock === 'mine') g.mine.push(s);
    else if (s.lock === 'other') g.others.push(s);
    else if (s.lock === 'free') g.free.push(s);
  }
  const byPath = (a: PathState, b: PathState) => a.path.localeCompare(b.path);
  g.mine.sort(byPath);
  g.others.sort(byPath);
  g.free.sort(byPath);
  return g;
}

export interface CliError {
  code: string;
  status?: number;
  message: string;
  lock?: LockInfo & { path: string };
}

export function parseDoc<T>(stdout: string): { doc?: T; error?: CliError } {
  const line = stdout.trim().split('\n').filter(Boolean).pop();
  if (!line) return {};
  const parsed = JSON.parse(line) as { error?: CliError } & T;
  if (parsed.error) return { error: parsed.error };
  return { doc: parsed };
}

export interface LockEvent {
  type: string;
  path: string;
  holder: string | null;
  actor: string | null;
  expires_at?: string | null;
  // When the policy's lease cap ends the lock; null or absent when there is no cap.
  renewable_until?: string | null;
}

export function parseLockEvent(line: string): LockEvent | undefined {
  try {
    const e = JSON.parse(line) as Partial<LockEvent> & { version?: number };
    if (typeof e.type !== 'string' || typeof e.path !== 'string') return undefined;
    return {
      type: e.type,
      path: e.path,
      holder: e.holder ?? null,
      actor: e.actor ?? null,
      expires_at: e.expires_at ?? null,
      renewable_until: e.renewable_until ?? null,
    };
  } catch {
    return undefined;
  }
}

export function isRelease(e: LockEvent): boolean {
  return e.type === 'lock.released' || e.type === 'lock.expired' || e.type === 'lock.forced';
}

export interface Pending {
  base: number;
  head: number;
}

// `lock --json`; `needs_resolve` when the copy was edited on an older revision, `kept` and `set_aside` after a side is kept.
export interface LockDoc {
  lock: LockInfo & { path: string };
  needs_resolve?: Pending;
  kept?: 'mine' | 'theirs';
  set_aside?: string;
}

export function needsResolveText(path: string, p?: Pending): string {
  const head = p ? `revision ${p.head}` : 'the server\'s revision';
  const edited = p
    ? `${path} has your changes on revision ${p.base}, and the lock was taken at revision ${p.head}.`
    : `${path} has your changes on an older revision than the one its lock was taken at.`;
  return `${edited} Keep Mine makes them an edit of ${head}; Take Theirs brings in ${head} and keeps yours as ${path}.mine.`;
}

export function needsResolvePaths(status: StatusDoc): string[] {
  return status.files.filter((f) => f.states.includes('needs_resolve')).map((f) => f.path);
}

// A renewal helps only while the lease ends before the policy's cap.
export function canRenew(expiresAt: string | null | undefined, renewableUntil: string | null | undefined): boolean {
  if (!renewableUntil || !expiresAt) return true;
  const cap = Date.parse(renewableUntil);
  const end = Date.parse(expiresAt);
  return Number.isNaN(cap) || Number.isNaN(end) || end < cap;
}

export interface Expiring {
  path: string;
  expiresAt: string | null;
  renewable: boolean;
}

// A `lock.expiring` event for a lock the signed-in user holds.
export function expiringOf(e: LockEvent, me: string): Expiring | undefined {
  if (e.type !== 'lock.expiring' || !me || e.holder !== me) return undefined;
  const expiresAt = e.expires_at ?? null;
  return { path: e.path, expiresAt, renewable: canRenew(expiresAt, e.renewable_until) };
}

export function expiringText(x: Expiring, when: (iso: string) => string): string {
  const end = x.expiresAt ? `ends ${when(x.expiresAt)}` : 'ends soon';
  const tail = x.renewable ? '' : ' It is held as long as the policy allows: commit or unlock it before then.';
  return `Your lock on ${x.path} ${end}.${tail}`;
}

export interface RenewDoc {
  renewed: (LockInfo & { path: string })[];
  at_limit: (LockInfo & { path: string })[];
}

export function renewText(doc: RenewDoc, when: (iso: string) => string): string {
  const until = (l: LockInfo & { path: string }) => (l.expires_at ? ` until ${when(l.expires_at)}` : '');
  const parts: string[] = [];
  if (doc.renewed.length === 1) parts.push(`Renewed ${doc.renewed[0].path}${until(doc.renewed[0])}.`);
  else if (doc.renewed.length) parts.push(`Renewed ${doc.renewed.length} locks.`);
  if (doc.at_limit.length) {
    const names = doc.at_limit.map((l) => l.path).join(', ');
    parts.push(`Held as long as the policy allows, commit or unlock: ${names}.`);
  }
  return parts.join(' ') || 'You hold no locks to renew.';
}

// Newest first, without duplicates.
export function pushHistory(history: readonly string[], message: string, max = 50): string[] {
  const m = message.trim();
  if (!m) return [...history];
  return [m, ...history.filter((h) => h !== m)].slice(0, max);
}

export function hasConflictMarkers(text: string): boolean {
  return /^<{7}(?: |$)[\s\S]*^={7}$[\s\S]*^>{7}(?: |$)/m.test(text);
}

// Web app routes (pyn-web): `/<owner>/<name>` and `/<owner>/<name>/blob/<path>`, on the server's origin.
export function webUrl(server: string, repo: string, rel?: string): string {
  const seg = (s: string) => s.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const base = `${server.trim().replace(/\/+$/, '')}/${seg(repo)}`;
  return rel ? `${base}/blob/${seg(rel)}` : base;
}

export function lockHolderText(state: PathState, when: (iso: string) => string): string {
  const lease = state.expiresAt ? ` The lease ends ${when(state.expiresAt)}.` : '';
  const since = state.acquiredAt ? ` since ${when(state.acquiredAt)}` : '';
  switch (state.lock) {
    case 'shared':
      return `${state.path} is shared: it merges and needs no lock.`;
    case 'free':
      return `Nobody holds the lock on ${state.path}.`;
    case 'offline':
      return `${state.path} is exclusive: ${LOCKS_NEED_SERVER}.`;
    case 'mine':
      return `You hold the lock on ${state.path}${since}.${lease}`;
    case 'other':
      return `${state.path} is locked by ${state.owner}${since}.${lease}`;
  }
}

// `--message=` keeps a message that starts with `-` from being read as an option.
// An empty message is only for a merge commit, where the CLI writes its own.
export function commitArgs(message: string, all = false): string[] {
  return ['commit', ...(message ? [`--message=${message}`] : []), ...(all ? ['-a', '-u'] : [])];
}

// An empty message keeps the tip's (`--no-edit`); either form keeps the CLI from opening an editor.
export function amendArgs(message: string): string[] {
  const m = message.trim();
  return ['commit', '--amend', ...(m ? [`--message=${m}`] : ['--no-edit'])];
}

// `commit --amend` with a path is a usage error either way (exit 129); a CLI without amend on a pyn server says the
// flag applies to a git repository, one predating the flag rejects it as an unexpected argument.
export function amendSupported(code: number, stderr: string): boolean {
  return code === 129 && !/applies to a git repository|unexpected argument/.test(stderr);
}

// The oldest supported full release; 0.3.2-testing already has `branch --json` and `log --json`, but is a test build.
export const CLI_MINIMUM = '0.3.3';

// Reads `pyn --version` ("pyn 0.3.3"); a pre-release suffix counts as its release.
export function cliVersionProblem(stdout: string): string | undefined {
  const found = /^\s*pyn (\d+\.\d+\.\d+)/.exec(stdout)?.[1];
  const need = `pyn for VS Code needs pyn CLI ${CLI_MINIMUM} or later`;
  if (!found) return `${need}, and could not read the version of the one it found. Check pyn.path in settings.`;
  const [a, b] = [found, CLI_MINIMUM].map((v) => v.split('.').map(Number));
  const cmp = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  return cmp >= 0 ? undefined : `${need} (found ${found}). Update the CLI, or set pyn.path to a newer one.`;
}

// A spawn failure other than a missing binary (EACCES when pyn.path is a directory, for one).
export function spawnProblem(bin: string, e: unknown): string {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  return `Could not run the pyn CLI at "${bin}"${code ? ` (${code})` : ''}. Set pyn.path in settings to the pyn executable.`;
}

// Hands out tokens for runs of an async operation; only the newest run's token stays current.
export class Generation {
  private n = 0;

  next(): () => boolean {
    const mine = ++this.n;
    return () => mine === this.n;
  }

  cancel(): void {
    this.n++;
  }
}

// Only a held lock has a colour of its own: the others would read as VS Code's change colours.
export function isHeld(lock: PathState['lock']): boolean {
  return lock === 'mine' || lock === 'other';
}

// The CLI's error code for a command that needs a server in a repository with none (pyn#2400).
export function isNoServer(e: unknown): boolean {
  return (e as { code?: unknown } | undefined)?.code === 'no_server';
}

export function isTimeout(e: unknown): boolean {
  return (e as { code?: unknown } | undefined)?.code === 'timeout';
}

function serverName(server: string): string {
  return server ? `The pyn server at ${server}` : 'The pyn server';
}

export function timeoutText(server: string): string {
  return `${serverName(server)} is not answering. Check the connection; the next refresh tries again.`;
}

// A write is never stopped: it may already have changed something, so it is waited for.
export function stillWaitingText(server: string, command: string): string {
  return `${serverName(server)} is not answering. pyn ${command} is still waiting for it.`;
}

// `unpublished_commits` is absent from CLIs that predate it, which publish an empty branch all the same.
export function hasOwnCommits(status: Pick<StatusDoc, 'unpublished_commits'>): boolean {
  return status.unpublished_commits !== 0;
}

export const LOCKS_NEED_SERVER = 'locks start with a server';

export const NO_SERVER_TEXT =
  'This repository has no server yet. Locks, push, pull and the web app start with one: connect it with `pyn config set server <url>` and `pyn config set repo <owner/name>`.';

// The first CLI that answers `status` and `files` in a repository with no server.
export const CLI_SERVERLESS_MINIMUM = '0.4.8';

export const serverlessCliText = `This repository has no server, and working without one needs pyn CLI ${CLI_SERVERLESS_MINIMUM} or later. Update the CLI, or connect a server with \`pyn config set server <url>\`.`;

// Without a server, the last commit is the base of a change: a tracked file, when the CLI can read a commit.
export function committedBase(kind: ChangeKind | undefined, tracked: boolean, head: string | undefined, canRead: boolean): boolean {
  return canRead && !!head && tracked && kind !== 'untracked' && kind !== 'added';
}

// Probing for a server is a process per call, so a repository known to have none is asked again at most this often.
export const SERVER_RECHECK_MS = 5000;

export function recheckDue(serverless: boolean, last: number, now: number): boolean {
  return serverless && now - last >= SERVER_RECHECK_MS;
}

export type StatusBarPart = 'branch' | 'publish' | 'sync' | 'locks' | 'resolve';

export function statusBarParts(o: { serverless: boolean; branch: boolean; unpublished: boolean; resolve: number }): StatusBarPart[] {
  const out: StatusBarPart[] = o.branch ? ['branch'] : [];
  if (o.serverless) return out;
  out.push(o.unpublished ? 'publish' : 'sync', 'locks');
  if (o.resolve > 0) out.push('resolve');
  return out;
}

export function pushesAfterCommit(setting: boolean, serverless: boolean): boolean {
  return setting && !serverless;
}

export interface MarkdownSink {
  appendText(value: string): unknown;
  appendMarkdown(value: string): unknown;
}

// Markdown syntax is written by us; every name, path and date goes through appendText, which escapes it.
export function lockTooltip(md: MarkdownSink, state: PathState, waiting: boolean, when: (iso: string) => string): void {
  md.appendMarkdown('**');
  md.appendText(state.path);
  md.appendMarkdown('**\n\n');
  if (state.lock === 'free') md.appendMarkdown('$(person) Exclusive, nobody holds it. Lock it to edit.');
  if (state.lock === 'mine') md.appendMarkdown('$(lock) You hold the lock.');
  if (state.lock === 'other') {
    md.appendMarkdown('$(lock) Locked by **');
    md.appendText(state.owner ?? '');
    md.appendMarkdown('**.');
  }
  if (state.expiresAt) {
    md.appendMarkdown('\n\nLease ends ');
    md.appendText(when(state.expiresAt));
    md.appendMarkdown('.');
  }
  if (state.needsLock) md.appendMarkdown('\n\nYou changed it locally: lock it before pushing.');
  if (state.needsResolve) {
    md.appendMarkdown('\n\n$(warning) Edited on an older revision: keep mine or take theirs before committing.');
  }
  if (state.unpushed) md.appendMarkdown('\n\n$(cloud-upload) Committed, not pushed: the lock is waiting on the push.');
  if (waiting) md.appendMarkdown("\n\n$(bell) You'll be told when it is free.");
}

// A path given to `add` or `restore` is read as a pattern (`tex[1].txt` also matches `tex1.txt`) unless it says it is literal.
export function literal(rel: string): string {
  return `:(literal)${rel}`;
}

export function addArgs(paths: readonly string[]): string[] {
  return ['add', '--', ...paths.map(literal)];
}

export function unstageArgs(paths: readonly string[]): string[] {
  return ['restore', '--staged', '--', ...paths.map(literal)];
}

// The branch a command was started on and the one it finds after reading the state again; `undefined` when the CLI names none.
export type Seen = string | null | undefined;

export const branchWord = (b: Seen): string => (b === null ? 'a detached HEAD' : `"${b}"`);

// Empty when nothing changed or the CLI names no branch; else what to ask before going on, with both names.
export function branchChangeText(seen: Seen, now: Seen, question: string, repo?: string): string | undefined {
  if (seen === undefined || now === undefined || seen === now) return undefined;
  const where = repo ? ` in ${repo}` : '';
  return `The branch${where} was ${branchWord(seen)} when you started, and is ${branchWord(now)} now. ${question}`;
}

// The branch moved while the state was being read, so what was read belongs to another branch.
export function branchMovedText(now: Seen, repo?: string): string {
  return `The branch${repo ? ` in ${repo}` : ''} changed to ${branchWord(now)} while pyn was reading the files. Nothing was done; try again.`;
}

// Splits selected rows by their repository: a path means another file in the next one.
export function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) out.set(key(item), [...(out.get(key(item)) ?? []), item]);
  return out;
}

export function nothingToPublishText(branch: string): string {
  return `There is nothing to publish: "${branch}" has no commit of its own yet.`;
}

export function names(paths: readonly string[], max = 5): string {
  const shown = paths.slice(0, max).join(', ');
  return paths.length > max ? `${shown} and ${paths.length - max} more` : shown;
}

// What to ask before Accept Current or Incoming replaces files; `edited` is the part of `paths` changed since the merge.
export function acceptText(side: 'Current' | 'Incoming', paths: readonly string[], edited: readonly string[], all: boolean): string | undefined {
  if (!edited.length && !all) return undefined;
  const what = paths.length === 1 ? paths[0] : `${paths.length} files`;
  const take = side === 'Current' ? 'your side of the merge' : 'the incoming side of the merge';
  const head = `${all ? `Accept All ${side}` : `Accept ${side}`} replaces ${what} with ${take}.`;
  if (!edited.length) return `${head} Replace?`;
  const verb = edited.length === 1 ? 'has' : 'have';
  return `${head} ${names(edited)} ${verb} been changed since the merge (edited by hand, conflict markers removed, or changes not saved), and that work is lost. Replace anyway?`;
}

// Whether `now` is what the merge wrote: conflict markers still there and the content as first seen.
export function editedSinceMerge(now: string, baseline: string | undefined, markers: boolean): boolean {
  return !markers || (baseline !== undefined && baseline !== now);
}

// Whether a merge awaits its commit: files in Merge Changes, or all of them resolved and staged since.
export function mergingNow(inMerge: number, staged: number, was: boolean): boolean {
  return inMerge > 0 || (was && staged > 0);
}

// The server has commits this branch lacks and the branch has commits the server lacks: a push is refused.
// A file only the server has counts as new here, not behind, so the incoming files count too.
export function diverged(status: Pick<StatusDoc, 'counts' | 'unpublished_commits'>, incoming: number): boolean {
  return ((status.counts.behind ?? 0) > 0 || incoming > 0) && (status.unpublished_commits ?? 0) > 0;
}

export interface PullState {
  merging: boolean;
  abortable: boolean;
  branch: string | null | undefined;
  noUpstream: string | undefined;
  staged: readonly Change[];
  working: readonly Change[];
  incoming: readonly Change[];
  // Incoming paths with changes in an editor that are not saved.
  unsaved: readonly string[];
}

export function mergeFirstText(abortable: boolean): string {
  return `A merge is in progress. Resolve the files in Merge Changes, stage them and commit${abortable ? ', or abort the merge' : ''}, then try again.`;
}

// Why `pyn pull` cannot start, from the state the person saw: the CLI refuses these too, and says it less plainly.
export function pullBlock(s: PullState): string | undefined {
  if (s.merging) return mergeFirstText(s.abortable);
  if (s.branch === null) return 'Pull needs a branch: this is a detached HEAD.';
  if (s.noUpstream) return `Pull needs "${s.noUpstream}" on the server: publish the branch first.`;
  if (s.staged.length) return `Pull needs your staged changes committed or unstaged first: ${names(s.staged.map((c) => c.path))}.`;
  const incoming = new Set(s.incoming.map((c) => c.path));
  const edited = s.working.filter((c) => c.kind !== 'untracked' && incoming.has(c.path)).map((c) => c.path);
  if (edited.length) return `Pull would overwrite your changes to ${names(edited)}. Commit or discard them first.`;
  if (s.unsaved.length) return `Save or revert the unsaved changes in ${names(s.unsaved)} first: pull updates ${s.unsaved.length === 1 ? 'it' : 'them'}.`;
  return undefined;
}

// `pyn update` skips a changed file but moves the branch past it, so the next push would drop the teammate's change (pyn#2562).
export function updateBlock(changes: Pick<Changes, 'staged' | 'working' | 'incoming'>, unsaved: readonly string[]): string | undefined {
  const incoming = new Set(changes.incoming.map((c) => c.path));
  const edited = [...changes.staged, ...changes.working].filter((c) => c.kind !== 'untracked').map((c) => c.path);
  const paths = [...new Set([...edited, ...unsaved])].filter((p) => incoming.has(p));
  if (!paths.length) return undefined;
  return `The server has a newer version of ${names(paths)}, which you changed. Commit your changes first, then Sync merges both; or discard them.`;
}

export function pullConflictText(paths: readonly string[]): string {
  return `Pull stopped: ${names(paths)} ${paths.length === 1 ? 'conflicts' : 'conflict'}. Resolve ${paths.length === 1 ? 'it' : 'them'} in Merge Changes, stage ${paths.length === 1 ? 'it' : 'them'}, commit, then Sync again. Nothing was pushed.`;
}

// Untracked here while the server has a file at the path: pull and update skip it, and a push would replace the server's.
export function untrackedOnServer(working: readonly Change[], files: readonly FileEntry[]): string[] {
  const server = new Set(files.map((f) => f.path));
  return working.filter((c) => c.kind === 'untracked' && server.has(c.path)).map((c) => c.path);
}

export function clashText(paths: readonly string[], action: string): string {
  const many = paths.length > 1;
  return `${names(paths)} ${many ? 'exist' : 'exists'} on the server and ${many ? 'are' : 'is'} not tracked here, so ${action} would skip ${many ? 'them' : 'it'}. Rename, move or delete the local ${many ? 'files' : 'file'} first, then try again.`;
}

export function stageClashText(paths: readonly string[]): string {
  const many = paths.length > 1;
  return `${names(paths)} ${many ? 'exist' : 'exists'} on the server and ${many ? 'are' : 'is'} not tracked here. Staging ${many ? 'them' : 'it'} replaces the server's ${many ? 'files' : 'file'} on the next push. Stage anyway?`;
}

export function stageMarkedText(marked: readonly string[]): string {
  return `${marked.length === 1 ? marked[0] : `${marked.length} files`} still contain${marked.length === 1 ? 's' : ''} conflict markers. Stage anyway?`;
}

// Files the merge brought in cleanly that were changed since, or are open with unsaved changes: aborting would lose that work.
export function editedAfterMerge(files: readonly StatusFile[], unsaved: (rel: string) => boolean): string[] {
  return files
    .filter((f) => f.states.includes('merged') && !f.states.includes('unmerged'))
    .filter((f) => f.states.includes('modified') || f.staged !== '-' || unsaved(f.path))
    .map((f) => f.path);
}

export function abortEditedText(paths: readonly string[]): string {
  return `${names(paths)} ${paths.length === 1 ? 'was' : 'were'} brought in by the merge and changed since. Aborting the merge would lose ${paths.length === 1 ? 'that work' : 'those changes'}. Commit or discard ${paths.length === 1 ? 'it' : 'them'} first.`;
}

export function commitMergeText(paths: readonly string[]): string {
  const one = paths.length === 1;
  return `${names(paths)} still ${one ? 'conflicts' : 'conflict'}. Resolve ${one ? 'it' : 'them'} in Merge Changes and stage ${one ? 'it' : 'them'}, then commit.`;
}

// The push failed and the files do not show why; the CLI's own words lead.
export function refusedText(reason: string): string {
  return `${reason}\n\nIf a teammate pushed first, pull and push again.`;
}

export function divergedText(branch: string | null | undefined): string {
  return `The server has commits ${branch ? `on "${branch}" ` : ''}that you do not have, so the push was refused. Pull them first, then push?`;
}

// What the CLI said, for a message: its last lines, which hold the reason.
export function failureText(stderr: string, stdout: string): string {
  const lines = (stderr.trim() || stdout.trim()).split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.slice(-4).join('\n');
}

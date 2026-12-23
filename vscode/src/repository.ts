import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { ChildProcess } from 'node:child_process';
import * as vscode from 'vscode';
import { Cli, PynError } from './cli';
import {
  Change,
  ChangeKind,
  Changes,
  Expiring,
  FileEntry,
  LockDoc,
  PathState,
  RenewDoc,
  StatusDoc,
  amendSupported,
  changesOf,
  committedBase,
  hasOwnCommits,
  isNoServer,
  mergingNow,
  isTimeout,
  editedSinceMerge,
  hasConflictMarkers,
  recheckDue,
  serverlessCliText,
  StatusBarPart,
  statusBarParts,
  expiringOf,
  expiringText,
  isRelease,
  parseLockEvent,
  pathStates,
  untrackedOnServer,
} from './model';
import { baseUri, refUri } from './base';
import { BranchDoc, LogEntry, branchTitle, detachArgs, detachedCommit, historyKey, publishedBase, shortId, unpublishedBranch } from './history';

const LETTERS: Record<ChangeKind, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  untracked: 'U',
  conflict: 'C',
  committed: '↑',
};

const TITLES: Record<ChangeKind, string> = {
  modified: 'Modified',
  added: 'Added',
  deleted: 'Deleted',
  untracked: 'Untracked',
  conflict: 'Conflict',
  committed: 'Committed, not pushed',
};

export class Resource implements vscode.SourceControlResourceState {
  constructor(
    readonly repo: Repository,
    readonly change: Change,
    readonly staged: boolean,
    readonly incoming = false,
    readonly outgoing = false,
  ) {}

  get resourceUri(): vscode.Uri {
    return this.repo.uriOf(this.change.path);
  }

  get command(): vscode.Command {
    return { command: 'pyn.openChange', title: 'Open Changes', arguments: [this] };
  }

  get decorations(): vscode.SourceControlResourceDecorations {
    const state = this.repo.stateOf(this.change.path);
    const lock = state?.lock === 'mine' ? ', locked by you' : state?.lock === 'other' ? `, locked by ${state.owner}` : '';
    const resolve = this.needsResolve ? ', needs resolve: keep mine or take theirs' : '';
    return {
      strikeThrough: this.change.kind === 'deleted',
      faded: false,
      tooltip: `${TITLES[this.change.kind]}${this.staged ? ' (staged)' : this.incoming ? ' on the server' : ''}, ${this.change.mode}${lock}${resolve}`,
    };
  }

  private get needsResolve(): boolean {
    return !this.incoming && this.repo.stateOf(this.change.path)?.needsResolve === true;
  }

  get contextValue(): string {
    return this.needsResolve ? `${this.change.kind}:needs_resolve` : this.change.kind;
  }
}

export class Repository implements vscode.Disposable {
  readonly scm: vscode.SourceControl;
  private readonly stagedGroup: vscode.SourceControlResourceGroup;
  private readonly workingGroup: vscode.SourceControlResourceGroup;
  private readonly mergeGroup: vscode.SourceControlResourceGroup;
  private readonly incomingGroup: vscode.SourceControlResourceGroup;
  private readonly outgoingGroup: vscode.SourceControlResourceGroup;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly historyChanged = new vscode.EventEmitter<void>();
  readonly onDidChangeHistory = this.historyChanged.event;
  private readonly startedEvent = new vscode.EventEmitter<void>();
  // Fires once the repository has read its state for the first time, which a server that is out of reach delays.
  readonly onDidStart = this.startedEvent.event;
  private readonly failedEvent = new vscode.EventEmitter<unknown>();
  // Fires once per outage, not on every refresh that fails again.
  readonly onDidFail = this.failedEvent.event;
  started = false;
  private shown = false;
  // Content of each file in Merge Changes as first seen, to tell whether it was edited since.
  private readonly merged = new Map<string, string>();

  me = '';
  repoName = '';
  // True while the workspace names no server: the CLI answers `no_server` to `whoami`.
  serverless = false;
  private checkedAt = 0;
  status: StatusDoc = { files: [], counts: {}, unpublished_commits: 0 };
  // Untracked paths the server also has.
  clashing: string[] = [];
  changes: Changes = { staged: [], working: [], merge: [], incoming: [], outgoing: [] };
  states = new Map<string, PathState>();
  // False when the CLI predates `branch --json` and `log --json`: branches, Timeline and history stay hidden.
  history = false;
  // False when the CLI predates `lock --keep-mine` and `--take-theirs`.
  resolve = false;
  // False when the CLI predates `lock --renew`: Renew stays hidden.
  renew = false;
  // False when the CLI predates `get --commit`: unpublished Timeline entries cannot be opened.
  local = false;
  // False when the CLI refuses `commit --amend` on a pyn server workspace.
  amend = false;
  // False when the CLI has no `pull` on a pyn server workspace: Pull stays hidden.
  pull = false;
  // False when the CLI cannot give up a pull in progress (`pull --abort`).
  abort = false;
  // True while a merge waits for its commit: conflicts in Merge Changes, or all resolved and staged.
  merging = false;
  branches?: BranchDoc;
  // The detached HEAD's commit: the status `head`, or what the extension checked out when the CLI names none.
  detachedAt?: string;
  historyKey = '';
  // The current branch while it has no upstream.
  noUpstream?: string;
  // The same branch when it has commits to publish: the CLI refuses to publish an empty one.
  unpublished?: string;
  readonly waiting = new Set<string>();
  private watcher?: ChildProcess;
  private refreshing?: Promise<void>;
  private next?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private pending?: NodeJS.Timeout;
  private disposed = false;

  constructor(
    readonly root: string,
    readonly name: string,
    readonly cli: Cli,
  ) {
    this.scm = vscode.scm.createSourceControl('pyn', `pyn: ${name}`, vscode.Uri.file(root));
    this.scm.acceptInputCommand = { command: 'pyn.commit', title: 'Commit', arguments: [this] };
    this.scm.inputBox.placeholder = 'Message (Ctrl+Enter to commit)';
    this.scm.quickDiffProvider = {
      provideOriginalResource: (uri) => this.originalOf(uri),
    };
    this.mergeGroup = this.scm.createResourceGroup('merge', 'Merge Changes');
    this.stagedGroup = this.scm.createResourceGroup('staged', 'Staged Changes');
    this.workingGroup = this.scm.createResourceGroup('changes', 'Changes');
    this.incomingGroup = this.scm.createResourceGroup('incoming', 'Incoming Changes');
    this.outgoingGroup = this.scm.createResourceGroup('outgoing', 'Outgoing Changes');
    this.mergeGroup.hideWhenEmpty = true;
    this.outgoingGroup.hideWhenEmpty = true;
    this.stagedGroup.hideWhenEmpty = true;
    this.incomingGroup.hideWhenEmpty = true;
    this.disposables.push(
      this.scm,
      this.mergeGroup,
      this.stagedGroup,
      this.workingGroup,
      this.incomingGroup,
      this.outgoingGroup,
      this.changed,
      this.historyChanged,
      this.startedEvent,
      this.failedEvent,
    );

    const fsWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**'));
    const onFs = (uri: vscode.Uri) => {
      const rel = this.relative(uri);
      if (rel !== undefined && !rel.startsWith('.pyn/local_only')) this.scheduleRefresh(500);
    };
    fsWatcher.onDidChange(onFs, null, this.disposables);
    fsWatcher.onDidCreate(onFs, null, this.disposables);
    fsWatcher.onDidDelete(onFs, null, this.disposables);
    this.disposables.push(fsWatcher);
    this.resetInterval();
  }

  resetInterval(): void {
    if (this.timer) clearInterval(this.timer);
    const seconds = vscode.workspace.getConfiguration('pyn').get<number>('refreshInterval', 60);
    this.timer = seconds > 0 ? setInterval(() => this.scheduleRefresh(0), seconds * 1000) : undefined;
  }

  groups(): Record<'merge' | 'staged' | 'changes' | 'incoming' | 'outgoing', readonly vscode.SourceControlResourceState[]> {
    return {
      merge: this.mergeGroup.resourceStates,
      staged: this.stagedGroup.resourceStates,
      changes: this.workingGroup.resourceStates,
      incoming: this.incomingGroup.resourceStates,
      outgoing: this.outgoingGroup.resourceStates,
    };
  }

  uriOf(rel: string): vscode.Uri {
    return vscode.Uri.file(path.join(this.root, rel));
  }

  relative(uri: vscode.Uri): string | undefined {
    if (uri.scheme !== 'file') return undefined;
    const rel = path.relative(this.root, uri.fsPath);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return undefined;
    return rel.split(path.sep).join('/');
  }

  // Whether `group` is one of this repository's resource groups, even an empty one.
  hasGroup(group: unknown): boolean {
    return [this.mergeGroup, this.stagedGroup, this.workingGroup, this.incomingGroup, this.outgoingGroup].includes(
      group as vscode.SourceControlResourceGroup,
    );
  }

  stateOf(rel: string): PathState | undefined {
    return this.states.get(rel);
  }

  private originalOf(uri: vscode.Uri): vscode.Uri | undefined {
    const rel = this.relative(uri);
    if (rel === undefined) return undefined;
    if (this.serverless) return this.committedAt(rel, this.letterOf(rel)?.kind);
    const rev = this.states.get(rel)?.revision;
    return rev ? baseUri(this.root, rel, rev) : this.headBase(rel, this.letterOf(rel)?.kind);
  }

  baseOf(change: Change): vscode.Uri | undefined {
    if (this.serverless) return this.committedAt(change.path, change.kind);
    if (change.kind === 'untracked' || change.kind === 'added') return undefined;
    return change.revision ? baseUri(this.root, change.path, change.revision) : this.headBase(change.path, change.kind);
  }

  // Without a revision number the base is the HEAD commit, which does not hold a file that is staged as added.
  private headBase(rel: string, kind?: ChangeKind): vscode.Uri | undefined {
    const added = this.status.files.some((f) => f.path === rel && f.staged === 'added');
    return added ? undefined : this.committedAt(rel, kind);
  }

  private committedAt(rel: string, kind?: ChangeKind): vscode.Uri | undefined {
    const head = this.status.head;
    return head && committedBase(kind, this.states.has(rel), head, this.local) ? refUri(this.root, rel, { commit: head }) : undefined;
  }

  // The base of an outgoing or incoming change: without a revision number, HEAD may already hold your unpushed commit.
  async syncBaseOf(change: Change): Promise<vscode.Uri | undefined> {
    const states = this.status.files.find((f) => f.path === change.path)?.states;
    if (this.serverless || change.revision || !states?.includes('local_commit')) return this.baseOf(change);
    if (!this.local || !this.history) return undefined;
    const commit = publishedBase(states, await this.log(change.path));
    return commit ? refUri(this.root, change.path, { commit }) : undefined;
  }

  headOf(change: Change): vscode.Uri | undefined {
    if (change.head) return baseUri(this.root, change.path, change.head);
    return change.content ? refUri(this.root, change.path, { latest: change.content }) : undefined;
  }

  // The file as committed at HEAD; undefined when the CLI cannot read a commit or does not name HEAD.
  committedOf(change: Change): vscode.Uri | undefined {
    const head = this.status.head;
    return this.local && head ? refUri(this.root, change.path, { commit: head }) : undefined;
  }

  // Resolves with why it could not start when only the server is to blame: the repository stays, and retries on refresh.
  async start(): Promise<unknown> {
    try {
      await this.refresh();
      return undefined;
    } catch (e) {
      if (e instanceof PynError && (e.code === 'not_found' || e.code === 'cli_too_old')) throw e;
      return e;
    }
  }

  private async boot(): Promise<void> {
    await this.identify();
    [this.history, this.renew, this.resolve, this.local, this.amend, this.pull, this.abort] = await Promise.all([
      this.supportsHistory(),
      this.supportsFlag('lock', '--renew'),
      this.supportsFlag('lock', '--keep-mine'),
      this.supportsFlag('get', '--commit', 'HEAD'),
      this.supportsAmend(),
      this.supportsPull(),
      this.supportsFlag('pull', '--abort'),
    ]);
    await this.readState();
    if (!this.serverless) this.watchLocks();
    this.started = true;
    this.startedEvent.fire();
  }

  // Tells the window about a failure, once per outage.
  fail(e: unknown): void {
    if (this.disposed) return;
    if (isTimeout(e) ? !this.cli.announce(this.root) : this.shown) return;
    this.shown = true;
    this.failedEvent.fire(e);
  }

  // `config get repo` fails (exit 128) while the workspace names no repository on a server.
  private async names(): Promise<boolean> {
    try {
      return (await this.cli.run(this.root, ['config', 'get', 'repo'])).code === 0;
    } catch {
      return true;
    }
  }

  // A CLI without serverless support answers `error`, not `no_server`, in a workspace that names no repository.
  private async explain(e: unknown): Promise<unknown> {
    if (e instanceof PynError && e.code === 'error' && !(await this.names()) && !(await this.cli.serverlessCapable())) {
      return new PynError(serverlessCliText, 'cli_too_old', undefined, 128);
    }
    return e;
  }

  // A repository with no server is not an error; any other failure is.
  private async identify(): Promise<void> {
    this.checkedAt = Date.now();
    try {
      const who = await this.cli.query<{ user: string; repo?: string }>(this.root, ['whoami']);
      this.me = who.user;
      this.repoName = who.repo ?? '';
      this.serverless = false;
    } catch (e) {
      if (!isNoServer(e)) throw e;
      this.me = '';
      this.repoName = '';
      this.serverless = true;
    }
    this.cli.serverless(this.root, this.serverless);
  }

  // Picks up a server, and then the sign-in, set up from the command line.
  private async recheckServer(): Promise<void> {
    if (!recheckDue(this.serverless || !this.me, this.checkedAt, Date.now())) return;
    try {
      await this.identify();
    } catch {
      // Signed out or out of reach: nothing is known yet, so the next check decides.
      return;
    }
    if (!this.serverless) this.watchLocks();
  }

  private async supportsHistory(): Promise<boolean> {
    try {
      this.branches = await this.cli.query<BranchDoc>(this.root, ['branch']);
      return true;
    } catch (e) {
      return !(e instanceof PynError && e.exit === 129);
    }
  }

  // A flag the CLI lacks is a usage error (exit 129); `--help` after it keeps the probe free of side effects.
  async supportsFlag(...args: string[]): Promise<boolean> {
    try {
      const r = await this.cli.run(this.root, [...args, '--help']);
      return r.code !== 129;
    } catch {
      return false;
    }
  }

  // `pull --help` answers (exit 0) only where the command exists; an unknown command is not a usage error.
  private async supportsPull(): Promise<boolean> {
    try {
      return (await this.cli.run(this.root, ['pull', '--help'])).code === 0;
    } catch {
      return false;
    }
  }

  // A path makes `commit --amend` a usage error before it touches the workspace.
  private async supportsAmend(): Promise<boolean> {
    try {
      const r = await this.cli.run(this.root, ['commit', '--amend', '--no-edit', '--', '.pyn/local_only/amend-probe']);
      return amendSupported(r.code, r.stderr);
    } catch {
      return false;
    }
  }

  private watchLocks(): void {
    if (this.disposed || this.watcher) return;
    this.watcher = this.cli.spawnLines(this.root, ['locks', '--watch', '--json'], (line) => {
      const event = parseLockEvent(line);
      if (!event) return;
      if (isRelease(event) && this.waiting.has(event.path)) void this.offerFreed(event.path);
      const expiring = expiringOf(event, this.me);
      if (expiring) void this.offerRenew(expiring);
      this.scheduleRefresh(150);
    });
    this.watcher.on('exit', () => {
      this.watcher = undefined;
      if (!this.disposed) setTimeout(() => this.watchLocks(), 5000);
    });
  }

  private async offerFreed(rel: string): Promise<void> {
    this.waiting.delete(rel);
    this.changed.fire();
    const pick = await vscode.window.showInformationMessage(`${rel} is free.`, 'Lock It', 'Open');
    if (pick === 'Lock It') await vscode.commands.executeCommand('pyn.lock', this.uriOf(rel));
    else if (pick === 'Open') await vscode.commands.executeCommand('vscode.open', this.uriOf(rel));
  }

  private async offerRenew(x: Expiring): Promise<void> {
    const text = expiringText(x, (iso) => new Date(iso).toLocaleString());
    const renew = this.renew && x.renewable;
    const pick = await vscode.window.showWarningMessage(text, ...(renew ? ['Renew'] : []), 'Open');
    if (pick === 'Renew') await vscode.commands.executeCommand('pyn.renew', this.uriOf(x.path));
    else if (pick === 'Open') await vscode.commands.executeCommand('vscode.open', this.uriOf(x.path));
  }

  scheduleRefresh(delay: number): void {
    if (this.pending) clearTimeout(this.pending);
    this.pending = setTimeout(() => {
      this.pending = undefined;
      void this.refresh().catch((e) => {
        this.cli.report(e);
        this.fail(e);
      });
    }, delay);
  }

  // A refresh that is running may have read the state before the caller's change, so a later caller gets the next one.
  refresh(): Promise<void> {
    if (this.next) return this.next;
    if (!this.refreshing) return this.run();
    this.next = this.refreshing
      .catch(() => undefined)
      .then(() => {
        this.next = undefined;
        return this.run();
      });
    return this.next;
  }

  private run(): Promise<void> {
    this.refreshing = this.doRefresh().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<void> {
    try {
      if (this.started) await this.readState();
      else await this.boot();
      this.shown = false;
    } catch (e) {
      const why = await this.explain(e);
      if (!this.started) this.showProblem(why);
      throw why;
    }
  }

  // A repository that cannot start stays in Source Control with a way to try again.
  private showProblem(e: unknown): void {
    const text = e instanceof Error ? e.message : String(e);
    this.scm.statusBarCommands = [
      { command: 'pyn.refresh', title: '$(warning) pyn: not connected', tooltip: `${text} Click to try again.`, arguments: [this] },
    ];
  }

  // The branch checked out right now: `status` names the one from before it read every file, which can take long.
  async liveBranch(): Promise<string | null | undefined> {
    if (!this.history) return this.status.branch;
    return this.cli.query<BranchDoc>(this.root, ['branch']).then((d) => d.current, () => this.status.branch);
  }

  private async readState(): Promise<void> {
    await this.recheckServer();
    const [status, files, branches] = await Promise.all([
      this.cli.query<StatusDoc>(this.root, ['status']),
      this.cli.query<{ files: FileEntry[] }>(this.root, ['files']),
      this.history ? this.cli.query<BranchDoc>(this.root, ['branch']).catch(() => this.branches) : undefined,
    ]).catch((e) => {
      if (this.serverless && isNoServer(e)) throw new PynError(serverlessCliText, 'cli_too_old', undefined, 128);
      throw e;
    });
    this.status = status;
    this.detachedAt = detachedCommit(status, this.detachedAt);
    this.branches = branches;
    this.noUpstream = this.serverless ? undefined : unpublishedBranch(branches, status.branch);
    this.unpublished = hasOwnCommits(status) ? this.noUpstream : undefined;
    this.changes = changesOf(status, files.files, this.serverless);
    this.clashing = this.serverless ? [] : untrackedOnServer(this.changes.working, files.files);
    this.states = pathStates(files.files, status, this.me, this.serverless);
    const toRes = (list: Change[], staged: boolean) => list.map((c) => new Resource(this, c, staged));
    this.mergeGroup.resourceStates = toRes(this.changes.merge, false);
    this.stagedGroup.resourceStates = toRes(this.changes.staged, true);
    this.workingGroup.resourceStates = toRes(this.changes.working, false);
    this.incomingGroup.resourceStates = this.changes.incoming.map((c) => new Resource(this, c, false, true));
    this.outgoingGroup.resourceStates = this.changes.outgoing.map((c) => new Resource(this, c, false, false, true));
    this.merging = mergingNow(this.changes.merge.length, this.changes.staged.length, this.merging);
    await this.noteMerge();
    this.scm.count = this.changes.merge.length + this.changes.staged.length + this.changes.working.length;
    this.updateStatusBar();
    this.changed.fire();
    const key = historyKey(branches, status.unpublished_commits ?? 0, status.counts.behind ?? 0);
    if (key !== this.historyKey) {
      this.historyKey = key;
      this.historyChanged.fire();
    }
  }

  private async noteMerge(): Promise<void> {
    const now = new Set(this.changes.merge.map((c) => c.path));
    for (const rel of [...this.merged.keys()]) if (!now.has(rel)) this.merged.delete(rel);
    for (const rel of now) {
      if (this.merged.has(rel)) continue;
      const hash = await hashOf(path.join(this.root, rel));
      if (hash !== undefined) this.merged.set(rel, hash);
    }
  }

  // The clashing paths (of `only`, when given) whose content differs from the server's; the same content is harmless.
  async clashes(only?: readonly string[]): Promise<string[]> {
    const out: string[] = [];
    const dir = await mkdtemp(path.join(tmpdir(), 'pyn-clash-'));
    try {
      for (const rel of this.clashing.filter((p) => !only || only.includes(p))) {
        const copy = path.join(dir, 'server');
        const same = await this.cli.exec(this.root, ['get', '-o', copy, '--', rel]).then(
          async () => {
            const [a, b] = await Promise.all([hashOf(copy), hashOf(path.join(this.root, rel))]);
            return a !== undefined && a === b;
          },
          () => false,
        );
        if (!same) out.push(rel);
        await rm(copy, { force: true });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    return out;
  }

  // Whether a file in Merge Changes was edited since the merge made it, or no longer has its conflict markers.
  async editedSinceMerge(rel: string): Promise<boolean> {
    const file = path.join(this.root, rel);
    const hash = await hashOf(file);
    if (hash === undefined) return false;
    const size = (await stat(file)).size;
    const text = size > 20_000_000 ? '<<<<<<< \n=======\n>>>>>>> ' : await readFile(file, 'utf8');
    return editedSinceMerge(hash, this.merged.get(rel), text.includes('\0') || hasConflictMarkers(text));
  }

  private updateStatusBar(): void {
    const behind = this.status.counts.behind ?? 0;
    const ahead = this.status.unpublished_commits ?? 0;
    const held = [...this.states.values()].filter((s) => s.lock === 'mine').length;
    const branch = this.history ? this.status.branch : undefined;
    const resolve = this.status.counts.needs_resolve ?? 0;
    const parts = statusBarParts({
      serverless: this.serverless,
      branch: branch !== undefined,
      unpublished: this.unpublished !== undefined,
      resolve,
    });
    const items: Record<StatusBarPart, () => vscode.Command> = {
      branch: () => ({
        command: 'pyn.checkout',
        title: `$(${branch === null ? 'git-commit' : 'git-branch'}) ${branchTitle(branch ?? null, this.changes, this.detachedAt)}`,
        tooltip: `pyn: ${branch ?? this.detachedLabel()}, Checkout Branch...`,
        arguments: [this],
      }),
      publish: () => ({
        command: 'pyn.publishBranch',
        title: '$(cloud-upload) Publish Branch',
        tooltip: `pyn: ${this.unpublished} is not on the server yet. Click to publish it.`,
        arguments: [this],
      }),
      sync: () => ({
        command: 'pyn.sync',
        title: `$(sync) ${behind}↓ ${ahead}↑`,
        tooltip: `pyn: ${behind} file(s) behind the server, ${ahead} commit(s) to publish. Click to sync.`,
        arguments: [this],
      }),
      locks: () => ({
        command: 'workbench.view.scm',
        title: `$(lock) ${held}`,
        tooltip: `pyn: you hold ${held} lock(s) in ${this.name}`,
      }),
      resolve: () => ({
        command: 'pyn.resolve',
        title: `$(warning) ${resolve}`,
        tooltip: `pyn: ${resolve} file(s) edited on an older revision. Click to keep mine or take theirs.`,
        arguments: [this],
      }),
    };
    this.scm.statusBarCommands = parts.map((p) => items[p]());
  }

  letterOf(rel: string): { letter: string; kind: ChangeKind } | undefined {
    const c =
      this.changes.merge.find((x) => x.path === rel) ??
      this.changes.working.find((x) => x.path === rel) ??
      this.changes.staged.find((x) => x.path === rel);
    return c ? { letter: LETTERS[c.kind], kind: c.kind } : undefined;
  }

  async lock(rel: string): Promise<LockDoc> {
    const doc = await this.cli.json<LockDoc>(this.root, ['lock', '--', rel], 'lock');
    this.waiting.delete(rel);
    await this.refresh();
    return doc;
  }

  async keep(rel: string, side: 'mine' | 'theirs'): Promise<LockDoc> {
    const doc = await this.cli.json<LockDoc>(this.root, ['lock', side === 'mine' ? '--keep-mine' : '--take-theirs', '--', rel], 'write');
    await this.refresh();
    return doc;
  }

  // No paths renews every lock the user holds in the repository.
  async renewLocks(paths: string[] = []): Promise<RenewDoc> {
    const doc = await this.cli.json<RenewDoc>(this.root, ['lock', '--renew', '--', ...paths], 'write');
    await this.refresh();
    return { renewed: doc.renewed ?? [], at_limit: doc.at_limit ?? [] };
  }

  async log(rel?: string): Promise<LogEntry[]> {
    const doc = await this.cli.json<{ entries: LogEntry[] }>(this.root, ['log', ...(rel === undefined ? [] : ['--', rel])], 'read');
    return doc.entries;
  }

  detachedLabel(): string {
    return this.detachedAt ? `detached HEAD at ${shortId(this.detachedAt)}` : 'detached HEAD';
  }

  async detach(commit: string, force: boolean): Promise<void> {
    await this.cli.exec(this.root, detachArgs(commit, force));
    // A refresh begun before the checkout would read the old branch and clear the commit.
    await this.refreshing?.catch(() => undefined);
    this.detachedAt = commit;
    await this.refresh();
  }

  async switchTo(name: string, create = false, start?: string): Promise<void> {
    const args = create ? ['switch', '-c', name, ...(start ? [start] : [])] : ['switch', name];
    await this.cli.exec(this.root, args);
    await this.refresh();
  }

  async server(): Promise<string> {
    return (await this.cli.exec(this.root, ['config', 'get', 'server'])).trim();
  }

  // Message of the newest commit; callers check that it is an unpublished local one.
  async lastMessage(): Promise<string> {
    return (await this.cli.exec(this.root, ['log', '-1', '--format=%B'])).trim();
  }

  async unlock(rel: string): Promise<void> {
    await this.cli.json(this.root, ['unlock', '--', rel], 'write');
    await this.refresh();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    if (this.pending) clearTimeout(this.pending);
    this.watcher?.kill();
    this.disposables.forEach((d) => d.dispose());
  }
}

export async function hashOf(file: string): Promise<string | undefined> {
  // Never through a link, which may lead anywhere.
  if (!(await lstat(file).catch(() => undefined))?.isFile()) return undefined;
  return new Promise((resolve) => {
    const h = createHash('sha1');
    createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('error', () => resolve(undefined))
      .on('end', () => resolve(h.digest('hex')));
  });
}

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BASE_SCHEME, BaseContentProvider, COMMIT_SCHEME, CommitContentProvider, commitUri } from './base';
import { Cli, PynError } from './cli';
import type { Watch } from './watchdog';
import { Decorations, describe } from './decorations';
import { LocksView } from './locksView';
import { ActiveFileStatus } from './activeFile';
import { Resource, Repository } from './repository';
import { HistoryNode, HistoryView } from './historyView';
import { PynTimeline, RevisionItem, TIMELINE_ID, TIMELINE_LABEL } from './timeline';
import { BranchDoc, branchName, branchNameError, branchPicks, checkoutArgs, publishArgs, refLabel, shortId } from './history';
import {
  acceptText,
  branchWord,
  addArgs,
  amendArgs,
  Change,
  branchChangeText,
  branchMovedText,
  nothingToPublishText,
  Seen,
  unstageArgs,
  cliVersionProblem,
  commitArgs,
  diverged,
  divergedText,
  failureText,
  Generation,
  groupBy,
  hasConflictMarkers,
  lockHolderText,
  mergeFirstText,
  NO_SERVER_TEXT,
  names,
  needsResolvePaths,
  needsResolveText,
  pullBlock,
  pullConflictText,
  refusedText,
  updateBlock,
  abortEditedText,
  clashText,
  commitMergeText,
  editedAfterMerge,
  stageClashText,
  stageMarkedText,
  pushesAfterCommit,
  pushHistory,
  renewText,
  serverlessCliText,
  spawnProblem,
  webUrl,
} from './model';

let repos: Repository[] = [];

export interface PynApi {
  repositories(): Repository[];
  cli: Cli;
  decorations: Decorations;
  locks: LocksView;
  history: HistoryView;
  timeline: PynTimeline;
}

const openRuns = new Generation();

export async function activate(context: vscode.ExtensionContext): Promise<PynApi> {
  const output = vscode.window.createOutputChannel('pyn', { log: true });
  const cli = new Cli(() => vscode.workspace.getConfiguration('pyn').get<string>('path', 'pyn'), (l) => output.info(l));
  cli.onStuck = (root, text) => {
    const where = repos.length > 1 ? `${path.basename(root)}: ` : '';
    void vscode.window.showWarningMessage(`${where}${text}`);
  };
  const proposals: string[] = context.extension.packageJSON.enabledApiProposals ?? [];
  const decorations = new Decorations(() => repos, proposals.includes('codiconDecoration'));
  const locksView = new LocksView(() => repos);
  const activeFile = new ActiveFileStatus(() => repos);
  const historyView = new HistoryView(() => repos);
  const timeline = new PynTimeline(() => repos);
  const historyTree = vscode.window.createTreeView('pyn.history', { treeDataProvider: historyView });
  historyView.attach(historyTree);
  const prompted = new Set<string>();
  let serverContext: boolean | undefined;
  const setServer = async () => {
    const has = repos.some((r) => !r.serverless);
    if (has === serverContext) return;
    serverContext = has;
    await vscode.commands.executeCommand('setContext', 'pyn.server', has);
  };
  let mergingContext: boolean | undefined;
  const setMerging = async () => {
    const now = repos.some((r) => r.merging && r.abort && !r.serverless);
    if (now === mergingContext) return;
    mergingContext = now;
    await vscode.commands.executeCommand('setContext', 'pyn.merging', now);
  };
  const setPublishable = () =>
    vscode.commands.executeCommand('setContext', 'pyn.publishable', repos.some((r) => r.unpublished !== undefined));

  context.subscriptions.push(
    output,
    decorations,
    activeFile,
    locksView,
    vscode.window.registerFileDecorationProvider(decorations),
    vscode.window.registerTreeDataProvider('pyn.locks', locksView),
    vscode.workspace.registerTextDocumentContentProvider(BASE_SCHEME, new BaseContentProvider(cli)),
    vscode.workspace.registerTextDocumentContentProvider(COMMIT_SCHEME, new CommitContentProvider(cli)),
    historyView,
    historyTree,
    timeline,
    { dispose: () => repos.forEach((r) => r.dispose()) },
    { dispose: () => cli.dispose() },
  );

  if (vscode.TimelineTriggerKind) {
    context.subscriptions.push(vscode.workspace.registerTimelineProvider(TIMELINE_ID, TIMELINE_LABEL, 'file', timeline));
  } else {
    output.info('File history in the Timeline needs VS Code 1.145 or later.');
  }

  const open = async (): Promise<void> => {
    const current = openRuns.next();
    repos.forEach((r) => r.dispose());
    repos = [];
    const roots = new Set<string>();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const root = findRoot(folder.uri.fsPath);
      if (root) roots.add(root);
    }
    // Also true for a repository that cannot start, so it is not offered Initialize Repository.
    await vscode.commands.executeCommand('setContext', 'pyn.workspace', roots.size > 0);
    const problem = roots.size ? await cliProblem([...roots][0]) : undefined;
    if (!current()) return;
    if (problem) {
      output.error(problem);
      void vscode.window.showErrorMessage(problem, 'Retry').then((pick) => {
        if (pick === 'Retry') void open();
      });
      roots.clear();
    }
    const started: Repository[] = [];
    repos = started;
    for (const root of roots) {
      cli.reset(root);
      const repo = new Repository(root, path.basename(root), cli);
      repo.onDidChange(() => {
        void setPublishable();
        void setServer();
        void setMerging();
        decorations.refresh();
        locksView.refresh();
        activeFile.update();
        timeline.update();
      });
      repo.onDidChangeHistory(() => historyView.refresh());
      repo.onDidStart(() => void setContexts().then(() => historyView.refresh()));
      repo.onDidFail((e) => void offerRetry(repo, e));
      started.push(repo);
      let why: unknown;
      try {
        why = await repo.start();
      } catch (e) {
        started.splice(started.indexOf(repo), 1);
        repo.dispose();
        if (!current()) break;
        output.warn(`${root}: ${message(e)}`);
        if (e instanceof PynError) void vscode.window.showErrorMessage(e.message);
        continue;
      }
      if (!current()) {
        repo.dispose();
        break;
      }
      if (why) {
        output.warn(`${root}: ${message(why)}`);
        repo.fail(why);
      }
    }
    if (!current()) return;
    await setContexts();
    decorations.refresh();
    locksView.refresh();
    historyView.refresh();
    timeline.update();
  };

  const setContexts = async () => {
    await vscode.commands.executeCommand('setContext', 'pyn.active', repos.length > 0);
    await vscode.commands.executeCommand('setContext', 'pyn.history', repos.some((r) => r.history));
    await vscode.commands.executeCommand('setContext', 'pyn.resolve', repos.some((r) => r.resolve));
    await vscode.commands.executeCommand('setContext', 'pyn.renew', repos.some((r) => r.renew));
    await vscode.commands.executeCommand('setContext', 'pyn.amend', repos.some((r) => r.amend));
    await vscode.commands.executeCommand('setContext', 'pyn.pull', repos.some((r) => r.pull && !r.serverless));
    await setPublishable();
    await setServer();
  };

  // A repository that cannot reach its server stays in Source Control; it is told once, and tries again on its own.
  const offerRetry = async (repo: Repository, e: unknown) => {
    const where = repos.length > 1 ? `${repo.name}: ` : '';
    output.warn(`${where}${message(e)}`);
    const pick = await vscode.window.showErrorMessage(`${where}${message(e)}`, 'Retry');
    if (pick === 'Retry') {
      cli.reset(repo.root);
      await repo.refresh().catch((x) => cli.report(x));
    }
  };

  const cliProblem = async (cwd: string): Promise<string | undefined> => {
    try {
      return cliVersionProblem((await cli.run(cwd, ['--version'])).stdout);
    } catch (e) {
      return e instanceof PynError ? message(e) : spawnProblem(vscode.workspace.getConfiguration('pyn').get<string>('path', 'pyn'), e);
    }
  };

  const repoFor = (arg?: unknown): Repository | undefined => {
    if (arg instanceof Repository) return arg;
    if (arg instanceof Resource) return arg.repo;
    if (isGroup(arg)) return groupRepo(arg);
    const rootUri = (arg as { rootUri?: vscode.Uri } | undefined)?.rootUri;
    if (rootUri) return repos.find((r) => r.root === rootUri.fsPath) ?? repos[0];
    const uri = uriOf(arg) ?? vscode.window.activeTextEditor?.document.uri;
    if (uri) {
      const hit = repos.find((r) => r.relative(uri) !== undefined);
      if (hit) return hit;
    }
    return repos[0];
  };

  // A repository with no server cannot lock, push, pull or open the web app; say so instead of failing.
  const online = (repo: Repository | undefined): Repository | undefined => {
    if (repo?.serverless) {
      void vscode.window.showInformationMessage(NO_SERVER_TEXT);
      return undefined;
    }
    return repo;
  };

  // From the palette with no file open, a repository that has a server is the one meant.
  const onlineFor = (arg?: unknown): Repository | undefined => {
    const repo = repoFor(arg);
    const open = !arg && !target() ? repos.find((r) => !r.serverless) : undefined;
    return online(repo?.serverless && open ? open : repo);
  };

  const target = (arg?: unknown): { repo: Repository; rel: string } | undefined => {
    const uri = arg instanceof Resource ? arg.resourceUri : (uriOf(arg) ?? vscode.window.activeTextEditor?.document.uri);
    if (!uri) return undefined;
    const repo = repos.find((r) => r.relative(uri) !== undefined);
    const rel = repo?.relative(uri);
    return repo && rel !== undefined ? { repo, rel } : undefined;
  };

  // The repository a Source Control group belongs to, empty or not; a group that is nobody's here yields nothing.
  const groupRepo = (arg: unknown): Repository | undefined => {
    const owner = repos.find((r) => r.hasGroup(arg));
    if (owner) return owner;
    const first = isGroup(arg) ? arg.resourceStates[0] : undefined;
    return first instanceof Resource ? first.repo : undefined;
  };

  // Local edits to a file (or any file) that are not on disk yet: an editor or a notebook with unsaved changes.
  const unsaved = (repo: Repository, rel?: string): boolean =>
    [...vscode.workspace.textDocuments, ...vscode.workspace.notebookDocuments].some((d) => {
      const r = d.isDirty ? repo.relative(d.uri) : undefined;
      return r !== undefined && (rel === undefined || r === rel);
    });

  // VS Code hands several selected rows to a command as separate arguments, or as a list after the clicked one.
  const flat = (args: unknown[]): unknown[] => args.flatMap((a) => (Array.isArray(a) ? a : [a]));

  const resources = (...args: unknown[]): Resource[] => {
    const seen = new Set<Resource>();
    for (const a of flat(args)) if (a instanceof Resource) seen.add(a);
    return [...seen];
  };

  // Every file the arguments name, or the active editor's file when they name none.
  const targets = (...args: unknown[]): { repo: Repository; rel: string }[] => {
    const given = flat(args).filter((a) => a !== undefined);
    const out = new Map<string, { repo: Repository; rel: string }>();
    for (const a of given.length ? given : [undefined]) {
      const t = target(a);
      if (t) out.set(`${t.repo.root}\0${t.rel}`, t);
    }
    return [...out.values()];
  };

  const guard =
    (fn: (...args: any[]) => Promise<unknown>) =>
    async (...args: any[]) => {
      try {
        await fn(...args);
      } catch (e) {
        if (e instanceof PynError && e.root) cli.announce(e.root);
        output.error(message(e));
        void vscode.window.showErrorMessage(message(e), 'Show Output').then((pick) => pick && output.show());
      }
    };

  const lock = async (...args: unknown[]) => {
    const held: { repo: Repository; rel: string; owner: string }[] = [];
    for (const t of targets(...args)) {
      if (!online(t.repo)) continue;
      if (t.repo.stateOf(t.rel)?.lock === 'shared') {
        void vscode.window.showInformationMessage(`${t.rel} is shared: it merges and needs no lock.`);
        continue;
      }
      try {
        const doc = await t.repo.lock(t.rel);
        makeWritable(t.repo.uriOf(t.rel));
        const until = doc.lock.expires_at ? ` until ${new Date(doc.lock.expires_at).toLocaleString()}` : '';
        vscode.window.setStatusBarMessage(`$(lock) Locked ${t.rel}${until}`, 5000);
        if (doc.needs_resolve) await offerResolve(t.repo, [t.rel], needsResolveText(t.rel, doc.needs_resolve));
      } catch (e) {
        if (!(e instanceof PynError && e.code === 'lock_held')) throw e;
        held.push({ ...t, owner: e.detail?.lock?.owner ?? 'someone else' });
      }
    }
    if (!held.length) return;
    const text = held.length === 1 ? `${held[0].rel} is locked by ${held[0].owner}.` : held.map((h) => `${h.rel} is locked by ${h.owner}`).join(', ') + '.';
    const pick = await vscode.window.showWarningMessage(text, 'Notify Me When Free');
    if (!pick) return;
    for (const h of held) h.repo.waiting.add(h.rel);
    locksView.refresh();
  };

  const keep = async (repo: Repository, rel: string, side: 'mine' | 'theirs') => {
    const doc = await withProgress(side === 'mine' ? 'Keeping Mine' : 'Taking Theirs', () => repo.keep(rel, side));
    makeWritable(repo.uriOf(rel));
    if (doc.kept === 'theirs' && doc.set_aside) {
      const aside = repo.uriOf(doc.set_aside);
      await vscode.commands.executeCommand('revealInExplorer', aside);
      const pick = await vscode.window.showInformationMessage(`Your changes to ${rel} are in ${doc.set_aside}.`, 'Open');
      if (pick) await vscode.commands.executeCommand('vscode.open', aside);
    } else if (doc.kept === 'mine') {
      vscode.window.setStatusBarMessage(`$(check) Kept your changes to ${rel}`, 5000);
    }
  };

  // Several marked files ask which ones the chosen side applies to.
  const offerResolve = async (repo: Repository, paths: string[], text: string) => {
    if (!paths.length) return;
    const pick = await vscode.window.showWarningMessage(text, 'Keep Mine', 'Take Theirs', 'Later');
    if (pick !== 'Keep Mine' && pick !== 'Take Theirs') return;
    const side = pick === 'Keep Mine' ? 'mine' : 'theirs';
    const chosen =
      paths.length === 1
        ? paths
        : await vscode.window
            .showQuickPick(
              paths.map((label) => ({ label, picked: true })),
              { canPickMany: true, placeHolder: `${pick}: select the files` },
            )
            .then((items) => items?.map((i) => i.label) ?? []);
    for (const rel of chosen) await keep(repo, rel, side);
  };

  // Commit and push refuse files edited on an older revision (exit 128); the refusal gets the same two actions.
  const refusedForResolve = async (repo: Repository, e: unknown): Promise<boolean> => {
    if (!(e instanceof PynError) || e.exit !== 128 || !repo.resolve) return false;
    await repo.refresh();
    const marked = needsResolvePaths(repo.status);
    if (!marked.length) return false;
    await offerResolve(repo, marked, e.message);
    return true;
  };

  const runRefusable = async (repo: Repository, title: string, args: string[], watch?: Watch): Promise<boolean> => {
    try {
      await withProgress(title, () => repo.cli.exec(repo.root, args, undefined, watch));
      return true;
    } catch (e) {
      if (await refusedForResolve(repo, e)) return false;
      throw e;
    }
  };

  const localTime = (iso: string) => new Date(iso).toLocaleString();

  const renew = async (...args: unknown[]) => {
    for (const t of targets(...args)) {
      if (!t.repo.renew || t.repo.serverless) continue;
      try {
        const doc = await withProgress('Renewing Lock', () => t.repo.renewLocks([t.rel]));
        vscode.window.setStatusBarMessage(`$(watch) ${renewText(doc, localTime)}`, 5000);
      } catch (e) {
        if (!(e instanceof PynError && e.code === 'lease_limit_reached')) throw e;
        void vscode.window.showWarningMessage(
          `${t.rel} is held as long as the policy allows: commit or unlock it before the lease ends.`,
        );
      }
    }
  };

  // The given or active file when it is marked, else every marked file.
  const resolve = async (arg?: unknown) => {
    const t = arg instanceof Repository ? undefined : target(arg);
    const repo = t?.repo ?? repoFor(arg);
    if (!repo?.resolve || repo.serverless) return;
    await repo.refresh();
    const marked = needsResolvePaths(repo.status);
    const paths = t && marked.includes(t.rel) ? [t.rel] : marked;
    if (!paths.length) {
      void vscode.window.showInformationMessage('No file needs keeping mine or taking theirs.');
      return;
    }
    const text =
      paths.length === 1
        ? needsResolveText(paths[0])
        : `${paths.length} files have your changes on an older revision than the one their lock was taken at. Keep mine or take theirs?`;
    await offerResolve(repo, paths, text);
  };

  // Marked files only: on any other file `lock --keep-mine` would just take the lock.
  const keepSide = (side: 'mine' | 'theirs') => async (...args: unknown[]) => {
    for (const t of targets(...args)) {
      if (!t.repo.resolve || t.repo.serverless) continue;
      await t.repo.refresh();
      if (t.repo.stateOf(t.rel)?.needsResolve) await keep(t.repo, t.rel, side);
      else void vscode.window.showInformationMessage(`${t.rel} has no changes on an older revision to resolve.`);
    }
  };

  const renewAll = async (arg?: unknown) => {
    const list = arg instanceof Repository ? [arg] : repos.filter((r) => r.renew && !r.serverless);
    for (const repo of list) {
      const doc = await withProgress('Renewing Locks', () => repo.renewLocks());
      const text = (list.length > 1 ? `${repo.name}: ` : '') + renewText(doc, localTime);
      if (doc.at_limit.length) void vscode.window.showWarningMessage(text);
      else void vscode.window.showInformationMessage(text);
    }
  };

  // The branch the person saw is the one to act on: when the refresh finds another, both names are asked about.
  const settled = async (repo: Repository): Promise<boolean> => {
    const now = await repo.liveBranch();
    if (now === undefined || repo.status.branch === undefined || now === repo.status.branch) return true;
    repo.scheduleRefresh(0);
    void vscode.window.showWarningMessage(branchMovedText(now, repos.length > 1 ? repo.name : undefined));
    return false;
  };

  const stillOn = async (repo: Repository, seen: Seen, button: string, question: (now: string) => string): Promise<boolean> => {
    if (!(await settled(repo))) return false;
    const now = repo.status.branch;
    const text = branchChangeText(seen, now, question(branchWord(now)), repos.length > 1 ? repo.name : undefined);
    return !text || (!!(await vscode.window.showWarningMessage(text, { modal: true }, button)) && settled(repo));
  };

  // Asks about what staging would put in the next commit by mistake: files with conflict markers, and files the server has that are untracked here.
  const confirmStage = async (repo: Repository, changes: readonly Change[]): Promise<boolean> => {
    const marked: string[] = [];
    for (const c of changes.filter((x) => x.kind === 'conflict')) {
      const text = await vscode.workspace.fs.readFile(repo.uriOf(c.path)).then((b) => Buffer.from(b).toString('utf8'), () => '');
      if (hasConflictMarkers(text)) marked.push(c.path);
    }
    const clash = await repo.clashes(changes.filter((x) => x.kind === 'untracked').map((x) => x.path));
    const questions = [...(marked.length ? [stageMarkedText(marked)] : []), ...(clash.length ? [stageClashText(clash)] : [])];
    for (const q of questions) if (!(await vscode.window.showWarningMessage(q, { modal: true }, 'Stage'))) return false;
    return true;
  };

  const historyKey = (repo: Repository) => `pyn.messages:${repo.root}`;
  const history = (repo: Repository) => context.workspaceState.get<string[]>(historyKey(repo), []);
  const remember = (repo: Repository, msg: string) =>
    context.workspaceState.update(historyKey(repo), pushHistory(history(repo), msg));

  // An empty answer is a merge commit with the CLI's own message; nothing is asked of a commit that is not a merge.
  const askMessage = async (repo: Repository): Promise<string | undefined> => {
    const typed = repo.scm.inputBox.value.trim();
    if (typed) return typed;
    const value = await vscode.window.showInputBox({
      placeHolder: 'Commit message',
      prompt: repo.merging ? 'Leave this empty to use the merge message the CLI writes' : 'Please provide a commit message',
      ignoreFocusOut: true,
    });
    return repo.merging ? value?.trim() : value?.trim() || undefined;
  };

  const committed = async (repo: Repository, msg: string) => {
    if (msg) await remember(repo, msg);
    repo.scm.inputBox.value = '';
    await repo.refresh();
  };

  // `stopped` when the pull did not finish cleanly: refused, or its conflicts wait in Merge Changes.
  const pull = async (arg?: unknown, seenAt?: Seen): Promise<'done' | 'stopped' | undefined> => {
    const repo = onlineFor(groupRepo(arg) ?? arg);
    if (!repo) return undefined;
    if (!repo.pull) {
      void vscode.window.showInformationMessage('This pyn CLI cannot pull. Update the CLI, or run `pyn update`.');
      return undefined;
    }
    const seen = seenAt === undefined ? repo.status.branch : seenAt;
    await repo.refresh();
    if (!(await stillOn(repo, seen, 'Pull', (b) => `Pull into ${b} instead?`))) return undefined;
    const block = pullBlock({
      merging: repo.merging,
      abortable: repo.abort,
      branch: repo.status.branch,
      noUpstream: repo.noUpstream,
      staged: repo.changes.staged,
      working: repo.changes.working,
      incoming: repo.changes.incoming,
      unsaved: repo.changes.incoming.map((c) => c.path).filter((p) => unsaved(repo, p)),
    });
    if (block) {
      void vscode.window.showWarningMessage(block);
      return 'stopped';
    }
    const clash = await repo.clashes();
    if (clash.length) {
      void vscode.window.showWarningMessage(clashText(clash, 'pull'));
      return 'stopped';
    }
    const r = await withProgress('Pulling', () => repo.cli.run(repo.root, ['pull'], undefined, { watch: 'write' }));
    await repo.refresh();
    if (r.code === 0) return 'done';
    if (repo.changes.merge.length) {
      void vscode.window.showWarningMessage(pullConflictText(repo.changes.merge.map((c) => c.path)));
      return 'stopped';
    }
    throw new PynError(failureText(r.stderr, r.stdout) || 'pyn pull failed', 'error', undefined, r.code);
  };

  const abortMerge = async (arg?: unknown) => {
    const repo = onlineFor(groupRepo(arg) ?? arg);
    if (!repo) return;
    const seen = repo.status.branch;
    await repo.refresh();
    if (!repo.abort || !repo.merging) {
      void vscode.window.showInformationMessage(repo.abort ? 'There is no merge in progress.' : 'This pyn CLI cannot abort a merge.');
      return;
    }
    const lost = editedAfterMerge(repo.status.files, (p) => unsaved(repo, p));
    if (lost.length) {
      void vscode.window.showWarningMessage(abortEditedText(lost), { modal: true });
      return;
    }
    const edited = repo.changes.merge.map((c) => c.path).filter((p) => unsaved(repo, p));
    if (edited.length) {
      void vscode.window.showWarningMessage(`Save or revert the unsaved changes in ${names(edited)} first.`);
      return;
    }
    if (!(await stillOn(repo, seen, 'Abort Merge', (b) => `Abort the merge on ${b} instead?`))) return;
    const pick = await vscode.window.showWarningMessage(
      'Abort the merge? The files go back to how they were before the pull, and what you resolved so far is discarded. Your commits stay.',
      { modal: true },
      'Abort Merge',
    );
    if (!pick || !(await settled(repo))) return;
    await repo.refresh();
    const late = editedAfterMerge(repo.status.files, (p) => unsaved(repo, p));
    if (late.length) {
      void vscode.window.showWarningMessage(abortEditedText(late), { modal: true });
      return;
    }
    await withProgress('Aborting Merge', () => repo.cli.exec(repo.root, ['pull', '--abort'], undefined, 'write'));
    await repo.refresh();
  };

  const commit = async (arg?: unknown) => {
    const repo = repoFor(arg);
    if (!repo) return;
    const seen = repo.status.branch;
    const msg = await askMessage(repo);
    if (msg === undefined) return;
    await repo.refresh();
    if (repo.changes.merge.length) {
      void vscode.window.showWarningMessage(commitMergeText(repo.changes.merge.map((c) => c.path)));
      return;
    }
    if (!msg && !repo.merging) {
      void vscode.window.showInformationMessage('A commit needs a message.');
      return;
    }
    if (!(await stillOn(repo, seen, 'Commit', (b) => `Commit to ${b} instead?`))) return;
    let all = false;
    if (!repo.changes.staged.length) {
      if (!repo.changes.working.length) {
        void vscode.window.showInformationMessage('There are no changes to commit.');
        return;
      }
      const config = vscode.workspace.getConfiguration('pyn');
      if (!config.get<boolean>('smartCommit', false)) {
        const pick = await vscode.window.showWarningMessage(
          'There are no staged changes. Stage all changes and commit them?',
          { modal: true },
          'Yes',
          'Always',
        );
        if (!pick) return;
        if (pick === 'Always') await config.update('smartCommit', true, vscode.ConfigurationTarget.Global);
      }
      all = true;
    }
    const on = repo.status.branch;
    if (all && !(await settled(repo))) return;
    if (!(await runRefusable(repo, 'Committing', commitArgs(msg, all)))) return;
    await committed(repo, msg);
    if (pushesAfterCommit(vscode.workspace.getConfiguration('pyn').get<boolean>('pushAfterCommit', false), repo.serverless)) {
      await push(repo, false, on);
    }
  };

  // The CLI refuses a published tip, an empty branch and a merge or rebase in progress (exit 128) with its own message.
  const amend = async (arg?: unknown) => {
    const repo = repoFor(arg);
    if (!repo?.amend) return;
    const msg = repo.scm.inputBox.value.trim();
    const seen = repo.status.branch;
    await repo.refresh();
    if (!(await stillOn(repo, seen, 'Amend', (b) => `Amend the last commit of ${b} instead?`))) return;
    if (!(await runRefusable(repo, 'Amending Commit', amendArgs(msg)))) return;
    if (msg) await remember(repo, msg);
    repo.scm.inputBox.value = '';
    await repo.refresh();
  };

  const push = async (arg?: unknown, publish = false, seenAt?: Seen) => {
    const waiting = publish && !arg && !repoFor()?.unpublished ? repos.find((r) => r.unpublished) : undefined;
    const repo = waiting ?? onlineFor(groupRepo(arg) ?? arg);
    if (!repo) return;
    const seen = seenAt === undefined ? repo.status.branch : seenAt;
    await repo.refresh();
    if (!(await stillOn(repo, seen, publish ? 'Publish' : 'Push', (b) => `${publish ? 'Publish' : 'Push'} ${b} instead?`))) return;
    if (repo.noUpstream && !repo.unpublished) {
      void vscode.window.showInformationMessage(nothingToPublishText(repo.noUpstream));
      return;
    }
    const branch = repo.unpublished;
    const asked = repo.status.branch;
    let prompted = false;
    if (branch && !publish) {
      prompted = true;
      const pick = await vscode.window.showWarningMessage(
        `The branch "${branch}" is not on the server yet. Publish it to origin?`,
        { modal: true },
        'Publish Branch',
      );
      if (!pick) return;
    }
    const needs = [...repo.states.values()].filter((s) => s.needsLock);
    const free = needs.filter((s) => s.lock === 'free');
    const blocked = needs.filter((s) => s.lock === 'other');
    if (blocked.length) {
      void vscode.window.showErrorMessage(
        `Cannot push: ${blocked.map((s) => `${s.path} (locked by ${s.owner})`).join(', ')}.`,
      );
      return;
    }
    if (free.length) {
      prompted = true;
      const pick = await vscode.window.showWarningMessage(
        `Pushing needs the lock on ${free.length} exclusive file(s): ${free.map((s) => s.path).join(', ')}. Lock them and push?`,
        { modal: true },
        'Lock and Push',
      );
      if (!pick) return;
      for (const s of free) await repo.lock(s.path);
    }
    if (prompted) {
      await repo.refresh();
      if (!(await stillOn(repo, asked, publish ? 'Publish' : 'Push', (b) => `${publish ? 'Publish' : 'Push'} ${b} instead?`))) return;
    }
    const publishing = repo.unpublished;
    const args = publishing ? publishArgs(publishing) : ['push'];
    try {
      if (await runRefusable(repo, publishing ? 'Publishing' : 'Pushing', args, 'write')) await repo.refresh();
    } catch (e) {
      if (!publishing && (await offerPull(repo, e))) return;
      throw e;
    }
  };

  // The CLI gives no code for a push the server refused, so the state read right after decides: exit 1, and both sides ahead.
  const offerPull = async (repo: Repository, e: unknown): Promise<boolean> => {
    if (!(e instanceof PynError) || e.exit !== 1 || !repo.pull) return false;
    const on = repo.status.branch;
    await repo.refresh();
    // A push that only deleted files shows nothing incoming, so the refusal is enough; a missing lock is another matter.
    if (!(repo.status.unpublished_commits > 0) || [...repo.states.values()].some((s) => s.needsLock)) return false;
    const text = diverged(repo.status, repo.changes.incoming.length) ? divergedText(on) : refusedText(e.message);
    const pick = await vscode.window.showWarningMessage(text, { modal: true }, 'Pull and Push', 'Pull');
    if (!pick || !(await settled(repo))) return true;
    if ((await pull(repo, on)) === 'done' && pick === 'Pull and Push') await push(repo, false, on);
    return true;
  };

  // Unpublished commits only: published history is immutable.
  const unpublished = async (repo: Repository, what: string): Promise<boolean> => {
    await repo.refresh();
    if (repo.changes.merge.length) {
      void vscode.window.showWarningMessage(`Cannot ${what} while a merge is in progress.`);
      return false;
    }
    if (repo.serverless || repo.status.unpublished_commits > 0) return true;
    void vscode.window.showInformationMessage(`There is no unpublished commit to ${what}: published commits cannot change.`);
    return false;
  };

  const undoCommit = async (arg?: unknown) => {
    const repo = repoFor(arg);
    if (!repo) return;
    const seen = repo.status.branch;
    if (!(await unpublished(repo, 'undo'))) return;
    if (!(await stillOn(repo, seen, 'Undo', (b) => `Undo the last commit of ${b} instead?`))) return;
    const msg = await repo.lastMessage();
    await withProgress('Undoing Last Commit', () => repo.cli.exec(repo.root, ['reset', '--soft', 'HEAD~1']));
    if (msg && !repo.scm.inputBox.value.trim()) repo.scm.inputBox.value = msg;
    await repo.refresh();
  };

  const pickMessage = async (arg?: unknown) => {
    const repo = repoFor(arg);
    if (!repo) return;
    const items = history(repo);
    if (!items.length) {
      void vscode.window.showInformationMessage('No commit messages yet in this workspace.');
      return;
    }
    const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Select a previous commit message' });
    if (pick !== undefined) repo.scm.inputBox.value = pick;
  };

  const accept = (side: '--ours' | '--theirs', all: boolean) => async (...args: unknown[]) => {
    const rows = resources(...args);
    const only = all ? repoFor(groupRepo(args[0]) ?? args[0]) : undefined;
    const jobs = all ? (only ? [[only, []] as const] : []) : [...groupBy(rows, (r) => r.repo)];
    for (const [repo, list] of jobs) await acceptIn(repo, side, all, list.map((r) => r.change.path));
  };

  const acceptIn = async (repo: Repository, side: '--ours' | '--theirs', all: boolean, chosen: string[]): Promise<void> => {
    await repo.refresh();
    const merging = new Set(repo.changes.merge.map((c) => c.path));
    const paths = (all ? [...merging] : chosen).filter((p) => merging.has(p));
    if (!paths.length) return;
    const edited: string[] = [];
    for (const p of paths) if (unsaved(repo, p) || (await repo.editedSinceMerge(p))) edited.push(p);
    const text = acceptText(side === '--ours' ? 'Current' : 'Incoming', paths, edited, all);
    if (text && !(await vscode.window.showWarningMessage(text, { modal: true }, 'Replace'))) return;
    await repo.cli.exec(repo.root, ['checkout', side, '--', ...paths]);
    await repo.refresh();
  };

  const openInWeb = async (args: unknown[], file: boolean) => {
    const list = file ? targets(...args) : [{ repo: repoFor(args[0]), rel: undefined }];
    for (const t of list) {
      const repo = online(t.repo);
      if (!repo) continue;
      if (!repo.repoName) throw new Error('This workspace names no repository.');
      const url = webUrl(await repo.server(), repo.repoName, t.rel);
      await vscode.env.openExternal(vscode.Uri.parse(url));
    }
  };

  const askBranchName = async (repo: Repository): Promise<string | undefined> => {
    const existing = (repo.branches?.branches ?? []).map((b) => b.name);
    const value = await vscode.window.showInputBox({
      placeHolder: 'Branch name',
      prompt: 'Please provide a new branch name',
      ignoreFocusOut: true,
      validateInput: (v) => branchNameError(branchName(v), existing),
    });
    return value === undefined ? undefined : branchName(value) || undefined;
  };

  type RefPick = vscode.QuickPickItem & { action?: 'create' | 'createFrom'; name?: string };

  const pickBranch = async (repo: Repository, placeHolder: string, actions: boolean): Promise<RefPick | undefined> => {
    const doc = await repo.cli.query<BranchDoc>(repo.root, ['branch']);
    repo.branches = doc;
    const items: RefPick[] = [];
    if (actions) {
      const plus = new vscode.ThemeIcon('plus');
      items.push(
        { label: 'Create new branch...', iconPath: plus, alwaysShow: true, action: 'create' },
        { label: 'Create new branch from...', iconPath: plus, alwaysShow: true, action: 'createFrom' },
      );
    }
    items.push({ label: 'branches', kind: vscode.QuickPickItemKind.Separator });
    for (const b of branchPicks(doc)) {
      items.push({ label: b.name, description: b.description, iconPath: new vscode.ThemeIcon('git-branch'), name: b.name });
    }
    return vscode.window.showQuickPick(items, { placeHolder });
  };

  const createBranch = async (repo: Repository, from: boolean, seen: Seen = repo.status.branch) => {
    let start: string | undefined;
    if (from) {
      const pick = await pickBranch(repo, 'Select a ref to create the branch from', false);
      if (!pick?.name) return;
      start = pick.name;
    }
    const name = await askBranchName(repo);
    if (!name) return;
    if (!start) {
      await repo.refresh();
      if (!(await stillOn(repo, seen, 'Create Branch', (b) => `Create "${name}" from ${b} instead?`))) return;
    }
    await withProgress('Creating Branch', () => repo.switchTo(name, true, start));
  };

  const checkout = async (arg?: unknown) => {
    const repo = repoFor(arg);
    if (!repo?.history) return;
    await repo.refresh();
    const seen = repo.status.branch;
    const pick = await pickBranch(repo, 'Select a ref to checkout', true);
    if (!pick) return;
    if (pick.action) return createBranch(repo, pick.action === 'createFrom', seen);
    if (!pick.name) return;
    await repo.refresh();
    if (pick.name === (repo.status.branch ?? repo.branches?.current)) return;
    if (!(await stillOn(repo, seen, 'Check Out', () => `Check out "${pick.name}" anyway?`))) return;
    await withProgress('Checking Out', () => repo.switchTo(pick.name!));
  };

  const commitOf = (arg: unknown): { repo: Repository; commit: string; summary: string } | undefined => {
    if (arg instanceof RevisionItem) return { repo: arg.repo, commit: arg.rev.entry.commit, summary: arg.rev.entry.summary };
    const node = arg as HistoryNode | undefined;
    if (node?.kind === 'commit') return { repo: node.repo, commit: node.entry.commit, summary: node.entry.summary };
    return undefined;
  };

  const update = async (arg?: unknown, seenAt?: Seen): Promise<'done' | 'stopped' | undefined> => {
    const repo = onlineFor(groupRepo(arg) ?? arg);
    if (!repo) return undefined;
    if (seenAt === undefined) {
      const seen = repo.status.branch;
      await repo.refresh();
      if (!(await stillOn(repo, seen, 'Update', (b) => `Update ${b} instead?`))) return undefined;
    }
    const block = updateBlock(repo.changes, repo.changes.incoming.map((c) => c.path).filter((p) => unsaved(repo, p)));
    if (block) {
      void vscode.window.showWarningMessage(block);
      return 'stopped';
    }
    const clash = await repo.clashes();
    if (clash.length) {
      void vscode.window.showWarningMessage(clashText(clash, 'update'));
      return 'stopped';
    }
    await withProgress('Updating', () => repo.cli.exec(repo.root, ['update'], undefined, 'write'));
    await repo.refresh();
    return 'done';
  };

  // `pyn init` in a workspace folder that holds no repository yet.
  const init = async (arg?: unknown) => {
    const given = arg instanceof vscode.Uri ? { uri: arg, name: path.basename(arg.fsPath) } : undefined;
    const folders = given ? [given] : (vscode.workspace.workspaceFolders ?? []).filter((f) => !findRoot(f.uri.fsPath));
    if (!folders.length) {
      void vscode.window.showInformationMessage('Every folder here is already a pyn repository.');
      return;
    }
    const folder =
      folders.length === 1
        ? folders[0]
        : (await vscode.window.showQuickPick(
            folders.map((f) => ({ label: f.name, description: f.uri.fsPath, folder: f })),
            { placeHolder: 'Select the folder to initialize' },
          ))?.folder;
    if (!folder) return;
    if (!(await cli.serverlessCapable())) {
      void vscode.window.showErrorMessage(serverlessCliText);
      return;
    }
    await withProgress('Initializing Repository', () => cli.exec(folder.uri.fsPath, ['init']));
    await open();
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('pyn.refresh', guard(async (arg?: unknown) => {
      const repo = arg instanceof Repository ? arg : undefined;
      await Promise.all(
        (repo ? [repo] : repos).map((r) => {
          cli.reset(r.root);
          return r.refresh();
        }),
      );
      historyView.refresh();
    })),
    vscode.commands.registerCommand('pyn.init', guard(init)),
    vscode.commands.registerCommand('pyn.checkout', guard(checkout)),
    vscode.commands.registerCommand('pyn.createBranch', guard(async (arg?: unknown) => {
      const repo = repoFor(arg);
      if (repo?.history) await createBranch(repo, false);
    })),
    vscode.commands.registerCommand('pyn.createBranchFrom', guard(async (arg?: unknown) => {
      const repo = repoFor(arg);
      if (repo?.history) await createBranch(repo, true);
    })),
    vscode.commands.registerCommand('pyn.viewCommit', guard(async (arg?: unknown) => {
      const c = commitOf(arg);
      if (!c) return;
      const doc = await vscode.workspace.openTextDocument(commitUri(c.repo.root, c.commit, shortId(c.commit)));
      await vscode.languages.setTextDocumentLanguage(doc, 'diff');
      await vscode.window.showTextDocument(doc, { preview: true });
    })),
    vscode.commands.registerCommand('pyn.copyCommitHash', guard(async (arg?: unknown) => {
      const c = commitOf(arg);
      if (c) await vscode.env.clipboard.writeText(c.commit);
    })),
    vscode.commands.registerCommand('pyn.checkoutVersion', guard(async (item: RevisionItem) => {
      if (!(item instanceof RevisionItem) || !item.rev.ref) return;
      const { repo, rel } = item;
      await repo.refresh();
      const changes = repo.changes;
      if ([...changes.working, ...changes.staged, ...changes.merge].some((c) => c.path === rel) || unsaved(repo, rel)) {
        const pick = await vscode.window.showWarningMessage(
          `${rel} has local changes. Check out the version from ${shortId(item.rev.entry.commit)} and discard them?`,
          { modal: true },
          'Discard and Check Out',
        );
        if (!pick) return;
      }
      await repo.cli.exec(repo.root, checkoutArgs(rel, item.rev.entry.commit));
      await repo.refresh();
    })),
    vscode.commands.registerCommand('pyn.checkoutCommit', guard(async (arg?: unknown) => {
      const node = arg as HistoryNode | undefined;
      if (node?.kind !== 'commit') return;
      const { repo, entry } = node;
      await repo.refresh();
      const changes = repo.changes;
      let force = false;
      if (changes.working.length || changes.staged.length || changes.merge.length || unsaved(repo)) {
        const discard = 'Discard and Check Out';
        const pick = await vscode.window.showWarningMessage(
          `The workspace has local changes. Check out ${shortId(entry.commit)}?`,
          {
            modal: true,
            detail:
              'Check Out keeps changes the commit does not touch and stops, changing nothing, if any are in the way. ' +
              'Discard and Check Out discards the ones in the way.',
          },
          'Check Out',
          discard,
        );
        if (!pick) return;
        force = pick === discard;
      }
      await withProgress('Checking Out', () => repo.detach(entry.commit, force));
      historyView.refresh();
    })),
    vscode.commands.registerCommand('pyn.openRevision', guard(async (item: RevisionItem) => {
      const uri = item instanceof RevisionItem ? item.revisionUri() : undefined;
      if (!uri || !item.rev.ref) return;
      const name = path.posix.basename(item.rel);
      const label = refLabel(item.rev.ref, item.rev.entry.commit, item.rev.numbered);
      await vscode.commands.executeCommand('vscode.open', uri, {}, `${name} (${label})`);
    })),
    vscode.commands.registerCommand('pyn.compareWithWorking', guard(async (item: RevisionItem) => {
      const uri = item instanceof RevisionItem ? item.revisionUri() : undefined;
      if (!uri || !item.rev.ref) return;
      const name = path.posix.basename(item.rel);
      const label = refLabel(item.rev.ref, item.rev.entry.commit, item.rev.numbered);
      const title = `${name} (${label}) ↔ ${name} (Working Tree)`;
      await vscode.commands.executeCommand('vscode.diff', uri, item.repo.uriOf(item.rel), title);
    })),
    vscode.commands.registerCommand('pyn.commit', guard(commit)),
    vscode.commands.registerCommand('pyn.commitAmend', guard(amend)),
    vscode.commands.registerCommand('pyn.push', guard((arg?: unknown) => push(arg))),
    vscode.commands.registerCommand('pyn.publishBranch', guard((arg?: unknown) => push(arg, true))),
    vscode.commands.registerCommand('pyn.update', guard(update)),
    vscode.commands.registerCommand('pyn.pull', guard((arg?: unknown) => pull(arg))),
    vscode.commands.registerCommand('pyn.abortMerge', guard(abortMerge)),
    vscode.commands.registerCommand('pyn.sync', guard(async (arg?: unknown) => {
      const repo = onlineFor(arg);
      if (!repo) return;
      const seen = repo.status.branch;
      await repo.refresh();
      if (!(await stillOn(repo, seen, 'Sync', (b) => `Sync ${b} instead?`))) return;
      const on = repo.status.branch;
      if (repo.merging && !repo.serverless) {
        void vscode.window.showWarningMessage(mergeFirstText(repo.abort));
        return;
      }
      // The CLI refuses `update` on a branch the server does not have; with commits on both sides it would leave the push refused.
      if (!repo.noUpstream) {
        if (repo.pull && diverged(repo.status, repo.changes.incoming.length)) {
          if ((await pull(repo, on)) !== 'done') return;
        } else {
          if ((await update(repo, on ?? null)) === 'stopped') return;
        }
      }
      if (repo.noUpstream && !repo.unpublished) void vscode.window.showInformationMessage(nothingToPublishText(repo.noUpstream));
      else if (repo.unpublished || repo.status.unpublished_commits > 0) await push(repo, false, on);
    })),
    vscode.commands.registerCommand('pyn.stage', guard(async (...args: unknown[]) => {
      const list = resources(...args).filter((r) => !r.incoming && !r.outgoing);
      if (!list.length) return;
      const jobs = groupBy(list, (r) => r.repo);
      for (const [repo, rows] of jobs) if (rows.some((r) => r.change.kind === 'untracked')) await repo.refresh();
      for (const [repo, rows] of jobs) if (!(await confirmStage(repo, rows.map((r) => r.change)))) return;
      for (const [repo, rows] of jobs) {
        await repo.cli.exec(repo.root, addArgs(rows.map((r) => r.change.path)));
        await repo.refresh();
      }
    })),
    vscode.commands.registerCommand('pyn.stageAll', guard(async (arg?: unknown) => {
      const repo = repoFor(arg);
      if (!repo) return;
      await repo.refresh();
      if (!(await confirmStage(repo, [...repo.changes.merge, ...repo.changes.working]))) return;
      await repo.cli.exec(repo.root, ['add', '.']);
      await repo.refresh();
    })),
    vscode.commands.registerCommand('pyn.unstage', guard(async (...args: unknown[]) => {
      for (const [repo, rows] of groupBy(resources(...args).filter((r) => r.staged), (r) => r.repo)) {
        await repo.cli.exec(repo.root, unstageArgs(rows.map((r) => r.change.path)));
        await repo.refresh();
      }
    })),
    vscode.commands.registerCommand('pyn.unstageAll', guard(async (arg?: unknown) => {
      const repo = repoFor(arg);
      if (!repo) return;
      await repo.refresh();
      if (!repo.changes.staged.length) return;
      await repo.cli.exec(repo.root, unstageArgs(repo.changes.staged.map((c) => c.path)));
      await repo.refresh();
    })),
    vscode.commands.registerCommand('pyn.discard', guard(async (...args: unknown[]) => {
      const live: Resource[] = [];
      const chosen = resources(...args).filter((r) => !r.incoming && !r.outgoing);
      for (const [repo, rows] of groupBy(chosen, (r) => r.repo)) {
        await repo.refresh();
        const now = new Map([...repo.changes.merge, ...repo.changes.staged, ...repo.changes.working].map((c) => [c.path, c.kind]));
        for (const r of rows) {
          const kind = now.get(r.change.path);
          if (kind) live.push(new Resource(repo, { ...r.change, kind }, r.staged));
        }
      }
      if (!live.length) return;
      const jobs = groupBy(live, (r) => r.repo);
      const shown = live.map((r) => (jobs.size > 1 ? `${r.repo.name}/${r.change.path}` : r.change.path));
      const pick = await vscode.window.showWarningMessage(
        `Discard changes in ${names(shown)}? This cannot be undone.`,
        { modal: true },
        'Discard',
      );
      if (!pick) return;
      for (const [repo, rows] of jobs) {
        const tracked = rows.filter((r) => r.change.kind !== 'untracked');
        for (const r of rows) if (r.change.kind === 'untracked') await vscode.workspace.fs.delete(r.resourceUri, { useTrash: true });
        if (tracked.length) await repo.cli.exec(repo.root, ['checkout', '--yes', '--', ...tracked.map((r) => r.change.path)]);
        await repo.refresh();
      }
    })),
    vscode.commands.registerCommand('pyn.openFile', guard(async (...args: unknown[]) => {
      const uris = new Map<string, vscode.Uri>();
      for (const a of flat(args)) {
        const uri = a instanceof Resource ? a.resourceUri : uriOf(a);
        if (uri) uris.set(uri.toString(), uri);
      }
      for (const uri of uris.values()) await vscode.commands.executeCommand('vscode.open', uri);
    })),
    vscode.commands.registerCommand('pyn.openChange', guard(async (res: Resource) => {
      const base = res.incoming || res.outgoing ? await res.repo.syncBaseOf(res.change) : res.repo.baseOf(res.change);
      const name = path.basename(res.change.path);
      if (res.outgoing) {
        const committed = res.repo.committedOf(res.change);
        if (!committed) void vscode.window.showInformationMessage('Showing a commit that is not pushed needs a newer pyn CLI.');
        else if (base) await vscode.commands.executeCommand('vscode.diff', base, committed, `${name} (Not Pushed)`);
        else await vscode.commands.executeCommand('vscode.open', committed);
        return;
      }
      if (res.incoming) {
        const head = res.repo.headOf(res.change);
        if (base && head) await vscode.commands.executeCommand('vscode.diff', base, head, `${name} (Incoming)`);
        else if (head ?? base) await vscode.commands.executeCommand('vscode.open', head ?? base, {}, `${name} (Incoming)`);
        return;
      }
      if (res.change.kind === 'deleted' && base) {
        await vscode.commands.executeCommand('vscode.open', base, {}, `${name} (Deleted)`);
      } else if (base) {
        await vscode.commands.executeCommand('vscode.diff', base, res.resourceUri, `${name} (Working Tree)`);
      } else {
        await vscode.commands.executeCommand('vscode.open', res.resourceUri);
      }
    })),
    vscode.commands.registerCommand('pyn.lock', guard(lock)),
    vscode.commands.registerCommand('pyn.unlock', guard(async (...args: unknown[]) => {
      const list = targets(...args).filter((t) => online(t.repo));
      for (const repo of new Set(list.map((t) => t.repo))) await repo.refresh();
      const risky = list.filter((t) => t.repo.letterOf(t.rel) || t.repo.states.get(t.rel)?.unpushed || unsaved(t.repo, t.rel));
      if (risky.length) {
        const names = risky.map((t) => t.rel);
        const pick = await vscode.window.showWarningMessage(
          `${names.length === 1 ? `${names[0]} has` : `${names.join(', ')} have`} local changes. Unlocking lets someone else change ${names.length === 1 ? 'it' : 'them'}; your edit may then need to be discarded.`,
          { modal: true },
          'Unlock',
        );
        if (!pick) return;
      }
      for (const t of list) {
        await t.repo.unlock(t.rel);
        vscode.window.setStatusBarMessage(`$(unlock) Unlocked ${t.rel}`, 5000);
      }
    })),
    vscode.commands.registerCommand('pyn.keepMine', guard(keepSide('mine'))),
    vscode.commands.registerCommand('pyn.takeTheirs', guard(keepSide('theirs'))),
    vscode.commands.registerCommand('pyn.resolve', guard(resolve)),
    vscode.commands.registerCommand('pyn.renew', guard(renew)),
    vscode.commands.registerCommand('pyn.renewAll', guard(renewAll)),
    vscode.commands.registerCommand('pyn.queue', guard(async (...args: unknown[]) => {
      const list = targets(...args).filter((t) => online(t.repo));
      if (!list.length) return;
      for (const t of list) t.repo.waiting.add(t.rel);
      locksView.refresh();
      void vscode.window.showInformationMessage(
        `You'll be told when ${list.length === 1 ? list[0].rel : `${list.length} files`} ${list.length === 1 ? 'is' : 'are'} free. A server-side lock queue that hands it to you directly is planned.`,
      );
    })),
    vscode.commands.registerCommand('pyn.unqueue', guard(async (...args: unknown[]) => {
      for (const t of targets(...args)) t.repo.waiting.delete(t.rel);
      locksView.refresh();
    })),
    vscode.commands.registerCommand('pyn.undoCommit', guard(undoCommit)),
    vscode.commands.registerCommand('pyn.pickCommitMessage', guard(pickMessage)),
    vscode.commands.registerCommand('pyn.acceptCurrent', guard(accept('--ours', false))),
    vscode.commands.registerCommand('pyn.acceptIncoming', guard(accept('--theirs', false))),
    vscode.commands.registerCommand('pyn.acceptAllCurrent', guard(accept('--ours', true))),
    vscode.commands.registerCommand('pyn.acceptAllIncoming', guard(accept('--theirs', true))),
    vscode.commands.registerCommand('pyn.openFileInWeb', guard((...args: unknown[]) => openInWeb(args, true))),
    vscode.commands.registerCommand('pyn.openRepositoryInWeb', guard((...args: unknown[]) => openInWeb(args, false))),
    vscode.commands.registerCommand('pyn.showLockHolder', guard(async (arg?: unknown) => {
      const t = target(arg);
      if (!t || !online(t.repo)) return;
      await t.repo.refresh();
      const state = t.repo.stateOf(t.rel);
      const text = state ? lockHolderText(state, (iso) => new Date(iso).toLocaleString()) : `${t.rel} is not in the repository yet.`;
      const action = state?.lock === 'free' ? 'Lock' : state?.lock === 'other' ? 'Notify Me When Free' : undefined;
      const pick = await vscode.window.showInformationMessage(text, ...(action ? [action] : []));
      if (pick === 'Lock') await vscode.commands.executeCommand('pyn.lock', t.repo.uriOf(t.rel));
      if (pick === 'Notify Me When Free') await vscode.commands.executeCommand('pyn.queue', t.repo.uriOf(t.rel));
    })),
    vscode.commands.registerCommand('pyn.showOutput', () => output.show()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void open()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('pyn.path')) void open();
      if (e.affectsConfiguration('pyn.explorer')) decorations.refresh();
      if (e.affectsConfiguration('pyn.refreshInterval')) repos.forEach((r) => r.resetInterval());
    }),
    vscode.window.onDidChangeActiveTextEditor(async (editor) => {
      if (!editor || !vscode.workspace.getConfiguration('pyn').get<boolean>('promptToLock', true)) return;
      const t = target(editor.document.uri);
      const state = t && t.repo.stateOf(t.rel);
      if (!t || !state || state.lock !== 'free') return;
      const key = `${t.repo.root}::${t.rel}`;
      if (prompted.has(key)) return;
      prompted.add(key);
      const pick = await vscode.window.showInformationMessage(
        `${t.rel} is exclusive (${describe(state).toLowerCase()}). Lock it before editing?`,
        'Lock',
        'Not Now',
      );
      if (pick === 'Lock') await vscode.commands.executeCommand('pyn.lock', editor.document.uri);
    }),
  );

  await open();
  return { repositories: () => repos, cli, decorations, locks: locksView, history: historyView, timeline };
}

export function deactivate(): void {
  openRuns.cancel();
  repos.forEach((r) => r.dispose());
  repos = [];
}

function findRoot(start: string): string | undefined {
  let dir = start;
  for (;;) {
    if (fs.existsSync(path.join(dir, '.pyn', 'pyn.toml')) || fs.existsSync(path.join(dir, '.pyn', 'local_only'))) {
      return dir;
    }
    const up = path.dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

function isGroup(arg: unknown): arg is { resourceStates: unknown[] } {
  return Array.isArray((arg as { resourceStates?: unknown } | undefined)?.resourceStates);
}

function uriOf(arg: unknown): vscode.Uri | undefined {
  if (arg instanceof vscode.Uri) return arg;
  if (arg && typeof arg === 'object' && 'resourceUri' in arg) return (arg as { resourceUri?: vscode.Uri }).resourceUri;
  if (arg && typeof arg === 'object' && 'repo' in arg && 'state' in arg) {
    const n = arg as { repo: Repository; state: { path: string } };
    return n.repo.uriOf(n.state.path);
  }
  return undefined;
}

function makeWritable(uri: vscode.Uri): void {
  const doc = vscode.window.activeTextEditor?.document;
  if (doc?.uri.toString() === uri.toString()) {
    void vscode.commands.executeCommand('workbench.action.files.setActiveEditorWriteableInSession');
  }
}

async function withProgress<T>(title: string, fn: () => Promise<T>): Promise<T> {
  return vscode.window.withProgress({ location: vscode.ProgressLocation.SourceControl, title }, fn);
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

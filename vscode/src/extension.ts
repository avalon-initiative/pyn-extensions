import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BASE_SCHEME, BaseContentProvider } from './base';
import { Cli, PynError } from './cli';
import { Decorations, describe } from './decorations';
import { LocksView } from './locksView';
import { ActiveFileStatus } from './activeFile';
import { Resource, Repository } from './repository';

let repos: Repository[] = [];

export interface PynApi {
  repositories(): Repository[];
  decorations: Decorations;
  locks: LocksView;
}

export async function activate(context: vscode.ExtensionContext): Promise<PynApi> {
  const output = vscode.window.createOutputChannel('pyn', { log: true });
  const cli = new Cli(() => vscode.workspace.getConfiguration('pyn').get<string>('path', 'pyn'), (l) => output.info(l));
  const decorations = new Decorations(() => repos);
  const locksView = new LocksView(() => repos);
  const activeFile = new ActiveFileStatus(() => repos);
  const prompted = new Set<string>();

  context.subscriptions.push(
    output,
    decorations,
    activeFile,
    locksView,
    vscode.window.registerFileDecorationProvider(decorations),
    vscode.window.registerTreeDataProvider('pyn.locks', locksView),
    vscode.workspace.registerTextDocumentContentProvider(BASE_SCHEME, new BaseContentProvider(cli)),
    { dispose: () => repos.forEach((r) => r.dispose()) },
  );

  const open = async () => {
    repos.forEach((r) => r.dispose());
    repos = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const root = findRoot(folder.uri.fsPath);
      if (!root || repos.some((r) => r.root === root)) continue;
      const repo = new Repository(root, path.basename(root), cli);
      try {
        await repo.start();
      } catch (e) {
        repo.dispose();
        output.warn(`${root}: ${message(e)}`);
        if (e instanceof PynError && e.code === 'not_found') void vscode.window.showErrorMessage(e.message);
        continue;
      }
      repo.onDidChange(() => {
        decorations.refresh();
        locksView.refresh();
        activeFile.update();
      });
      repos.push(repo);
    }
    await vscode.commands.executeCommand('setContext', 'pyn.active', repos.length > 0);
    decorations.refresh();
    locksView.refresh();
  };

  const repoFor = (arg?: unknown): Repository | undefined => {
    if (arg instanceof Repository) return arg;
    if (arg instanceof Resource) return arg.repo;
    const rootUri = (arg as { rootUri?: vscode.Uri } | undefined)?.rootUri;
    if (rootUri) return repos.find((r) => r.root === rootUri.fsPath) ?? repos[0];
    const uri = uriOf(arg) ?? vscode.window.activeTextEditor?.document.uri;
    if (uri) {
      const hit = repos.find((r) => r.relative(uri) !== undefined);
      if (hit) return hit;
    }
    return repos[0];
  };

  const target = (arg?: unknown): { repo: Repository; rel: string } | undefined => {
    const uri = arg instanceof Resource ? arg.resourceUri : (uriOf(arg) ?? vscode.window.activeTextEditor?.document.uri);
    if (!uri) return undefined;
    const repo = repos.find((r) => r.relative(uri) !== undefined);
    const rel = repo?.relative(uri);
    return repo && rel !== undefined ? { repo, rel } : undefined;
  };

  const groupRepo = (arg: unknown): Repository | undefined => {
    const states = (arg as { resourceStates?: unknown[] } | undefined)?.resourceStates;
    const first = Array.isArray(states) ? states[0] : undefined;
    return first instanceof Resource ? first.repo : undefined;
  };

  const resources = (arg: unknown, more: unknown): Resource[] => {
    const list = Array.isArray(more) ? more : [arg];
    return list.filter((x): x is Resource => x instanceof Resource);
  };

  const guard =
    (fn: (...args: any[]) => Promise<unknown>) =>
    async (...args: any[]) => {
      try {
        await fn(...args);
      } catch (e) {
        output.error(message(e));
        void vscode.window.showErrorMessage(message(e), 'Show Output').then((pick) => pick && output.show());
      }
    };

  const lock = async (arg?: unknown) => {
    const t = target(arg);
    if (!t) return;
    const state = t.repo.stateOf(t.rel);
    if (state?.lock === 'shared') {
      void vscode.window.showInformationMessage(`${t.rel} is shared: it merges and needs no lock.`);
      return;
    }
    try {
      const l = await t.repo.lock(t.rel);
      makeWritable(t.repo.uriOf(t.rel));
      const until = l.expires_at ? ` until ${new Date(l.expires_at).toLocaleString()}` : '';
      vscode.window.setStatusBarMessage(`$(lock) Locked ${t.rel}${until}`, 5000);
    } catch (e) {
      if (e instanceof PynError && e.code === 'lock_held') {
        const owner = e.detail?.lock?.owner ?? 'someone else';
        const pick = await vscode.window.showWarningMessage(`${t.rel} is locked by ${owner}.`, 'Notify Me When Free');
        if (pick) await vscode.commands.executeCommand('pyn.queue', t.repo.uriOf(t.rel));
        return;
      }
      throw e;
    }
  };

  const commit = async (arg?: unknown) => {
    const repo = repoFor(arg);
    if (!repo) return;
    const msg = repo.scm.inputBox.value.trim();
    if (!msg) {
      void vscode.window.showWarningMessage('Write a commit message first.');
      return;
    }
    const args = ['commit', '-m', msg];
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
      args.push('-a', '-u');
    }
    await withProgress('Committing', () => repo.cli.exec(repo.root, args));
    repo.scm.inputBox.value = '';
    await repo.refresh();
    if (vscode.workspace.getConfiguration('pyn').get<boolean>('pushAfterCommit', false)) await push(repo);
  };

  const push = async (arg?: unknown) => {
    const repo = repoFor(arg);
    if (!repo) return;
    await repo.refresh();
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
      const pick = await vscode.window.showWarningMessage(
        `Pushing needs the lock on ${free.length} exclusive file(s): ${free.map((s) => s.path).join(', ')}. Lock them and push?`,
        { modal: true },
        'Lock and Push',
      );
      if (!pick) return;
      for (const s of free) await repo.lock(s.path);
    }
    await withProgress('Pushing', () => repo.cli.exec(repo.root, ['push']));
    await repo.refresh();
  };

  const update = async (arg?: unknown) => {
    const repo = repoFor(arg);
    if (!repo) return;
    await withProgress('Updating', () => repo.cli.exec(repo.root, ['update']));
    await repo.refresh();
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('pyn.refresh', guard(async (arg?: unknown) => {
      const repo = arg instanceof Repository ? arg : undefined;
      await Promise.all((repo ? [repo] : repos).map((r) => r.refresh()));
    })),
    vscode.commands.registerCommand('pyn.commit', guard(commit)),
    vscode.commands.registerCommand('pyn.push', guard(push)),
    vscode.commands.registerCommand('pyn.update', guard(update)),
    vscode.commands.registerCommand('pyn.sync', guard(async (arg?: unknown) => {
      await update(arg);
      const repo = repoFor(arg);
      if (repo && repo.status.unpublished_commits > 0) await push(repo);
    })),
    vscode.commands.registerCommand('pyn.stage', guard(async (arg: unknown, more: unknown) => {
      const list = resources(arg, more);
      if (!list.length) return;
      const repo = list[0].repo;
      await repo.cli.exec(repo.root, ['add', '--', ...list.map((r) => r.change.path)]);
      await repo.refresh();
    })),
    vscode.commands.registerCommand('pyn.stageAll', guard(async (arg?: unknown) => {
      const repo = repoFor(groupRepo(arg) ?? arg);
      if (!repo) return;
      await repo.cli.exec(repo.root, ['add', '.']);
      await repo.refresh();
    })),
    vscode.commands.registerCommand('pyn.unstage', guard(async (arg: unknown, more: unknown) => {
      const list = resources(arg, more);
      if (!list.length) return;
      const repo = list[0].repo;
      await repo.cli.exec(repo.root, ['restore', '--staged', '--', ...list.map((r) => r.change.path)]);
      await repo.refresh();
    })),
    vscode.commands.registerCommand('pyn.unstageAll', guard(async (arg?: unknown) => {
      const repo = repoFor(groupRepo(arg) ?? arg);
      if (!repo || !repo.changes.staged.length) return;
      await repo.cli.exec(repo.root, ['restore', '--staged', '--', ...repo.changes.staged.map((c) => c.path)]);
      await repo.refresh();
    })),
    vscode.commands.registerCommand('pyn.discard', guard(async (arg: unknown, more: unknown) => {
      const list = resources(arg, more);
      if (!list.length) return;
      const repo = list[0].repo;
      const names = list.map((r) => r.change.path);
      const pick = await vscode.window.showWarningMessage(
        `Discard changes in ${names.length === 1 ? names[0] : `${names.length} files`}? This cannot be undone.`,
        { modal: true },
        'Discard',
      );
      if (!pick) return;
      const untracked = list.filter((r) => r.change.kind === 'untracked');
      const tracked = list.filter((r) => r.change.kind !== 'untracked');
      for (const r of untracked) await vscode.workspace.fs.delete(r.resourceUri, { useTrash: true });
      if (tracked.length) {
        await repo.cli.exec(repo.root, ['checkout', '--yes', '--', ...tracked.map((r) => r.change.path)]);
      }
      await repo.refresh();
    })),
    vscode.commands.registerCommand('pyn.openFile', guard(async (arg?: unknown) => {
      const uri = arg instanceof Resource ? arg.resourceUri : uriOf(arg);
      if (uri) await vscode.commands.executeCommand('vscode.open', uri);
    })),
    vscode.commands.registerCommand('pyn.openChange', guard(async (res: Resource) => {
      const base = res.repo.baseOf(res.change);
      const name = path.basename(res.change.path);
      if (res.change.kind === 'deleted' && base) {
        await vscode.commands.executeCommand('vscode.open', base, {}, `${name} (Deleted)`);
      } else if (base) {
        await vscode.commands.executeCommand('vscode.diff', base, res.resourceUri, `${name} (Working Tree)`);
      } else {
        await vscode.commands.executeCommand('vscode.open', res.resourceUri);
      }
    })),
    vscode.commands.registerCommand('pyn.lock', guard(lock)),
    vscode.commands.registerCommand('pyn.unlock', guard(async (arg?: unknown) => {
      const t = target(arg);
      if (!t) return;
      if (t.repo.letterOf(t.rel)) {
        const pick = await vscode.window.showWarningMessage(
          `${t.rel} has local changes. Unlocking lets someone else change it; your edit may then need to be discarded.`,
          { modal: true },
          'Unlock',
        );
        if (!pick) return;
      }
      await t.repo.unlock(t.rel);
      vscode.window.setStatusBarMessage(`$(unlock) Unlocked ${t.rel}`, 5000);
    })),
    vscode.commands.registerCommand('pyn.queue', guard(async (arg?: unknown) => {
      const t = target(arg);
      if (!t) return;
      t.repo.waiting.add(t.rel);
      locksView.refresh();
      void vscode.window.showInformationMessage(
        `You'll be told when ${t.rel} is free. A server-side lock queue that hands it to you directly is planned.`,
      );
    })),
    vscode.commands.registerCommand('pyn.unqueue', guard(async (arg?: unknown) => {
      const t = target(arg);
      if (!t) return;
      t.repo.waiting.delete(t.rel);
      locksView.refresh();
    })),
    vscode.commands.registerCommand('pyn.showOutput', () => output.show()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void open()),
    vscode.workspace.onDidChangeConfiguration((e) => {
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
  return { repositories: () => repos, decorations, locks: locksView };
}

export function deactivate(): void {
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

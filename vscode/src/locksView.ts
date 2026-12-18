import * as path from 'node:path';
import * as vscode from 'vscode';
import { PathState, lockGroups } from './model';
import { Repository } from './repository';

type Node =
  | { kind: 'repo'; repo: Repository }
  | { kind: 'group'; repo: Repository; group: 'mine' | 'others' | 'free'; items: PathState[] }
  | { kind: 'file'; repo: Repository; state: PathState };

const GROUPS = {
  mine: { label: 'Locked by You', icon: 'key', color: 'pyn.lockedByYouForeground' },
  others: { label: 'Locked by Others', icon: 'lock', color: 'pyn.lockedByOthersForeground' },
  free: { label: 'Up for Grabs', icon: 'person', color: 'pyn.exclusiveForeground' },
} as const;

export class LocksView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly repos: () => Repository[]) {}

  refresh(): void {
    this.emitter.fire(undefined);
  }

  getChildren(node?: Node): Node[] {
    const repos = this.repos().filter((r) => !r.serverless);
    if (!node) {
      if (repos.length === 1) return this.groupsOf(repos[0]);
      return repos.map((repo) => ({ kind: 'repo', repo }));
    }
    if (node.kind === 'repo') return this.groupsOf(node.repo);
    if (node.kind === 'group') return node.items.map((state) => ({ kind: 'file', repo: node.repo, state }));
    return [];
  }

  private groupsOf(repo: Repository): Node[] {
    const g = lockGroups(repo.states.values());
    const out: Node[] = [];
    for (const group of ['mine', 'others', 'free'] as const) {
      if (g[group].length) out.push({ kind: 'group', repo, group, items: g[group] });
    }
    return out;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'repo') {
      const item = new vscode.TreeItem(node.repo.name, vscode.TreeItemCollapsibleState.Expanded);
      item.iconPath = new vscode.ThemeIcon('repo');
      return item;
    }
    if (node.kind === 'group') {
      const meta = GROUPS[node.group];
      const item = new vscode.TreeItem(meta.label, vscode.TreeItemCollapsibleState.Expanded);
      item.description = String(node.items.length);
      item.iconPath = new vscode.ThemeIcon(meta.icon, new vscode.ThemeColor(meta.color));
      item.contextValue = `group-${node.group}`;
      return item;
    }
    const { state, repo } = node;
    const uri = repo.uriOf(state.path);
    const item = new vscode.TreeItem(path.posix.basename(state.path), vscode.TreeItemCollapsibleState.None);
    item.resourceUri = uri;
    item.id = `${repo.root}::${state.path}`;
    const dir = path.posix.dirname(state.path);
    const waiting = repo.waiting.has(state.path);
    const who =
      state.lock === 'other' ? state.owner : state.lock === 'mine' ? 'you' : state.needsLock ? 'needs a lock' : '';
    const resolve = state.needsResolve ? 'needs resolve' : '';
    const unpushed = state.unpushed ? 'committed, not pushed' : '';
    item.description = [dir === '.' ? '' : dir, who, resolve, unpushed, waiting ? 'waiting' : ''].filter(Boolean).join(' · ');
    const meta = state.lock === 'mine' ? GROUPS.mine : state.lock === 'other' ? GROUPS.others : GROUPS.free;
    item.iconPath = new vscode.ThemeIcon(
      waiting ? 'bell' : meta.icon,
      new vscode.ThemeColor(meta.color),
    );
    item.tooltip = tooltip(state, waiting);
    item.contextValue =
      state.lock === 'mine'
        ? state.unpushed
          ? 'lock-mine-unpushed'
          : 'lock-mine'
        : state.lock === 'other'
          ? waiting
            ? 'lock-other-waiting'
            : 'lock-other'
          : 'lock-free';
    item.command = { command: 'pyn.openFile', title: 'Open File', arguments: [uri] };
    return item;
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

function tooltip(state: PathState, waiting: boolean): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.appendMarkdown(`**${state.path}**\n\n`);
  if (state.lock === 'free') md.appendMarkdown('$(person) Exclusive, nobody holds it. Lock it to edit.');
  if (state.lock === 'mine') md.appendMarkdown('$(lock) You hold the lock.');
  if (state.lock === 'other') md.appendMarkdown(`$(lock) Locked by **${state.owner}**.`);
  if (state.expiresAt) md.appendMarkdown(`\n\nLease ends ${new Date(state.expiresAt).toLocaleString()}.`);
  if (state.needsLock) md.appendMarkdown('\n\nYou changed it locally: lock it before pushing.');
  if (state.needsResolve) {
    md.appendMarkdown('\n\n$(warning) Edited on an older revision: keep mine or take theirs before committing.');
  }
  if (state.unpushed) md.appendMarkdown('\n\n$(cloud-upload) Committed, not pushed: the lock is waiting on the push.');
  if (waiting) md.appendMarkdown("\n\n$(bell) You'll be told when it is free.");
  return md;
}

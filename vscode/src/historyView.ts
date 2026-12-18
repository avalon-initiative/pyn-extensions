import * as vscode from 'vscode';
import { bodyMarkdown, LogEntry, moreMark, relativeTime, shortId } from './history';
import { Repository } from './repository';

const headLabel = (repo: Repository): string | undefined =>
  repo.branches?.current ?? (repo.status.branch === null ? repo.detachedLabel() : undefined);

export type HistoryNode =
  | { kind: 'repo'; repo: Repository }
  | { kind: 'commit'; repo: Repository; entry: LogEntry }
  | { kind: 'error'; message: string };

// The current branch's newest commits (`pyn log --json`, its default 50), unpublished ones first.
export class HistoryView implements vscode.TreeDataProvider<HistoryNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<HistoryNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private view?: vscode.TreeView<HistoryNode>;

  constructor(private readonly repos: () => Repository[]) {}

  attach(view: vscode.TreeView<HistoryNode>): void {
    this.view = view;
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  private supported(): Repository[] {
    return this.repos().filter((r) => r.history);
  }

  async getChildren(node?: HistoryNode): Promise<HistoryNode[]> {
    const repos = this.supported();
    if (!node) {
      if (this.view) {
        const one = repos.length === 1 ? repos[0] : undefined;
        this.view.description = one && headLabel(one);
      }
      if (repos.length !== 1) return repos.map((repo) => ({ kind: 'repo', repo }));
      return this.commitsOf(repos[0]);
    }
    return node.kind === 'repo' ? this.commitsOf(node.repo) : [];
  }

  private async commitsOf(repo: Repository): Promise<HistoryNode[]> {
    try {
      return (await repo.log()).map((entry) => ({ kind: 'commit', repo, entry }));
    } catch (e) {
      return [{ kind: 'error', message: e instanceof Error ? e.message : String(e) }];
    }
  }

  getTreeItem(node: HistoryNode): vscode.TreeItem {
    if (node.kind === 'repo') {
      const item = new vscode.TreeItem(node.repo.name, vscode.TreeItemCollapsibleState.Expanded);
      item.description = headLabel(node.repo);
      item.iconPath = new vscode.ThemeIcon('repo');
      return item;
    }
    if (node.kind === 'error') {
      const item = new vscode.TreeItem(node.message);
      item.iconPath = new vscode.ThemeIcon('warning');
      return item;
    }
    const { entry, repo } = node;
    const item = new vscode.TreeItem(entry.summary || '(no message)');
    item.id = `${repo.root}::${entry.commit}`;
    const pushed = entry.published ? '' : 'not pushed';
    item.description = [moreMark(entry), entry.author, relativeTime(entry.at), pushed].filter(Boolean).join(' · ');
    item.iconPath = new vscode.ThemeIcon(entry.published ? 'git-commit' : 'cloud-upload');
    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown(`$(account) **${entry.author}**, ${new Date(entry.at).toLocaleString()}\n\n`);
    md.appendText(entry.summary);
    if (moreMark(entry)) md.appendMarkdown(`\n\n${bodyMarkdown(entry)}`);
    md.appendMarkdown(`\n\n---\n\n$(git-commit) \`${shortId(entry.commit)}\`${entry.published ? '' : ' · Not pushed yet'}`);
    item.tooltip = md;
    item.contextValue = 'pyn:commit';
    item.command = { command: 'pyn.viewCommit', title: 'View Commit', arguments: [node] };
    return item;
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

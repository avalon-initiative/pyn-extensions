import * as path from 'node:path';
import * as vscode from 'vscode';
import { refUri } from './base';
import { bodyMarkdown, FileRevision, fileRevisions, moreMark, refLabel, revisionState, shortId } from './history';
import { Repository } from './repository';

export const TIMELINE_ID = 'pyn-history';
export const TIMELINE_LABEL = 'pyn History';

export class RevisionItem implements vscode.TimelineItem {
  readonly label: string;
  readonly timestamp: number;
  readonly id: string;
  readonly description: string;
  readonly iconPath = new vscode.ThemeIcon('git-commit');
  readonly tooltip: vscode.MarkdownString;
  readonly contextValue: string;
  readonly command?: vscode.Command;
  readonly resourceUri?: vscode.Uri;

  constructor(
    readonly repo: Repository,
    readonly rel: string,
    readonly rev: FileRevision,
  ) {
    const e = rev.entry;
    this.label = e.summary || '(no message)';
    this.timestamp = Date.parse(e.at);
    this.id = e.commit;
    this.description = [moreMark(e), e.author].filter(Boolean).join(' · ');
    this.contextValue = rev.ref === undefined ? 'pyn:commit' : 'pyn:commit:readable';
    const state = revisionState(e, rev.numbered);
    this.tooltip = new vscode.MarkdownString(undefined, true);
    this.tooltip.appendMarkdown(`$(account) **${e.author}**, ${new Date(e.at).toLocaleString()}\n\n`);
    this.tooltip.appendText(e.summary);
    if (moreMark(e)) this.tooltip.appendMarkdown(`\n\n${bodyMarkdown(e)}`);
    this.tooltip.appendMarkdown(`\n\n---\n\n$(git-commit) \`${shortId(e.commit)}\`${state ? ` · ${state}` : ''}`);
    this.resourceUri = this.revisionUri();
    this.command = this.changesCommand();
  }

  revisionUri(): vscode.Uri | undefined {
    return this.rev.ref === undefined ? undefined : refUri(this.repo.root, this.rel, this.rev.ref);
  }

  // Previous revision against this one; a first revision or a deletion opens the side that exists.
  private changesCommand(): vscode.Command | undefined {
    const name = path.posix.basename(this.rel);
    const { ref, previous, entry, numbered, previousCommit } = this.rev;
    const left = previous === undefined ? undefined : refUri(this.repo.root, this.rel, previous);
    const right = this.revisionUri();
    const short = shortId(entry.commit);
    if (left && right && previous && ref) {
      const label = numbered && 'revision' in ref ? `${ref.revision}, ${short}` : short;
      const before = refLabel(previous, previousCommit ?? '', numbered);
      return {
        command: 'vscode.diff',
        title: 'Open Changes',
        arguments: [left, right, `${name} (${before}) ↔ ${name} (${label})`],
      };
    }
    if (right) return { command: 'vscode.open', title: 'Open Revision', arguments: [right, {}, `${name} (${short})`] };
    if (left && entry.deleted) {
      return { command: 'vscode.open', title: 'Open Revision', arguments: [left, {}, `${name} (Deleted in ${short})`] };
    }
    return undefined;
  }
}

class WorkingItem implements vscode.TimelineItem {
  readonly label = 'Uncommitted Changes';
  readonly id = '~working';
  readonly description = 'Working Tree';
  readonly iconPath = new vscode.ThemeIcon('git-commit');
  readonly contextValue = 'pyn:working';

  constructor(
    readonly timestamp: number,
    readonly command: vscode.Command,
  ) {}
}

// A file's revisions from `pyn log --json <path>`, newest first.
export class PynTimeline implements vscode.TimelineProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri | undefined>();
  readonly onDidChangeTimeline = this.emitter.event;
  private key = '';

  constructor(private readonly repos: () => Repository[]) {}

  // Fires on a new head, publish or fetch, or a change to which files have local edits.
  update(): void {
    const key = this.repos()
      .map((r) => `${r.historyKey}#${r.changes.working.map((c) => c.path).join(',')}`)
      .join(';');
    if (key === this.key) return;
    this.key = key;
    this.emitter.fire(undefined);
  }

  async provideTimeline(uri: vscode.Uri): Promise<vscode.Timeline> {
    const repo = this.repos().find((r) => r.relative(uri) !== undefined);
    const rel = repo?.relative(uri);
    if (!repo || rel === undefined || !repo.history) return { items: [] };
    let entries;
    try {
      entries = await repo.log(rel);
    } catch {
      return { items: [] };
    }
    const items: vscode.TimelineItem[] = fileRevisions(entries, repo.local).map((rev) => new RevisionItem(repo, rel, rev));
    const working = repo.changes.working.find((c) => c.path === rel);
    const base = working && repo.baseOf(working);
    if (base && working.kind === 'modified') {
      const mtime = await vscode.workspace.fs.stat(uri).then((s) => s.mtime, () => Date.now());
      const name = path.posix.basename(rel);
      items.unshift(
        new WorkingItem(mtime, {
          command: 'vscode.diff',
          title: 'Open Changes',
          arguments: [base, uri, `${name} (Working Tree)`],
        }),
      );
    }
    return { items };
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

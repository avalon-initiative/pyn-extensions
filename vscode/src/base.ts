import * as vscode from 'vscode';
import { Cli } from './cli';
import { FileRef, getArgs } from './history';

export const BASE_SCHEME = 'pyn-base';

export function baseUri(root: string, rel: string, revision: number): vscode.Uri {
  return refUri(root, rel, { revision });
}

export function refUri(root: string, rel: string, ref: FileRef): vscode.Uri {
  return vscode.Uri.from({
    scheme: BASE_SCHEME,
    path: `/${rel}`,
    query: JSON.stringify({ root, rel, ...ref }),
  });
}

// Content of a file at a revision or commit, for quick diff, the change editor and the Timeline.
export class BaseContentProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly cli: Cli) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const { root, rel, ...ref } = JSON.parse(uri.query) as { root: string; rel: string } & FileRef;
    const r = await this.cli.run(root, getArgs(rel, ref), undefined, { watch: 'read' });
    return r.code === 0 ? r.stdout : '';
  }
}

export const COMMIT_SCHEME = 'pyn-commit';

export function commitUri(root: string, commit: string, short: string): vscode.Uri {
  return vscode.Uri.from({ scheme: COMMIT_SCHEME, path: `/Commit ${short}`, query: JSON.stringify({ root, commit }) });
}

// A commit's message and diff, as `pyn show` prints it.
export class CommitContentProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly cli: Cli) {}

  provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const { root, commit } = JSON.parse(uri.query) as { root: string; commit: string };
    return this.cli.exec(root, ['show', commit]);
  }
}

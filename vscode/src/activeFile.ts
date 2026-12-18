import * as vscode from 'vscode';
import { ICON, describe } from './decorations';
import { isHeld, PathState } from './model';
import { Repository } from './repository';

const COMMAND: Record<PathState['lock'], string | undefined> = {
  shared: undefined,
  free: 'pyn.lock',
  offline: undefined,
  mine: 'pyn.unlock',
  other: 'pyn.queue',
};

const ACTION: Record<PathState['lock'], string> = {
  shared: '',
  free: 'Click to lock it.',
  offline: '',
  mine: 'Click to unlock it.',
  other: "Click to be told when it's free.",
};

// Status bar item for the active editor's mode and lock, clickable to lock, unlock or wait.
export class ActiveFileStatus implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('pyn.activeFile', vscode.StatusBarAlignment.Left, 50);
  private readonly disposables: vscode.Disposable[] = [this.item];

  constructor(private readonly repos: () => Repository[]) {
    this.item.name = 'pyn: Active File Lock';
    vscode.window.onDidChangeActiveTextEditor(() => this.update(), null, this.disposables);
    this.update();
  }

  update(): void {
    const uri = vscode.window.activeTextEditor?.document.uri;
    const repo = uri && this.repos().find((r) => r.relative(uri) !== undefined);
    const rel = uri && repo?.relative(uri);
    const state = rel !== undefined ? repo?.stateOf(rel) : undefined;
    if (!uri || !state) {
      this.item.hide();
      return;
    }
    const [icon, color] = ICON[state.lock];
    const text =
      state.lock === 'shared'
        ? 'Shared'
        : state.lock === 'free' || state.lock === 'offline'
          ? 'Exclusive'
          : state.lock === 'mine'
            ? 'Locked by you'
            : `Locked by ${state.owner}`;
    this.item.text = `$(${icon}) ${text}`;
    this.item.color = isHeld(state.lock) ? new vscode.ThemeColor(color) : undefined;
    this.item.tooltip = `${describe(state)}. ${ACTION[state.lock]}`.trim();
    const command = COMMAND[state.lock];
    this.item.command = command ? { command, title: text, arguments: [uri] } : undefined;
    this.item.show();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

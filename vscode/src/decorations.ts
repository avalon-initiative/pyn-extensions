import * as vscode from 'vscode';
import { ChangeKind, PathState } from './model';
import { Repository } from './repository';

type Style = 'icons' | 'letters' | 'off';
type LabelColors = 'locked' | 'all' | 'none';

// Each state has its own shape as well as colour, so it reads without colour vision.
export const ICON: Record<PathState['lock'], [string, string]> = {
  shared: ['git-merge', 'pyn.sharedForeground'],
  free: ['person', 'pyn.exclusiveForeground'],
  mine: ['key', 'pyn.lockedByYouForeground'],
  other: ['lock', 'pyn.lockedByOthersForeground'],
};

const SYMBOL: Record<PathState['lock'], string> = { shared: '⇄', free: '◆', mine: '⚿', other: '■' };

const CHANGE_COLOR: Record<ChangeKind, string> = {
  modified: 'gitDecoration.modifiedResourceForeground',
  added: 'gitDecoration.addedResourceForeground',
  deleted: 'gitDecoration.deletedResourceForeground',
  untracked: 'gitDecoration.untrackedResourceForeground',
  conflict: 'gitDecoration.conflictingResourceForeground',
};

export function describe(state: PathState): string {
  switch (state.lock) {
    case 'shared':
      return 'Shared: changes merge';
    case 'free':
      return 'Exclusive: free to lock';
    case 'mine':
      return 'Exclusive: locked by you';
    case 'other':
      return `Exclusive: locked by ${state.owner}`;
  }
}

function colorsLabel(lock: PathState['lock'], labels: LabelColors): boolean {
  if (labels === 'all') return true;
  return labels === 'locked' && (lock === 'mine' || lock === 'other');
}

export class Decorations implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri[] | undefined>();
  readonly onDidChangeFileDecorations = this.emitter.event;

  // Icon badges need the proposed codiconDecoration API, enabled in development builds only.
  constructor(
    private readonly repos: () => Repository[],
    private readonly iconBadges: boolean,
  ) {}

  refresh(): void {
    this.emitter.fire(undefined);
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    const repo = this.repos().find((r) => r.relative(uri) !== undefined);
    const rel = repo?.relative(uri);
    if (!repo || rel === undefined) return undefined;
    const config = vscode.workspace.getConfiguration('pyn');
    const style = config.get<Style>('explorer.badges', 'letters');
    const labels = config.get<LabelColors>('explorer.labelColors', 'locked');
    const state = repo.stateOf(rel);
    const change = repo.letterOf(rel);
    const color = state?.needsResolve
      ? new vscode.ThemeColor(CHANGE_COLOR.conflict)
      : change
        ? new vscode.ThemeColor(CHANGE_COLOR[change.kind])
        : state && colorsLabel(state.lock, labels)
          ? new vscode.ThemeColor(ICON[state.lock][1])
          : undefined;
    const resolve = state?.needsResolve ? 'Needs resolve: keep mine or take theirs' : '';
    const tips = [change ? `${change.letter}` : '', state ? describe(state) : '', resolve].filter(Boolean).join(' · ');
    if (!state || style === 'off') {
      return change ? new vscode.FileDecoration(change.letter, tips, color) : undefined;
    }
    if (style === 'letters' || !this.iconBadges) {
      const badge = change ? `${change.letter}${SYMBOL[state.lock]}` : SYMBOL[state.lock];
      return new vscode.FileDecoration(badge, tips, color);
    }
    const [id, iconColor] = ICON[state.lock];
    // An icon badge takes its own colour; the label keeps the change colour.
    const icon = new vscode.ThemeIcon(id, new vscode.ThemeColor(iconColor));
    return new vscode.FileDecoration(icon as unknown as string, tips, color);
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

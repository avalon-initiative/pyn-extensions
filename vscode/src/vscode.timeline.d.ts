// VS Code's Timeline API, stable since 1.145 (newer than the 1.90 types this extension builds against): the part used here.

declare module 'vscode' {
  export interface TimelineItem {
    timestamp: number;
    label?: string;
    id?: string;
    iconPath?: ThemeIcon;
    description?: string;
    tooltip?: string | MarkdownString;
    command?: Command;
    resourceUri?: Uri;
    contextValue?: string;
  }

  export interface Timeline {
    readonly items: readonly TimelineItem[];
    readonly cursor?: string;
  }

  export interface TimelineOptions {
    readonly cursor?: string;
    readonly limit?: number;
  }

  export interface TimelineProvider {
    readonly onDidChangeTimeline?: Event<Uri | Uri[] | undefined>;
    provideTimeline(uri: Uri, options: TimelineOptions, token: CancellationToken): ProviderResult<Timeline>;
  }

  // Exported from 1.145; earlier versions have only a proposed registerTimelineProvider with another signature.
  export const TimelineTriggerKind: object | undefined;

  export namespace workspace {
    export function registerTimelineProvider(
      id: string,
      label: string,
      scheme: string | readonly string[],
      provider: TimelineProvider,
    ): Disposable;
  }
}

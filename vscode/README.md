# pyn for VS Code

[pyn](https://github.com/avalon-initiative/pyn) is version control that merges what can be merged and locks what shouldn't
be: files that merge (code, text) are shared, and files that don't (art, levels, binaries) are exclusive, with locks the
server enforces. This extension brings a pyn workspace into VS Code's own Source Control view, with a Locks view for
exclusive files and lock state on every file in the explorer.

## Features

### Source Control

- A `pyn` provider with Merge Changes, Staged Changes and Changes groups: stage, unstage and discard, commit from the message
  box (Ctrl+Enter), push, update and sync, and quick diff in the editor gutter against the revision the workspace has.
- The status bar shows files behind and commits to publish, and how many locks you hold.
- **Incoming Changes**: files the server has newer revisions of, with an inline Update; clicking one diffs your revision
  against the server's.
- **Commit menu** (Source Control `...`): Commit, Commit (Amend), Undo Last Commit and Use Previous Commit Message. Amend and
  Undo work on unpublished local commits only, since published history is immutable. Undo keeps the commit's changes staged
  and puts its message back in the box. Up and Down in the message box walk earlier messages.
- **Merge conflicts**: Accept Current and Accept Incoming on each file in Merge Changes (Accept All on the group); staging a
  file marks it resolved, after a confirmation if it still has conflict markers.

### Branches and history

- **Branches**: the current branch at the left of the status bar (`main*` with local changes, `+` staged, `!` conflicts).
  Click it for a picker of the workspace's branches, with Create new branch... and Create new branch from... at the top.
- **File history in the Timeline** (Explorer > Timeline, source "pyn History"): each revision of the open file with its
  summary, author and time, named by its short commit hash; exclusive files also show their revision number. Clicking one
  diffs it against the revision before it; Open File at Revision, Compare with Working File, View Commit, Copy Commit Hash and
  Check Out This Version (asking first when the file has local changes) are on the item. Unpublished local commits are listed
  too. Needs VS Code 1.145 or later.
- **History view** in the Source Control side bar: the current branch's newest 50 commits with author, relative time and
  short hash, unpublished ones marked. Clicking a commit opens its message and diff; Copy Commit Hash and Check Out This
  Commit are on its context menu. Checking out a commit asks first when the workspace has local changes, and the status bar
  then shows the commit's short hash; the branch picker switches back.

### Locks and exclusive files

- **Locks view** in the Source Control side bar: every exclusive file, grouped as Locked by You, Locked by Others and Up for
  Grabs, with inline Lock, Unlock and Notify Me When Free. Lock changes arrive live from the server.
- **Explorer badges**: a symbol after each file's change letter, one shape per state: `⇄` shared, `◆` exclusive and free,
  `⚿` locked by you, `■` locked by someone else. Names of locked files are coloured too (a local change's colour wins).
- **Active file in the status bar**: the open file's mode and lock (Shared, Exclusive, Locked by you, Locked by bob); click it
  to lock, unlock or be told when it is free.
- **Lock prompts**: opening an exclusive file nobody holds offers to lock it, and pushing a change to an exclusive file you
  have not locked offers to lock it first. Lock and Unlock are on the explorer and editor tab context menus.
- **Lease renewal**: when a lock you hold is about to expire, a warning names the file and when its lease ends, with Renew.
  Renew is also on each file in Locked by You, and Renew All My Locks is in the Locks view title and the command palette. A
  lock already held as long as the policy allows cannot be renewed: the warning then says to commit or unlock it instead.
- **Files edited on an older revision**: locking an exclusive file you changed while the server moved on takes the lock at the
  server's revision and offers Keep Mine (your changes become an edit of that revision), Take Theirs (the server's revision
  comes in and your copy is set aside as `<path>.mine`) or Later. Until one side is kept the file shows "needs resolve" in
  Source Control, the explorer and the Locks view, and the status bar counts such files.
- **Show Lock Holder** says who holds a file's lock, since when and until when.

### Web app

Open File in Web App (explorer, editor tab, Source Control and Locks view menus) and Open Repository in Web App (Source
Control `...`) open the workspace's server and repository in the browser.

## Requirements

- The `pyn` CLI, 0.3.3 or later, from the [pyn releases](https://github.com/avalon-initiative/pyn/releases). The extension
  checks the version when it starts and says what to update when it is too old.
- A pyn workspace: sign in once with `pyn login <user> --server https://<your server>` and clone a repository with
  `pyn clone <owner>/<name>`.
- VS Code 1.90 or later (the Timeline needs 1.145 or later).

Every action runs the `pyn` CLI in the workspace, so sign-in, server and repository come from your existing `pyn login` and
workspace. The server stays the only authority for locks and policy. `pyn: Show Output` shows every CLI call the extension
made.

## Install

Install it from the Visual Studio Marketplace: search for `pyn` in the Extensions view, or run
`code --install-extension avalon-initiative.pyn`.

To install a `.vsix` file instead, use Extensions > `...` > Install from VSIX.

## Getting started

1. Install the pyn CLI and sign in: `pyn login <user> --server https://<your server>`.
2. Clone a repository: `pyn clone <owner>/<name> ~/work/<name>`.
3. Open that folder in VS Code. The pyn provider appears in Source Control, with the Locks and History views below it.

If `pyn` is not on your `PATH`, set `pyn.path` to the CLI's full path.

### Git and pyn in the same folder

If the folder also has a `.git`, Source Control shows both a Git and a pyn section. When you use pyn for that folder, turn
VS Code's Git support off there, so a commit does not go to the wrong one: open Settings, choose the Workspace tab, search
for `git.enabled` and clear it. Or put this in the folder's `.vscode/settings.json`:

```json
{
  "git.enabled": false
}
```

Git stays on in your other folders, and nothing in `.git` changes. If you commit `.vscode/settings.json`, it applies to
everyone who opens the folder.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `pyn.path` | `pyn` | Path to the pyn CLI. |
| `pyn.explorer.badges` | `letters` | `letters` for a symbol per lock state, or `off`. |
| `pyn.explorer.labelColors` | `locked` | Colour file names by lock state: `locked`, `all` or `none`. |
| `pyn.refreshInterval` | `60` | Seconds between background refreshes; 0 turns them off. Lock changes arrive live either way. |
| `pyn.promptToLock` | `true` | Offer to lock an exclusive file nobody holds when you open it. |
| `pyn.smartCommit` | `false` | Commit all changes when nothing is staged, without asking. |
| `pyn.pushAfterCommit` | `false` | Publish to the server right after each commit. |

The lock state colours are theme colours (`pyn.sharedForeground`, `pyn.exclusiveForeground`, `pyn.lockedByYouForeground`,
`pyn.lockedByOthersForeground`) that a theme or `workbench.colorCustomizations` can change.

## Feedback and source

Issues and source: [avalon-initiative/pyn-extensions](https://github.com/avalon-initiative/pyn-extensions) (this extension
lives in `vscode/`). Licensed under Apache-2.0.

## Develop

Needs Node.js 22 or later.

```bash
cd vscode
npm ci
npm test          # compile and run the unit tests (node:test)
npm run watch     # rebuild the development bundle on change (reload the development host with Ctrl+R)
npm run package   # build the .vsix (pyn-<version>.vsix)
```

Open the `vscode/` folder in VS Code and press F5 (Run pyn extension). It builds a development bundle in `.dev/` whose
manifest enables the proposed `codiconDecoration` API, and starts the Extension Development Host with
`--enable-proposed-api=avalon-initiative.pyn`. Development builds add an `icons` explorer badge style (and default to it): a
green merge icon on shared files, a yellow person on exclusive files nobody holds, a blue key on files you hold and a red lock
on files someone else holds. The published package uses stable APIs only, so it has the `letters` style.

Version, changelog and release tag (`vscode-v<version>`) are this directory's own; supported pyn versions are in
[compatibility](https://github.com/avalon-initiative/pyn-extensions/blob/main/docs/compatibility.md).

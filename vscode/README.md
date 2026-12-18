# PYN for VS Code

**Version control, evolved.** Merge freely. Lock deliberately.

[PYN](https://github.com/avalon-initiative/pyn) is version control for projects that mix code with files nobody can merge.
Code and text work the way you know from Git. Art, levels, audio and other binaries are exclusive: one person holds the lock,
and the server enforces it. This extension puts all of that in VS Code.

![The explorer marks each file as shared, free, locked by you or locked by someone else](https://raw.githubusercontent.com/avalon-initiative/pyn-extensions/main/vscode/images/screenshots/explorer.png)

- **See who has what.** Every file in the explorer shows whether it is shared, free to lock, yours or taken.
- **Lock without leaving the editor.** Lock, unlock, renew, or be told when a file is free.
- **Use the Source Control view you know.** Stage, commit, push, diff, branch and resolve conflicts.
- **Look back.** File history in the Timeline, and the branch's commits in a History view.

## Get started

1. **Install the `pyn` CLI**, 0.3.3 or later, from the [PYN releases](https://github.com/avalon-initiative/pyn/releases), and
   put it on your `PATH`.
2. **Sign in and clone** a repository from your PYN server:

   ```bash
   pyn config set --global server https://<your server>
   pyn login <user>
   pyn clone <owner>/<name>
   ```

3. **Open the folder** in VS Code. PYN appears in Source Control, with the Locks and History views below it.

**Working alone, with no server?** You do not need one. In an empty folder, choose **Initialize Repository** in Source Control
(or run `pyn init`), and stage, commit, branch, diff and browse history right away. Exclusive files show their mode, and
locks, push, pull and the web app appear once you connect a server with `pyn config set server <url>` and
`pyn config set repo <owner>/<name>`, with no reload. This needs pyn CLI 0.4.8 or
later, which is not released yet.

New to PYN? The [documentation](https://docs.pynlab.cloud) covers running a server and choosing which paths are exclusive.

## Locks and exclusive files

| Badge | State |
| --- | --- |
| `⇄` | Shared: anyone can edit, changes are merged |
| `◆` | Exclusive, and nobody holds it |
| `⚿` | Exclusive, locked by you |
| `■` | Exclusive, locked by someone else |

A locked file's name is blue when you hold the lock and purple when someone else does. A file you have changed keeps VS Code's
usual change colour, and its badge still shows the lock.

- **Locks view:** every exclusive file, grouped as Locked by You, Locked by Others and Up for Grabs. Changes arrive live.
- **Lock when you need it:** opening a free exclusive file offers to lock it, and so does pushing a change to one you have not
  locked. Lock and Unlock are also on the explorer and editor tab menus.
- **Notify Me When Free** tells you when someone else's file is released, and **Show Lock Holder** says who has it, since when
  and until when.
- **Lease renewal:** a warning with a Renew button before a lock you hold runs out.
- **Changed a file before locking it?** If the server moved on in the meantime, choose Keep Mine or Take Theirs. Take Theirs
  sets your copy aside as `<path>.mine`.

## Source control

![Source Control with a change ready to commit, the Locks view and the branch's history](https://raw.githubusercontent.com/avalon-initiative/pyn-extensions/main/vscode/images/screenshots/source-control.png)

- **Changes:** stage, unstage, discard, commit (Ctrl+Enter), amend, undo the last unpublished commit, push, publish a new branch, update, pull and sync,
  with change marks in the editor gutter.
- **Outgoing changes:** files in commits that are not pushed yet, with Push or Publish Branch.
- **Incoming changes:** files that are newer on the server, with a diff and an Update button.
- **Pull and Sync:** Pull brings in what a teammate pushed and merges it with your commits. Sync pulls first when both sides
  have commits, and pushes only when the merge has no conflicts. When it has, the files are in Merge Changes: resolve them,
  commit (an empty message uses the one the CLI writes), then Sync again. A push the server refuses offers Pull and Push.
  Abort Merge gives a pull up. Pull stops before it starts, and says why, when it would overwrite a local edit (saved or not),
  when changes are staged, or on a detached HEAD. Pull needs a pyn CLI that has `pull` on a server workspace (0.3.3 and later do).
- **Merge conflicts:** Accept Current or Accept Incoming, for one file or all of them. It asks first when you edited a file by
  hand since the merge, and always asks for all of them.
- **Branches:** the current branch is in the status bar. Click it to switch or create one.
- **Timeline:** each revision of the open file. Diff it, open it, or check it out. Needs VS Code 1.145 or later.
- **History:** the branch's newest 50 commits. Click one for its message and diff.
- **Web app:** open the current file or the repository in your server's web app.

## Git and PYN in the same folder

If the folder also has a `.git`, Source Control shows both Git and PYN. When you use PYN for that folder, turn VS Code's Git
support off there so a commit does not go to the wrong one. Open Settings, choose the Workspace tab and clear `git.enabled`,
or add this to the folder's `.vscode/settings.json`:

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
| `pyn.path` | `pyn` | The `pyn` CLI: a command on your `PATH`, or a full path. |
| `pyn.explorer.badges` | `letters` | `letters` for a symbol per lock state, or `off`. |
| `pyn.explorer.labelColors` | `locked` | Colour the names of locked files: `locked`, or `none`. |
| `pyn.refreshInterval` | `60` | Seconds between background refreshes; `0` turns them off. Lock changes arrive live either way. |
| `pyn.promptToLock` | `true` | Offer to lock a free exclusive file when you open it. |
| `pyn.smartCommit` | `false` | Commit all changes when nothing is staged, without asking. |
| `pyn.pushAfterCommit` | `false` | Publish to the server right after each commit. |

Themes and `workbench.colorCustomizations` can change the colours: `pyn.sharedForeground`, `pyn.exclusiveForeground`,
`pyn.lockedByYouForeground` and `pyn.lockedByOthersForeground`.

## Troubleshooting

- **"pyn CLI not found":** set `pyn.path` to the CLI's full path, without `~`. After changing your `PATH`, quit VS Code and
  open it again.
- **PYN is not in Source Control:** the open folder must be a PYN workspace, which has a `.pyn` folder. Check that
  `pyn whoami` works there in a terminal.
- **"The pyn server is not answering":** a command waits as long as the server is working, and only gives up on a lock or a
  read when the server does not answer at all. Pushing, updating and the like are never stopped: you are told once, and they
  go on waiting. A repository whose server cannot be reached stays in Source Control and tries again on its own and when you
  choose Refresh.
- **Something else:** run **pyn: Show Output** from the command palette to see every CLI call the extension made, and include
  it when you report a problem.

The extension runs your `pyn` CLI for everything, so it uses the sign-in you already have and stores no passwords or tokens
itself.

## Help and feedback

- [Documentation](https://docs.pynlab.cloud)
- [Report a bug or ask for a feature](https://github.com/avalon-initiative/pyn-extensions/issues)
- [Discord](https://discord.gg/FFDsFw9F4g)
- [Source code](https://github.com/avalon-initiative/pyn-extensions/tree/main/vscode), and how to
  [contribute](https://github.com/avalon-initiative/pyn-extensions/blob/main/CONTRIBUTING.md)

## Support PYN

PYN is free and open source (Apache-2.0). If it helps you, you can support its development:

[![Support the effort on Ko-fi](https://img.shields.io/badge/Support_the_effort-on_Ko--fi-FF5E5B?style=for-the-badge&logo=kofi&logoColor=white)](https://ko-fi.com/pynlab)

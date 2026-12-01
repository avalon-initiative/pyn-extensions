# pyn for VS Code

Source control for pyn workspaces in VS Code's own Source Control view, plus a Locks view for exclusive files.

Status: development builds only (run from source). Tracked in #3.

- Version and changelog: this directory only ([CHANGELOG.md](CHANGELOG.md)).
- Release tag: `vscode-v<version>`.
- Published to: the VS Code Marketplace and Open VSX (first publish is a separate go).
- Supported pyn versions: see [compatibility](../docs/compatibility.md).

## What it does

- **Source Control view**: a `pyn` provider with Merge Changes, Staged Changes and Changes groups, stage, unstage and discard,
  commit from the message box (Ctrl+Enter), push, update and sync, and quick diff in the editor gutter against the revision
  the workspace has. The status bar shows files behind and commits to publish, and how many locks you hold.
- **Branches**: the current branch at the left of the status bar (`main*` with local changes, `+` staged, `!` conflicts).
  Click it (or Checkout to... in Source Control `...` and the Branch submenu) for a picker of the workspace's branches with
  Create new branch... and Create new branch from... at the top. Backed by `pyn branch --json`, `pyn switch <branch>` and
  `pyn switch -c <name> [<start>]`.
- **File history in the Timeline** (Explorer > Timeline, source "pyn History"): each revision of the open file with its
  summary, author and time. Its hover names the commit by its short hash, and the revision number too only for an exclusive
  file (one whose newest revision is exclusive, as `pyn log` decides; a CLI without the log's `mode` field numbers every file).
  Clicking one diffs it against the revision before it; Open File at Revision and Compare with Working File are on the item
  (and its context menu with View Commit, Copy Commit Hash and Check Out This Version, which runs
  `pyn checkout <commit> -- <path>` and asks first when the file has local changes). A file with local edits gets an
  Uncommitted Changes entry on top. Unpublished local commits open the same way, labelled with their short hash. Backed by
  `pyn log --json <path>`, `pyn get <path> --rev <n>` and, for unpublished commits, `pyn get <path> --commit <commit>`; with a
  CLI without `get --commit` they are listed but cannot be opened. Needs VS Code 1.145 or later.
- **History view** (in the Source Control side bar): the current branch's newest 50 commits with author and relative time,
  unpublished ones marked, and the short hash in each hover. Clicking a commit, published or not, opens its message and diff
  (`pyn show <commit>`); Copy Commit Hash and Check Out This Commit are on its context menu. Check Out This Commit runs
  `pyn checkout --detach <commit>` (a workspace with the local store; unpublished commits too), asking first when the
  workspace has local changes: Check Out keeps the ones the commit does not touch and stops if any are in the way, Discard and
  Check Out adds `--force`. The status bar then shows the commit's short hash; the branch picker switches back. Backed by
  `pyn log --json`.
- **Incoming Changes**: files the server has newer revisions of, with an inline Update; clicking one diffs the workspace's
  revision against the server's.
- **Commit menu** (Source Control `...`): Commit, Commit (Amend), Undo Last Commit and Use Previous Commit Message. Amend and
  Undo work on unpublished local commits only (published history is immutable). Commit (Amend) replaces the newest local
  commit with one that also holds the staged changes, using the box's message, or the commit's own when the box is empty
  (`pyn commit --amend -m <message>`, `pyn commit --amend --no-edit`); when the CLI refuses (the newest commit is published,
  there is no commit, or a merge or rebase is in progress) its message is shown. It is hidden with a CLI that does not amend
  on a pyn server. Undo drops the commit with `pyn reset --soft HEAD~1`, keeps its changes staged and puts its message back
  in the box. An empty message box asks for a message when committing. Up and Down in the box walk earlier messages.
- **Merge conflicts**: Accept Current and Accept Incoming on each file in Merge Changes (Accept All on the group), backed by
  `pyn checkout --ours|--theirs`; staging a file marks it resolved, after a confirmation if it still has conflict markers.
- **Web app links**: Open File in Web App (explorer, editor tab, Source Control and Locks view menus) and Open Repository in
  Web App (Source Control `...`), using the workspace's server and repository. Show Lock Holder says who holds a file's lock,
  since when and until when.
- **Locks view** (in the Source Control side bar): every exclusive file, grouped as Locked by You, Locked by Others and Up for
  Grabs, with inline Lock, Unlock and Notify Me When Free. Lock changes arrive live from the server.
- **Lease renewal**: when a lock you hold is about to expire (the server's `lock.expiring` event), a warning names the file
  and when its lease ends, with Renew. Renew is also on each file in Locked by You, and Renew All My Locks is in the Locks
  view title and the command palette. Backed by `pyn lock --renew [<path>]`. A lock already held as long as the policy's
  lease cap allows cannot be renewed: the warning then says to commit or unlock it instead, and Renew is left out when the
  event says the cap is reached.
- **Explorer badges**: each state has its own shape and colour: a green merge icon on shared files, a yellow person on
  exclusive files nobody holds, a blue key on files you hold and a red lock on files someone else holds. Names of locked files
  are coloured too (a local change's colour wins).
- **Active file in the status bar**: the open file's mode and lock (Shared, Exclusive, Locked by you, Locked by bob); click it
  to lock, unlock or be told when it is free.
- **Lock prompts**: opening an exclusive file nobody holds offers to lock it; pushing a change to an exclusive file you have
  not locked offers to lock it first; Lock and Unlock are on the explorer and editor tab context menus.
- **Files edited on an older revision**: locking an exclusive file you changed while the server moved on takes the lock at
  the server's revision and offers Keep Mine (your changes become an edit of that revision, `pyn lock --keep-mine <path>`),
  Take Theirs (the server's revision comes in and your copy is set aside as `<path>.mine`, revealed in the explorer,
  `pyn lock --take-theirs <path>`) or Later. Until one side is kept the file shows "needs resolve" in Source Control, the
  explorer (conflict colour) and the Locks view, the status bar counts such files (click to resolve), and Keep Mine and Take
  Theirs are on the file's Source Control context menu and in the command palette. A commit or push the CLI refuses for such
  a file shows its message with the same two actions.

"Notify Me When Free" watches the lock stream and tells you when the file is released. A server-side lock queue that hands
the lock over directly will replace it.

Every action runs the `pyn` CLI in the workspace (`--json` where the CLI offers it), so sign-in, server and repository come
from your existing `pyn login` and workspace. The server stays the only authority for locks and policy.

## Run it from source

Needs Node.js 22 or later, VS Code 1.90 or later, and the `pyn` CLI (0.3.1 or later). The branch item, the Timeline and the
History view need the next pyn release (or a CLI built from pyn's `main`), for `branch --json` and `log --json`; so do lease
renewal, for `lock --renew`, and Keep Mine and Take Theirs, for `lock --keep-mine` and `--take-theirs`. With an older CLI
they stay hidden and the rest works as before. The Timeline also needs VS Code 1.145 or later.

1. Install the CLI and sign in once: `pyn login <user> --server https://<your server>`.
2. Clone a pyn repository somewhere: `pyn clone <owner>/<name> ~/work/<name>`.
3. Build the extension:

   ```bash
   cd vscode
   npm ci
   npm run compile
   ```

4. Open the `vscode/` folder in VS Code and press F5 (Run pyn extension). A second window, the Extension Development Host,
   opens.
5. In that window, open the folder you cloned in step 2. The pyn provider appears in Source Control, with the Locks view below
   it.

If `pyn` is not on your `PATH`, set `pyn.path` to the CLI's full path in the development window's settings.

The launch configuration starts VS Code with `--enable-proposed-api=avalon-initiative.pyn`, which the explorer's icon badges
need (the `codiconDecoration` proposed API). Without it, set `pyn.explorer.badges` to `letters` to get text symbols instead.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `pyn.path` | `pyn` | Path to the pyn CLI. |
| `pyn.explorer.badges` | `icons` | `icons`, `letters` (no proposed API needed) or `off`. |
| `pyn.explorer.labelColors` | `locked` | Colour file names by lock state: `locked`, `all` or `none`. |
| `pyn.refreshInterval` | `60` | Seconds between background refreshes; 0 turns them off. Lock changes arrive live either way. |
| `pyn.promptToLock` | `true` | Offer to lock an exclusive file nobody holds when you open it. |
| `pyn.smartCommit` | `false` | Commit all changes when nothing is staged, without asking. |
| `pyn.pushAfterCommit` | `false` | Publish to the server right after each commit. |

Colours for the badges and the Locks view are theme colours (`pyn.sharedForeground`, `pyn.exclusiveForeground`,
`pyn.lockedByYouForeground`, `pyn.lockedByOthersForeground`) that a theme or `workbench.colorCustomizations` can change.

## Develop

```bash
npm test         # compile and run the unit tests (node:test)
npm run watch    # recompile on change while the development host runs (reload it with Ctrl+R)
```

`pyn: Show Output` shows every CLI call the extension made.

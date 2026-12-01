# Changelog

## Unreleased

- Source Control provider for pyn workspaces: staged, working and merge groups, stage, unstage, discard, commit, push,
  update, sync and quick diff.
- Locks view: locked by you, locked by others and up for grabs, with lock, unlock and notify when free.
- Explorer badges for shared, exclusive and locked files, with a distinct shape per state (key for yours, lock for
  others') and optional name colours by lock state.
- Status bar item for the active file's mode and lock, clickable to lock, unlock or wait.
- Incoming Changes group for files the server has newer revisions of, with Update and an incoming diff.
- Commit menu: Undo Last Commit for unpublished commits, and a picker of previous commit messages; an empty
  message asks for one.
- Merge conflicts: Accept Current, Accept Incoming and their Accept All forms; staging a file with conflict markers asks first.
- Open File and Open Repository in the web app, and Show Lock Holder.
- Current branch in the status bar with a checkout picker that also creates branches (from the current branch or another).
- File history in the Timeline: open a revision, diff it against the one before or against the working file, view its commit.
- History view in Source Control with the current branch's commits; click one to view its message and diff.
- Branches, Timeline and History stay hidden with a CLI older than the next pyn release (no `branch --json` or `log --json`).
- Lease renewal: a warning with Renew when a lock you hold is about to expire, Renew on files in Locked by You, and Renew All
  My Locks in the Locks view and the command palette; hidden with a CLI without `lock --renew`.
- Files edited on an older revision: locking one offers Keep Mine, Take Theirs (revealing the set-aside copy) or Later; such
  files show "needs resolve" in Source Control, the explorer, the Locks view and the status bar, and a commit or push refused
  for them offers the same actions. Hidden with a CLI without `lock --keep-mine`.
- Commit (Amend) in the Commit menu: replaces the newest unpublished commit with the staged changes and the message box's
  message (an empty box keeps the commit's message); the CLI's refusal is shown for a published commit or a merge or rebase
  in progress. Hidden with a CLI that does not amend on a pyn server.
- Unpublished local commits open in the Timeline (Open File at Revision, Compare with Working File and the diff against the
  version before) with `get --commit`; they stay unopenable with a CLI without it. View Commit shows them in the History view.
- Timeline and History hovers name each commit by its 10-digit short hash, as `pyn log` does; the Timeline shows a revision
  number only for an exclusive file (its newest revision's `mode`), and for every file with a CLI whose `log --json` has no
  `mode`. Copy Commit ID is now Copy Commit Hash, and a Timeline entry's Check Out This Version runs
  `pyn checkout <commit> -- <path>`, asking first when the file has local changes.
- History view entries get Check Out This Commit (`pyn checkout --detach <commit>`, published or not), asking first when the
  workspace has local changes (keep them, or discard the ones in the way with `--force`). The status bar and the History
  view then show the detached commit's short hash.

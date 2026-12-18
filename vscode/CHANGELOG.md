# Changelog

## 0.2.0

Branches, unpublished commits and repositories with no server now work the way you would expect, and several ways to lose an
edit are closed. Updating is recommended for everyone.

Your work is safer:

- Check Out This Version, Discard, Unlock, Accept Current or Incoming and checking out a commit look at your files again
  before they act, and count an editor with unsaved changes as an edit. Before, an edit made a moment earlier could be
  overwritten without a question.
- Commit sees files you staged in a terminal. Before, it could offer, or with `pyn.smartCommit` make, a commit of everything.
- Push and Sync no longer act on an earlier state when you run them during a refresh.
- Publish Branch, Push, Sync, Update, Commit (also with `pyn.pushAfterCommit`), Amend, Undo and Check Out act on the branch you
  saw when you clicked. If a terminal moved to another branch, you are asked, with both names, and the default is to stop.
- Accept Current and Accept Incoming ask first when a file was edited by hand since the merge, or lost its conflict markers
  or has unsaved changes, and name the files. The Accept All forms always ask.
- Unsaved notebooks count as edits, as unsaved editors do.

New:

- **Publish Branch:** a branch the server does not have yet is published from the status bar or the Source Control title. Push
  and Sync offer it too.
- **Outgoing Changes:** files in commits you have not pushed stay visible, with Push next to them. The Locks view says when a
  lock is waiting for a push.
- **No server needed (with pyn CLI 0.4.8 or later, not released yet):** a repository made with `pyn init` works for changes,
  commits, branches and history. Source Control offers Initialize Repository in an empty folder.
- **Commit descriptions (with pyn CLI 0.4.8 or later):** `…` marks a commit that has one, and the hover shows it.
- A detached HEAD shows its commit after a reload and after a checkout in a terminal.

Fixed:

- Files that a teammate pushed show under Incoming Changes, not as your own added files.
- No pyn command has a time limit any more: a repository with several GB of changed large files opens and commits. A command
  that may wait on the server is watched instead: after 10 seconds the server is asked if it answers, and again every 30 seconds.
  While it answers, the command waits as long as it takes. When it does not, a refresh, a lock or a History read stops with
  "The pyn server at ... is not answering"; Push, Update, Unlock and other writes are never stopped, and you are told once that
  they are still waiting.
- A repository that cannot start (the server does not answer, refuses the connection or you are signed out) stays in Source
  Control. It says so once, with Retry, and comes back by itself when the server answers, with no reload.
- Staging or unstaging `tex[1].txt` no longer also stages `tex1.txt`: file names are never read as patterns.
- With several files selected, Stage, Unstage, Discard, Accept, Lock, Unlock, Renew and the other row actions act on all of
  them, from the inline buttons and the context menu.
- Sync on a new branch with no commit says there is nothing to publish.
- Commit messages and file names that start with `-` work.
- Names and messages from a repository are shown as plain text in hovers.
- Stage All and Unstage All stay in their own repository when several are open.
- The README's sign-in steps.

## 0.1.2

Lock colours no longer look like edits or errors.

- A file locked by someone else is purple instead of red. Shared files and files free to lock have no colour, so the usual
  orange and green only ever mean a changed or new file.
- The `all` value of `pyn.explorer.labelColors` is gone; a saved `all` works like `locked`.
- New screenshots, and a clearer support link.

## 0.1.1

- New README with screenshots, a quick start, troubleshooting, and how to use PYN in a folder that also has Git.
- Links to Discord and Ko-fi on the Marketplace page.

## 0.1.0

First release.

- Source Control provider for pyn workspaces: staged, working and merge groups, stage, unstage, discard, commit, push,
  update, sync and quick diff.
- Incoming Changes group for files the server has newer revisions of, with Update and an incoming diff.
- Commit menu: Commit (Amend) and Undo Last Commit for unpublished commits, and a picker of previous commit messages; an
  empty message asks for one.
- Merge conflicts: Accept Current, Accept Incoming and their Accept All forms; staging a file with conflict markers asks first.
- Current branch in the status bar with a checkout picker that also creates branches (from the current branch or another).
- File history in the Timeline (VS Code 1.145 or later): open a revision, diff it against the one before or against the
  working file, view its commit, copy its hash or check it out; unpublished local commits included. Entries are named by
  their short commit hash, with a revision number only for exclusive files.
- History view in Source Control with the current branch's commits; click one to view its message and diff, copy its hash
  or check it out.
- Locks view: locked by you, locked by others and up for grabs, with lock, unlock and notify when free.
- Explorer badges: a symbol per lock state after the change letter (shared, exclusive, locked by you, locked by others),
  and optional name colours by lock state. Development builds also have icon badges, which need a proposed VS Code API.
- Status bar item for the active file's mode and lock, clickable to lock, unlock or wait.
- Lease renewal: a warning with Renew when a lock you hold is about to expire, Renew on files in Locked by You, and Renew
  All My Locks.
- Files edited on an older revision: locking one offers Keep Mine, Take Theirs (revealing the set-aside copy) or Later, and
  such files show "needs resolve" until one side is kept.
- Open File and Open Repository in the web app, and Show Lock Holder.
- Needs pyn CLI 0.3.3 or later, checked at start with a message saying what to update.

# Changelog

## Unreleased

Ordinary teamwork on one branch no longer needs a terminal.

New:

- **Pull** in the Source Control menu and the command palette. It merges what a teammate pushed with your commits, and stops
  first, saying why, when a local edit or an unsaved editor is in its way, when changes are staged, or on a detached HEAD.
  It is hidden with no server and with a CLI that has no `pull`.
- **Sync with commits on both sides** pulls, then pushes. A conflict stops it: the files are in Merge Changes, and the message
  says to resolve them, commit, and Sync again. Nothing is pushed after a merge you have not seen conflict-free.
- **A refused push** offers Pull and Push, or Pull alone, instead of only the CLI's hint.
- **Committing a merge** with an empty message uses the one the CLI writes.
- **Abort Merge** gives a pull in progress up, after asking, and refuses while a file the merge brought in cleanly has been edited,
  staged again or has unsaved changes: it names the files, so no work is lost.

Safer:

- **Stage All** asks before it stages a file that still has conflict markers, as Stage does.
- **Pull, Update and Sync** stop when a file here that pyn does not track is also on the server with other content (they skipped
  it silently, and the next push replaced the teammate's file). The message names the files and says to rename, move or delete
  the local one. Stage and Stage All ask before adding such a file.
- **Commit** stops while files are in Merge Changes and names them, instead of saying there is nothing to commit. The messages
  that tell what to do after a conflict now say to stage the resolved files.

## 0.2.0

Branches, unpublished commits and repositories with no server now work the way you would expect, and several ways to lose an
edit are closed. Updating is recommended for everyone.

Your work is safer:

- Check Out This Version, Discard, Unlock, Accept Current or Incoming and checking out a commit look at your files again
  before they act, and count an editor with unsaved changes as an edit. Before, an edit made a moment earlier could be
  overwritten without a question.
- Commit sees files you staged in a terminal. Before, it could offer, or with `pyn.smartCommit` make, a commit of everything.
- Push and Sync no longer act on an earlier state when you run them during a refresh.
- Publish Branch, Push, Sync, Commit and Check Out act on the branch you saw when you clicked. If a terminal switched to
  another one meanwhile, you are asked first.
- Accept Current and Accept Incoming ask before they replace a file you merged by hand. Accept All always asks.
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
- A server that stops answering is reported, and nothing hangs without a word. Work on very large files takes the time it
  needs.
- PYN stays in Source Control when the server cannot be reached or you are signed out, and comes back by itself, with no
  reload.
- Staging or unstaging `tex[1].txt` no longer also stages `tex1.txt`: file names are never read as patterns.
- With several files selected, the buttons and menu entries act on all of them, each in its own repository.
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

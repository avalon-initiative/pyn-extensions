# Changelog

## Unreleased

- Check Out This Version, Check Out a commit, Unlock, Discard and Accept Current/Incoming read the repository again before they
  decide, so an edit made a moment before (in a terminal, or an editor with unsaved changes) is asked about and not
  overwritten. Commit reads what is staged again, so files staged in a terminal are the only ones committed. When the
  refresh fails, the command stops with the error.
- The README's sign-in steps work: `pyn config set --global server <url>`, `pyn login <user>`, `pyn clone <owner>/<name>`.
- Initialize Repository checks that the CLI works with no server before it creates anything, and a repository with no server
  that an older CLI cannot open says pyn CLI 0.4.8 is needed.
- A commit's description, an author's name or a path can no longer load an image or show a link in a hover: the text is
  shown as plain text, line breaks kept.
- A commit message or file name that starts with `-` is no longer read as an option, and a branch name cannot start with `-`.
- Publish Branch is offered only when the branch has a commit to publish; pyn CLI 0.4.7 refuses an empty branch.
- A server that does not answer a refresh within 30 seconds is reported by name, and the next refresh tries again. Commit,
  push and pull have no time limit.
- Stage All and Unstage All on an empty group act on the repository the group belongs to, not on another one in the window.
- Text with accents or symbols is no longer garbled when it arrives split across two reads of the CLI's output.
- A file that only the server has (pushed by someone else) shows under Incoming Changes, not as an added file under Changes.
- A background refresh that fails writes the error to the pyn output channel.
- A repository with no server opens with no error: changes, staging, commits, branches, the timeline, History and the diff
  against the last commit all work, before the first commit too. The CLI says there is no server (`no_server`), and the
  Locks view, lock, unlock, renew, push, pull, sync, publish, incoming and outgoing changes, "open in web", the lock prompt
  and the lock and sync parts of the status bar stay hidden, with no lock watcher running. Exclusive files show their mode,
  with "locks start with a server", and Commit with `pyn.pushAfterCommit` just commits. Connecting a server later
  (`pyn config set server`, `pyn config set repo`) is picked up on the next refresh, without a reload. Needs pyn CLI 0.4.8
  or later; an older one is told so.
- Source Control offers Initialize Repository (`pyn init`) in a folder with no repository, except one that is already a Git
  repository; the command is always in the palette.
- A branch with no upstream shows Publish Branch in the status bar and the Source Control title, and publishes it with
  `pyn push --set-upstream origin <branch>`. Push, Sync and commit with `pyn.pushAfterCommit` on such a branch ask once, then
  do the same.
- Files in commits that are not pushed yet stay visible in an Outgoing Changes group, with Push (or Publish Branch) as its
  action. An exclusive file diffs against its published revision. In the Locks view a held lock on such a file says
  "committed, not pushed" and has Push inline.
- A detached HEAD shows its short hash in the status bar and the History view from the CLI's `head`, so it survives a reload
  and a checkout made from the command line. A CLI without `head` keeps the old behaviour.
- History and the Timeline mark a commit that has a description with `…`, and the hover shows it. Needs pyn CLI 0.4.8 or later.
- A command run while a refresh is under way waits for fresh state, so Push and Sync no longer act on the previous branch.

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

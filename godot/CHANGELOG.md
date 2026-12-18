# Changelog

## 0.1.0

First release. PYN for Godot shows who holds which exclusive file and lets you lock and unlock from inside the editor,
so art, scenes and audio that cannot be merged stay with one person at a time.

- A **Locks** dock lists every lock on the repository: who holds it, which file, and when the lease ends.
- **pyn: Lock** and **pyn: Unlock** in the FileSystem dock's right-click menu, for one file or a selection. A file someone
  else holds shows who and until when; shared files get no entry.
- The lock state updates live, so the dock and menu follow a lock taken or released elsewhere without pressing Refresh.
- The first edit of an exclusive file you do not hold asks you to lock it. A save without the lock is held back and a
  safety copy of your work is kept.
- The add-on runs the PYN CLI (the `pyn/cli_path` editor setting, or `pyn` on the `PATH`) and loads
  without errors or warnings when it is missing.
- Needs Godot 4.4 or later. Tested on 4.4 and 4.8.

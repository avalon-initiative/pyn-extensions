# Changelog

## 0.1.0

First release. PYN for Godot shows who holds which exclusive file and warns you before you work on one you do not hold, so
art, scenes and audio that cannot be merged stay with one person at a time.

- A **Locks** dock lists every lock on the repository: who holds it, which file, and when the lease ends. It updates live and
  keeps the last known state, marked out of date, when the state cannot be read.
- A bar in the 2D and 3D editor says when the open scene is exclusive and not yours, with a **Lock** button when nobody holds it.
- Notifications at the first edit and at the save of an exclusive scene, resource or script you do not hold. Saving is never
  held back or redirected.
- **pyn: Lock** and **pyn: Unlock** in the FileSystem dock's right-click menu, for one file or a selection. Unlocking a file
  with unsaved changes asks first.
- Locking a scene with unsaved changes while the server has a newer version does not lock and says to save first. A lock that
  changes a file under an open scene reloads it, or asks when it has unsaved changes.
- **Keep Mine**, **Take Theirs** (your copy is saved as `<file>.mine`) or **Later** when a lock finds your file older than
  the server's.
- Closing the editor or disabling the add-on never waits for the pyn CLI.
- Runs the pyn CLI (the `pyn/cli_path` editor setting, or `pyn` on the `PATH`) and loads without errors or warnings when it
  is missing.
- Needs Godot 4.4 or later. Tested on 4.4 and 4.8. Not covered: `project.godot`, `.import`, `.csproj`, files Godot rewrites
  on rename or move, and shader edits at the first edit.

# pyn for Godot

Locks for the files that cannot be merged (art, audio, models, scenes), inside the Godot editor: who holds what, lock and
unlock from the editor, and a warning before you work on a file you do not hold.

## Install

1. Download `pyn-godot-<version>.zip` from the [releases page](https://github.com/avalon-initiative/pyn-extensions/releases)
   (tags `godot-v<version>`).
2. Unpack it into your project, so that `addons/pyn/` exists.
3. Enable **pyn** under Project, Project Settings, Plugins.
4. Install the [pyn CLI](https://github.com/avalon-initiative/pyn/releases) and sign in once with `pyn login`. If `pyn` is not
   on your `PATH`, set `pyn/cli_path` in Editor Settings.

Needs Godot 4.6 or later (tested on 4.6 and 4.8) and a project inside a pyn repository. Outside a pyn workspace the add-on
runs nothing.

## What it does

- **Locks dock** (upper left, next to Scene and Import): every lock in the repository, who holds it and when it ends, also for
  files outside the project when the project is a subfolder. It follows `pyn locks --watch`, so a lock taken or released
  elsewhere shows within a moment. When the state cannot be read it keeps the last one and says it is out of date.
- **A bar in the 2D and 3D editor** while the open scene is exclusive and not yours: "exclusive, not locked by you" with a
  **Lock** button, or who holds it and until when.
- **Notifications** at the first edit and at the save of an exclusive scene, resource or script you do not hold: lock it, or
  it cannot be pushed. Once per file and holder.
- **pyn: Lock** and **pyn: Unlock** in the FileSystem dock's right-click menu, for one file or a selection. Unlocking a file
  with unsaved changes asks first.

The add-on reads, warns, locks and unlocks. It never saves, reloads or closes anything, and locking never changes a file's
content. Saving always works, with or without the lock; the server refuses to push an exclusive file you have not locked.

## When the server has a newer version

Such a file is not locked, because the editor may still show the old version and would save it over the new one. The
notification says what to do:

- You did not change it: run `pyn update`, switch back to Godot and let it reload the file, then lock it.
- You changed it: save it, then run `pyn lock --keep-mine <file>` (your version goes on top of theirs) or
  `pyn lock --take-theirs <file>` (theirs, with yours kept as `<file>.mine`) in the project folder.

If Godot asks whether to reload files that changed on disk, reload them: with "Ignore external changes" the next save puts
the old version over the new one.

## What is not covered

- Files Godot writes by itself: `project.godot`, `.import`, `.csproj` and the files it rewrites when you rename or move a
  file. Keep those out of the exclusive paths.
- Shaders and other text files, and edits made by a tool script outside the editor's undo history, are not noticed at the
  first edit. A resource that Godot saves together with a scene gets the notification at the first edit only.
- The add-on ends the pyn CLI when the editor closes or the add-on is disabled. After a crash of the editor, or when
  `pyn/cli_path` is a script that starts the CLI as another process, `pyn locks --watch` stays idle until the next lock change
  in the repository and then ends.

## Develop

| File | What it is |
| --- | --- |
| `addons/pyn/pyn_client.gd` | runs the CLI over pipes that never block, and reads its JSON; no UI |
| `addons/pyn/lock_service.gd` | the one store of lock state, and the one place that locks and unlocks |
| `addons/pyn/lock_watch.gd` | runs `pyn locks --watch --json` on a thread |
| `addons/pyn/rules.gd` | what the add-on decides and says, as static functions with tests |
| `addons/pyn/edit_watch.gd` | notices edits and saves, and which files have unsaved edits; only reads |
| `addons/pyn/notifier.gd` | the first-edit and save notifications |
| `addons/pyn/lock_bar.gd` | the bar in the 2D and 3D editor |
| `addons/pyn/lock_dock.gd`, `lock_menu.gd` | the dock and the FileSystem right-click entries |
| `addons/pyn/plugin.gd` | adds all of it to the editor |

From the repository root:

```bash
make dev                              # local pyn server and sample project
make godot GODOT=/path/to/godot       # opens the sample project with the add-on
python3 scripts/devserver.py run bob unlock art/enemy.png   # change a lock from a terminal; the dock follows
make check-godot GODOT=/path/to/godot         # unit tests, no server needed
make check-godot-live GODOT=/path/to/godot    # against the dev server
make check-godot-package GODOT=/path/to/godot # the release zip loads with no errors
```

Behaviour to follow: the [specification](../shared/specifications/behaviour.md).

## Releases

- Version and changelog: this directory only (`CHANGELOG.md`).
- Release tag: `godot-v<version>`; the zip is attached to the release page.
- Published to: the Godot Asset Store, by hand from the release page.
- Supported pyn versions: see [compatibility](../docs/compatibility.md).

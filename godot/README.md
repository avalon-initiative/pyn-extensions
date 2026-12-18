# pyn for Godot

Locks for the files that cannot be merged (art, audio, models, scenes), inside the Godot editor.

**Status: early.** The add-on adds a **Locks** dock that lists who holds what, **Lock** and **Unlock** in the FileSystem dock's
right-click menu, and a guard that keeps you from writing an exclusive file someone else could hold. There is no release. Help is welcome: see [#4](https://github.com/avalon-initiative/pyn-extensions/issues/4).

## Try it

Needs Godot 4.4 or later. From the repository root:

```bash
make dev                              # local pyn server and sample project
make godot GODOT=/path/to/godot       # opens the sample project with the add-on
```

The Locks dock (lower left) shows `art/enemy.png` held by bob. Change it from a terminal and the dock follows within a
moment, with no Refresh:

```bash
python3 scripts/devserver.py run bob unlock art/enemy.png
```

Right-click files in the FileSystem dock (one or several): free exclusive files offer **pyn: Lock**, your own locks
**pyn: Unlock**, and a file someone else holds shows **pyn: locked by <name>** (it explains when the lease ends; there is no
forced unlock). Shared files get nothing. A refused lock shows a notification; a success is quiet and the dock refreshes. If a
file changed on the server since your copy, the add-on only says so for now; choose a side with `pyn lock --keep-mine` or
`--take-theirs` in a terminal. The menu needs Godot 4.4 or later.

The add-on follows `pyn locks --watch --json` in the background, restarts it when it ends, and stops it when the plugin is
disabled or the editor closes. When the watch cannot run (older server, no connection) it reads again when the editor window
gets focus. Outside a pyn workspace the add-on runs nothing.

## Looking, editing and saving

Godot saves through a temporary file and a rename, so it replaces a read-only file without a word. The read-only bit of an
exclusive file protects nothing inside the editor, and the add-on does the guarding:

- **Look freely.** Opening an exclusive scene, resource or script asks nothing.
- **The first edit asks once.** If nobody holds the file: **Lock and Keep Editing**, **Undo My Change** or **Not Now**. If someone
  else holds it, it says who and until when, with **Undo My Change** or **Keep Looking**. The question comes again only when the
  file's state changes. Locking keeps the edit open in the editor. A lock answer that needs a side chosen (`needs_resolve`) is
  only explained for now.
- **A save of a file you do not hold is held.** Nothing is written; the scene stays marked as unsaved and one dialog offers
  **Lock and Save**. Save on run, saving on focus loss and Save All go through the same path and ask once, not once per file.
- **Nothing is lost.** A held save also writes a copy to `.godot/pyn/held/` (keep `.godot/` in `.pyn/ignore`), because Godot
  believes the save worked and lets you close the editor. The next start offers to open or delete the copies; a copy goes when
  the real file is saved.
- Unlocking a file with unsaved changes asks first.
- When in doubt the add-on stays out of the way: no workspace, state not read yet, a new file, or a file that became writable
  since the last read all save as usual.

Scenes, `.tres` and `.res` resources and scripts (through the script editor) are covered. Not covered, because Godot writes
them without a hook: `project.godot`, `.import` and `.csproj`; keep those out of the exclusive paths.
Shader files are held on save but not noticed at the first edit. Godot 4.4 to 4.8 are supported; on 4.6 and later the dock
is an `EditorDock`.

In a pyn project of your own, copy `addons/pyn/` into its `addons/` folder, enable **pyn** under Project Settings, Plugins,
and sign in once with `pyn login`. If `pyn` is not on your `PATH`, set `pyn/cli_path` in Editor Settings.

## Develop

| File | What it is |
| --- | --- |
| `addons/pyn/pyn_client.gd` | runs the CLI and reads its JSON; no UI |
| `addons/pyn/lock_dock.gd` | the dock; shows what the lock service holds |
| `addons/pyn/lock_service.gd` | the one store of lock state (dock, menu and guard read it): reads, lock and unlock actions and the watch; no UI |
| `addons/pyn/lock_watch.gd` | runs `pyn locks --watch --json` on threads |
| `addons/pyn/lock_menu.gd` | the FileSystem dock's right-click entries |
| `addons/pyn/guard.gd` | the first-edit question, the held save and the copies |
| `addons/pyn/guard_rules.gd` | what the guard decides, as static functions with tests |
| `addons/pyn/held_saver.gd` | the `ResourceFormatSaver` that holds a save |
| `addons/pyn/dialogs.gd` | the small question dialogs |
| `addons/pyn/plugin.gd` | adds the dock and menu to the editor |

The sample project links to `addons/pyn/` here, so edit these files and reload the plugin to see a change (on Windows
without symlink rights it is a copy: run `make godot` again).

```bash
make check-godot GODOT=/path/to/godot         # unit tests, no server needed
make check-godot-live GODOT=/path/to/godot    # the service and dock against the dev server, watch included
```

Behaviour to follow: the [specification](../shared/specifications/behaviour.md).

## Releases

- Version and changelog: this directory only (`CHANGELOG.md` once the first release is cut).
- Release tag: `godot-v<version>`.
- Published to: the Godot Asset Library (first publish is a separate go).
- Supported pyn versions: see [compatibility](../docs/compatibility.md).

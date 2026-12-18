# PYN for Godot

Locks for the files that cannot be merged (art, audio, models, scenes), inside the Godot editor.

- A **Locks** dock with every lock in the repository, kept up to date live.
- A bar in the 2D and 3D editor while the open scene is exclusive and not yours, with a **Lock** button.
- Notifications at the first edit and at the save of an exclusive file you do not hold.
- **pyn: Lock** and **pyn: Unlock** in the FileSystem dock's right-click menu.

A file the server has a newer version of is not locked; the message says how to update it first. The add-on never saves,
reloads or closes anything in the editor, and locking never changes a file's content. Not covered: `project.godot`, `.import`
and `.csproj`, files Godot rewrites on rename or move, and the first edit of a shader.

## Install

1. Copy this `pyn` folder into your project's `addons/` folder (the Asset Store does this for you).
2. Enable **pyn** under Project, Project Settings, Plugins.
3. Install the [PYN CLI](https://github.com/avalon-initiative/pyn/releases) and sign in once with `pyn login`. If `pyn` is
   not on your `PATH`, set `pyn/cli_path` in Editor Settings.

Needs Godot 4.6 or later and a project that is a PYN repository. Outside one the add-on runs nothing.

Source, issues and docs: https://github.com/avalon-initiative/pyn-extensions. Licensed under Apache-2.0 (see `LICENSE`).

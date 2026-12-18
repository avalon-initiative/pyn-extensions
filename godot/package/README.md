# PYN for Godot

Locks for the files that cannot be merged (art, audio, models, scenes), inside the Godot editor. It adds a **Locks** dock
and **Lock** and **Unlock** to the FileSystem dock's right-click menu.

## Install

1. Copy this `pyn` folder into your project's `addons/` folder (the Asset Library does this for you).
2. Enable **pyn** under Project, Project Settings, Plugins.
3. Install the [PYN CLI](https://github.com/avalon-initiative/pyn/releases) and sign in once with `pyn login`. If `pyn` is
   not on your `PATH`, set `pyn/cli_path` in Editor Settings.

Needs Godot 4.4 or later and a project that is a PYN repository.

Source, issues and docs: https://github.com/avalon-initiative/pyn-extensions. Licensed under Apache-2.0 (see `LICENSE`).

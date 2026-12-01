# Compatibility

Each extension declares the oldest pyn CLI and server it supports, and the editor or engine versions it targets. pyn's server
and CLI release on their own cycle; an extension never requires a matching version, only a minimum.

| Extension | Editor or engine | Oldest pyn CLI | Oldest pyn server |
| --- | --- | --- | --- |
| VS Code | 1.90 and later (Timeline: 1.145) | the next pyn release (newer than 0.3.1) | 0.3.1 |
| Godot | 4.x | to be set at first release | to be set at first release |
| Unreal Engine | 5.x | to be set at first release | to be set at first release |
| Unity | 2022.3 and later | to be set at first release | to be set at first release |
| Blender | 4.2 and later | to be set at first release | to be set at first release |

An extension checks the CLI version at start and explains what to upgrade when it is too old (the VS Code extension reads
`pyn --version` and stops with a message naming the minimum). A feature that needs a newer CLI than the extension's minimum
is hidden when the CLI refuses its command.

# Compatibility

Each extension declares the oldest pyn CLI and server it supports, and the editor or engine versions it targets. pyn's server
and CLI release on their own cycle; an extension never requires a matching version, only a minimum.

| Extension | Editor or engine | Oldest pyn CLI | Oldest pyn server |
| --- | --- | --- | --- |
| VS Code | 1.90 and later | to be set at first release | to be set at first release |
| Godot | 4.x | to be set at first release | to be set at first release |
| Unreal Engine | 5.x | to be set at first release | to be set at first release |
| Unity | 2022.3 and later | to be set at first release | to be set at first release |
| Blender | 4.2 and later | to be set at first release | to be set at first release |

An extension checks the CLI version at start and explains what to upgrade when it is too old.

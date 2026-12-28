# pyn-extensions

Editor, engine and content-tool integrations for [pyn](https://github.com/avalon-initiative/pyn): exclusive paths, locks and status
where people work. Every extension is a client of the pyn CLI and API; the server stays the only authority for locks and policy.

pyn's documentation, including locks, exclusive paths and the `--json` output extensions read: [docs.pynlab.cloud](https://docs.pynlab.cloud).

One repository, one release cycle per extension: each directory has its own version, changelog, tags, CI and publish channel, and
can be maintained and released alone.

| Extension | Directory | Release tag | Channel | Status |
| --- | --- | --- | --- | --- |
| VS Code | [`vscode/`](vscode/) | `vscode-v<version>` | Visual Studio Marketplace, `.vsix` on a GitHub release | released |
| Godot | [`godot/`](godot/) | `godot-v<version>` | Godot Asset Store | locks, with edits held until you hold one; help wanted |
| Unreal Engine | [`unreal/`](unreal/) | `unreal-v<version>` | Fab | planned |
| Unity | [`unity/`](unity/) | `unity-v<version>` | Unity package registry | planned |
| Blender | [`blender/`](blender/) | `blender-v<version>` | Blender Extensions | planned |

- [`CONTRIBUTING.md`](CONTRIBUTING.md): build or improve an extension. Start here.
- [`docs/new-extension.md`](docs/new-extension.md): add an editor or engine that is not listed.
- [`shared/`](shared/): specifications, schemas and documentation every extension uses.
- [`docs/extension-development.md`](docs/extension-development.md): layout, versions, tags and releases.
- [`docs/integration-guidelines.md`](docs/integration-guidelines.md): how an extension talks to pyn and behaves for users.
- [`docs/compatibility.md`](docs/compatibility.md): which pyn versions each extension supports.

## Contributing

Not sure where to start? The [PYN Contributor Board](https://github.com/orgs/avalon-initiative/projects/4) lists the open work across all public PYN
repositories. Begin with its [good first issues](https://github.com/orgs/avalon-initiative/projects/4/views/1), and comment `/claim` to reserve an issue in its Ready column (`status: ready`); only those can be claimed.
Ask questions in [Discussions](https://github.com/orgs/avalon-initiative/discussions) or on [Discord](https://discord.gg/FFDsFw9F4g).

## License

Apache-2.0. See [LICENSE](LICENSE).

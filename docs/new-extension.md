# Adding an editor or engine

pyn can have an extension for any editor, engine or content tool that can run a program and read its output. If yours is
not listed in the [README](../README.md), add it here.

## Before you start

Open a feature request naming the tool, what its extension API allows and where it is published, and say whether you plan
to build it. That avoids two people starting the same one.

## Checklist for the first pull request

- [ ] A top-level directory named after the tool, in lowercase.
- [ ] `README.md` copied from [`template/README.md`](../template/README.md) and filled in.
- [ ] The tool's own manifest, with version `0.0.0`.
- [ ] The manifest added to `MANIFESTS` in `scripts/check-manifests.py` (`make check` runs it).
- [ ] A row in the [README](../README.md) table and one in [compatibility](compatibility.md).
- [ ] When there are tests: a `make check-<directory>` target, and a step in `.github/workflows/ci.yml` that runs only when the
      directory or `shared/` changes.

The first pull request can be only the directory, README and manifest. Layout, versions and release tags are in
[extension development](extension-development.md).

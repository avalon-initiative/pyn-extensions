"""Check every extension's manifest parses and carries a semantic version."""
import configparser, json, re, sys, tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEMVER = re.compile(r"^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$")


def godot(p):
    c = configparser.ConfigParser()
    c.read(p)
    return c["plugin"]["version"].strip('"')


MANIFESTS = {
    "vscode": ("vscode/package.json", lambda p: json.loads(p.read_text())["version"]),
    "godot": ("godot/addons/pyn/plugin.cfg", godot),
    "unreal": ("unreal/Pyn.uplugin", lambda p: json.loads(p.read_text())["VersionName"]),
    "unity": ("unity/package.json", lambda p: json.loads(p.read_text())["version"]),
    "blender": ("blender/pyn/blender_manifest.toml", lambda p: tomllib.loads(p.read_text())["version"]),
}

failed = False
for name, (rel, read) in MANIFESTS.items():
    path = ROOT / rel
    try:
        version = read(path)
    except Exception as e:
        print(f"{name}: {rel}: {e}")
        failed = True
        continue
    if not SEMVER.match(version):
        print(f"{name}: {rel}: version {version!r} is not semantic")
        failed = True
    if not (ROOT / name / "README.md").is_file():
        print(f"{name}: README.md missing")
        failed = True
    print(f"{name:8} {version:12} {rel}")

sys.exit(1 if failed else 0)

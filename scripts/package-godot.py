"""Build dist/pyn-godot-<version>.zip: addons/pyn/ plus LICENSE and README, in fixed order with fixed timestamps."""
import configparser, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADDON = ROOT / "godot" / "addons" / "pyn"
STAMP = (2000, 1, 1, 0, 0, 0)

cfg = configparser.ConfigParser()
cfg.read(ADDON / "plugin.cfg")
version = cfg["plugin"]["version"].strip('"')

files = {}
for p in sorted(ADDON.rglob("*")):
    if p.is_symlink():
        sys.exit(f"{p}: symbolic links are not packaged")
    if p.is_file():
        files["addons/pyn/" + p.relative_to(ADDON).as_posix()] = p
files["addons/pyn/LICENSE"] = ROOT / "LICENSE"
files["addons/pyn/README.md"] = ROOT / "godot" / "package" / "README.md"

out = ROOT / "dist" / f"pyn-godot-{version}.zip"
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, "w") as z:
    for name in sorted(files):
        info = zipfile.ZipInfo(name, STAMP)
        info.external_attr = 0o100644 << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, files[name].read_bytes(), compresslevel=9)
print(out)

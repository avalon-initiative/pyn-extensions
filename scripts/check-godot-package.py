"""Unpack a Godot package into an empty project, enable the add-on and open the editor headless.

Any ERROR, WARNING or script error line fails. Usage: check-godot-package.py <godot> <zip>
"""
import os, re, shutil, subprocess, sys, tempfile, zipfile
from pathlib import Path

PROJECT = """config_version=5

[application]

config/name="package check"

[editor_plugins]

enabled=PackedStringArray("res://addons/pyn/plugin.cfg")
"""
BAD = re.compile(r"ERROR|WARNING|SCRIPT ERROR|Parse Error")


def main(godot, package):
    godot = shutil.which(godot) or godot
    path = "/usr/bin:/bin"
    if shutil.which("pyn", path=path):
        sys.exit("pyn is on the PATH; cannot check without it")
    with tempfile.TemporaryDirectory() as tmp:
        project, home = Path(tmp, "project"), Path(tmp, "home")
        project.mkdir()
        home.mkdir()
        with zipfile.ZipFile(package) as z:
            z.extractall(project)
        (project / "project.godot").write_text(PROJECT)
        env = {
            "PATH": path,
            "HOME": str(home),
            "XDG_CONFIG_HOME": str(home / ".config"),
            "XDG_DATA_HOME": str(home / ".local/share"),
            "XDG_CACHE_HOME": str(home / ".cache"),
        }
        log = []
        for args in (["--import"], ["--quit-after", "60"]):
            r = subprocess.run(
                [godot, "--headless", "--editor", "--path", str(project), *args],
                env=env, capture_output=True, text=True, timeout=300,
            )
            log += (r.stdout + r.stderr).splitlines()
            if r.returncode != 0:
                print("\n".join(log))
                sys.exit(f"godot {' '.join(args)} exited {r.returncode}")
    bad = [line for line in log if BAD.search(line)]
    if bad:
        print("\n".join(bad))
        sys.exit("godot printed errors or warnings with the package enabled")
    print(f"package ok: {Path(package).name}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])

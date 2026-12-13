"""Check the example documents, and with --live the output of the dev server's CLI, against shared/schemas."""
import json, subprocess, sys
from pathlib import Path

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parent.parent
SCHEMAS = {p.name.split(".")[0]: json.loads(p.read_text()) for p in (ROOT / "shared/schemas").glob("*.schema.json")}
REGISTRY = Registry().with_resources((s["$id"], Resource.from_contents(s)) for s in SCHEMAS.values())

failed = False


def check(label, schema, document):
    global failed
    errors = list(Draft202012Validator(SCHEMAS[schema], registry=REGISTRY).iter_errors(document))
    for e in errors:
        print(f"{label}: {'/'.join(map(str, e.absolute_path))}: {e.message}")
    print(f"{'FAIL' if errors else 'ok':4} {label}")
    failed = failed or bool(errors)


def live(schema, user, *args, code=0):
    command = [sys.executable, str(ROOT / "scripts/devserver.py"), "run", user, *args, "--json"]
    done = subprocess.run(command, capture_output=True, text=True)
    label = f"{user}: pyn {' '.join(args)}"
    if done.returncode != code:
        sys.exit(f"{label} exited {done.returncode}, expected {code}:\n{done.stdout}{done.stderr}")
    check(label, schema, json.loads(done.stdout))


# An example is named <schema>.<case>.json
for path in sorted((ROOT / "shared/schemas/examples").glob("*.json")):
    check(path.name, path.name.split(".")[0], json.loads(path.read_text()))

if "--live" in sys.argv:
    live("locks", "alice", "locks")
    live("files", "alice", "files")
    live("error", "alice", "lock", "art/enemy.png", code=128)
    live("lock", "alice", "lock", "art/hero.png")
    live("status", "alice", "status")
    live("unlock", "alice", "unlock", "art/hero.png")
    live("error", "alice", "lock", "README.md", code=128)

sys.exit(1 if failed else 0)

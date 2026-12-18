"""Disposable pyn server and sample project for extension development: up, down, env, run, godot."""
import argparse, hashlib, io, json, os, platform, secrets, shutil, signal, struct, subprocess, sys
import tarfile, time, urllib.request, zipfile, zlib
from pathlib import Path

# Outside any git checkout: inside one, pyn acts on that repository and its remote
DEV = Path(os.environ.get("PYN_DEV_DIR") or Path.home() / ".pyn-extensions-dev").resolve()
VERSION = os.environ.get("PYN_VERSION", "0.4.3")
PORT = int(os.environ.get("PYN_DEV_PORT", "7878"))
URL = f"http://127.0.0.1:{PORT}"
RELEASES = f"https://github.com/avalon-initiative/pyn/releases/download/v{VERSION}"
IMAGE = f"ghcr.io/avalon-initiative/pyn-core:v{VERSION}"
CONTAINER = f"pyn-extensions-dev-{PORT}"
# A throwaway password for accounts on a loopback-only, in-memory server
PASSWORD = "pyn-dev-password"
WINDOWS = os.name == "nt"
EXE = ".exe" if WINDOWS else ""

TARGETS = {
    ("Linux", "x86_64"): "linux-x86_64",
    ("Linux", "aarch64"): "linux-arm64",
    ("Darwin", "arm64"): "macos-arm64",
    ("Windows", "AMD64"): "windows-x86_64",
}

POLICY = """\
[meta]
default = "shared"

[exclusive]
paths = [".pyn/pyn.toml", "**/*.png", "**/*.ogg", "**/*.glb", "levels/"]
"""

PROJECT = """\
config_version=5

[application]

config/name="pyn sample"

[editor_plugins]

enabled=PackedStringArray("res://addons/pyn/plugin.cfg")
"""


def die(message):
    sys.exit(f"devserver: {message}")


def target():
    key = (platform.system(), platform.machine())
    return TARGETS.get(key) or die(f"pyn releases no CLI for {key[0]} {key[1]}")


def refuse_git_checkout():
    for folder in (DEV, *DEV.parents):
        if (folder / ".git").exists():
            die(f"{DEV} is inside the git checkout {folder}; set PYN_DEV_DIR to a folder outside it")


def fetch(url):
    with urllib.request.urlopen(url, timeout=120) as response:
        return response.read()


def binary(kind):
    """Downloads a release binary once, checked against the published SHA256SUMS."""
    name = f"pyn-{kind}-v{VERSION}-{target()}"
    program = "pyn" if kind == "cli" else "pyn-server"
    path = DEV / "bin" / name / (program + EXE)
    if path.is_file():
        return path
    archive = name + (".zip" if WINDOWS else ".tar.gz")
    print(f"devserver: downloading {archive}")
    data = fetch(f"{RELEASES}/{archive}")
    sums = dict(line.split()[::-1] for line in fetch(f"{RELEASES}/SHA256SUMS").decode().splitlines() if line)
    if sums.get(archive) != hashlib.sha256(data).hexdigest():
        die(f"{archive} does not match its published checksum")
    (DEV / "bin").mkdir(parents=True, exist_ok=True)
    if WINDOWS:
        zipfile.ZipFile(io.BytesIO(data)).extractall(DEV / "bin")
    else:
        with tarfile.open(fileobj=io.BytesIO(data)) as tar:
            tar.extractall(DEV / "bin", filter="data")
    return path if path.is_file() else die(f"{archive} holds no {program}")


def workspace(user):
    return DEV / ("workspace" if user == "alice" else f"workspace-{user}")


def user_env(user):
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYN_")}
    home = str(DEV / "users" / user)
    # Its own home keeps the dev users away from your pyn sign-in and git credentials
    env |= {"PYN_CONFIG_DIR": home, "HOME": home, "USERPROFILE": home}
    return env


def pyn(user, *args, cwd=None, stdin=None):
    command = [str(binary("cli")), *args]
    done = subprocess.run(command, cwd=cwd or DEV, env=user_env(user), input=stdin,
                          capture_output=True, text=True)
    if done.returncode:
        die(f"pyn {' '.join(args)} as {user} failed:\n{done.stdout}{done.stderr}")
    return done.stdout


def healthy():
    try:
        fetch(f"{URL}/healthz")
        return True
    except OSError:
        return False


def start_server(token, docker):
    env = {"PYN_SETUP_TOKEN": token}
    if docker:
        command = ["docker", "run", "--detach", "--rm", "--name", CONTAINER,
                   "--publish", f"127.0.0.1:{PORT}:7878", "--env", "PYN_ADDR=0.0.0.0:7878",
                   "--env", f"PYN_SETUP_TOKEN={token}", IMAGE]
        subprocess.run(command, check=True, stdout=subprocess.DEVNULL)
        (DEV / "server.docker").write_text(CONTAINER)
    else:
        # No database or data directory, so everything is held in memory
        env |= {"PYN_ADDR": f"127.0.0.1:{PORT}", "PATH": os.environ.get("PATH", ""), "HOME": str(DEV)}
        with open(DEV / "server.log", "w") as log:
            server = subprocess.Popen([str(binary("server"))], env=env, cwd=DEV, stdout=log,
                                      stderr=subprocess.STDOUT, start_new_session=True)
        (DEV / "server.pid").write_text(str(server.pid))
    for _ in range(60):
        if healthy():
            return
        time.sleep(1)
    die("the server did not answer; see .dev/server.log or docker logs")


def setup(token):
    body = {"token": token, "username": "alice", "password": PASSWORD,
            "registration": "open", "public_url": URL}
    request = urllib.request.Request(f"{URL}/v1/setup", json.dumps(body).encode(),
                                     {"Content-Type": "application/json"})
    urllib.request.urlopen(request, timeout=30).close()


def png(rgb, size=64):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = b"".join(b"\x00" + bytes(rgb) * size for _ in range(size))
    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content if isinstance(content, bytes) else content.encode())


def seed():
    """alice and bob share alice/sample; bob ends up holding the lock on art/enemy.png."""
    for user in ("alice", "bob"):
        (DEV / "users" / user).mkdir(parents=True, exist_ok=True)
        pyn(user, "config", "set", "--global", "server", URL)
    pyn("bob", "register", "bob", "--password-stdin", stdin=PASSWORD + "\n")
    for user in ("alice", "bob"):
        pyn(user, "login", user, "--password-stdin", stdin=PASSWORD + "\n")
    write(DEV / "policy.toml", POLICY)
    pyn("alice", "repo", "create", "sample", "--policy", str(DEV / "policy.toml"))
    pyn("alice", "clone", "alice/sample", str(workspace("alice")))

    work = workspace("alice")
    write(work / "project.godot", PROJECT)
    write(work / ".pyn" / "ignore", ".godot/\naddons/pyn\n")
    write(work / "README.md", "# Sample project\n")
    write(work / "scripts" / "player.gd", "extends Node2D\n")
    write(work / "levels" / "arena.tscn", '[gd_scene format=3]\n\n[node name="Arena" type="Node2D"]\n')
    write(work / "art" / "hero.png", png((40, 120, 220)))
    write(work / "art" / "enemy.png", png((200, 60, 60)))
    pyn("alice", "add", ".", cwd=work)
    pyn("alice", "lock", "levels/arena.tscn", "art/hero.png", "art/enemy.png", cwd=work)
    pyn("alice", "commit", "-m", "Sample project", cwd=work)
    pyn("alice", "push", cwd=work)
    pyn("alice", "member", "set", "bob", "writer", cwd=work)
    pyn("bob", "clone", "alice/sample", str(workspace("bob")))
    pyn("bob", "lock", "art/enemy.png", cwd=workspace("bob"))


def install_addon():
    """Links the add-on into the sample project, so edits here show up there. Copies where links are not allowed."""
    source = Path(__file__).resolve().parent.parent / "godot" / "addons" / "pyn"
    link = workspace("alice") / "addons" / "pyn"
    link.parent.mkdir(exist_ok=True)
    if link.is_symlink():
        link.unlink()
    elif link.exists():
        shutil.rmtree(link)
    try:
        link.symlink_to(source, target_is_directory=True)
    except OSError:
        shutil.copytree(source, link)


def godot(args):
    refuse_git_checkout()
    if not (workspace("alice") / ".pyn").is_dir():
        die("no sample workspace; run `up` first")
    editor = os.environ.get("GODOT", "godot")
    if not shutil.which(editor):
        die(f"cannot find '{editor}'; set GODOT to the Godot 4.6 or later executable")
    install_addon()
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYN_")}
    # The dev folder and port stay, so a test can run pyn as bob through this script
    env |= {"PYN_BIN": str(binary("cli")), "PYN_CONFIG_DIR": str(DEV / "users" / "alice"),
            "PYN_DEV_DIR": str(DEV), "PYN_DEV_PORT": str(PORT)}
    options = args or ["--editor"]
    return subprocess.call([editor, "--path", str(workspace("alice")), *options], env=env)


def stop():
    pid = DEV / "server.pid"
    container = DEV / "server.docker"
    if pid.is_file():
        try:
            os.kill(int(pid.read_text()), signal.SIGTERM)
        except (ProcessLookupError, OSError):
            pass
        pid.unlink()
    if container.is_file():
        subprocess.run(["docker", "rm", "--force", container.read_text()], capture_output=True)
        container.unlink()


def clean():
    # Downloads are kept so the next start is quick
    for name in ("users", "workspace", "workspace-bob"):
        path = DEV / name
        if path.exists():
            shutil.rmtree(path, onexc=lambda f, p, _: (os.chmod(p, 0o700), f(p)))


def up(docker):
    refuse_git_checkout()
    stop()
    clean()
    DEV.mkdir(parents=True, exist_ok=True)
    if healthy():
        die(f"something already answers at {URL}; set PYN_DEV_PORT to another port")
    binary("cli")
    token = secrets.token_hex(16)
    try:
        start_server(token, docker)
        setup(token)
        seed()
    except BaseException:
        stop()
        raise
    print(f"""
pyn {VERSION} is running at {URL} (in memory: `down` discards everything)
  users      alice and bob, password {PASSWORD}
  workspace  {workspace('alice')} (signed in as alice)
  locked     art/enemy.png, held by bob

Run pyn as alice or bob:
  python3 scripts/devserver.py run alice locks
  python3 scripts/devserver.py run bob unlock art/enemy.png""")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    start = commands.add_parser("up", help="start a fresh server and seed it")
    start.add_argument("--docker", action="store_true", help="run the server from the release image")
    commands.add_parser("down", help="stop the server and delete its workspace and sign-ins")
    commands.add_parser("env", help="print the CLI path and the sign-in folders of alice (PYN_CONFIG_DIR) and bob")
    commands.add_parser("godot", help="open the sample project in Godot as alice; options replace --editor")
    run = commands.add_parser("run", help="run pyn as a user, in the sample workspace")
    run.add_argument("user", choices=["alice", "bob"])
    run.add_argument("args", nargs=argparse.REMAINDER)
    # Godot's own options are passed through untouched
    if sys.argv[1:2] == ["godot"]:
        sys.exit(godot(sys.argv[2:]))
    args = parser.parse_args()

    if args.command == "up":
        # Releases carry a server binary for Linux only
        up(args.docker or platform.system() != "Linux")
    elif args.command == "down":
        stop()
        clean()
    elif args.command == "env":
        print(f"PYN_BIN={binary('cli')}\nPYN_CONFIG_DIR={DEV / 'users' / 'alice'}\nPYN_BOB_CONFIG_DIR={DEV / 'users' / 'bob'}")
    else:
        refuse_git_checkout()
        work = workspace(args.user)
        if not (work / ".pyn").is_dir():
            die("no sample workspace; run `up` first")
        sys.exit(subprocess.call([str(binary("cli")), *args.args], cwd=work, env=user_env(args.user)))


if __name__ == "__main__":
    main()

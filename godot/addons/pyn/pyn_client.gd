@tool
extends RefCounted
## Runs the pyn CLI and reads its JSON. Calls block, so the editor runs them on a thread; end() stops them all.

const MINIMUM := "0.4.3"
const DOCUMENT_VERSION := 1

const READ_BYTES := 65536
const POLL_MSEC := 10

var cli: String
var _ended := false


func _init(cli_path := "pyn") -> void:
	cli = cli_path


## Makes every running call return and refuses new ones.
func end() -> void:
	_ended = true


## Runs the CLI to its end and returns {code, out}; code is not 0 when it could not run or was ended.
func exec(args: Array) -> Dictionary:
	var lines := PackedStringArray()
	var code := follow(cli, args, func(): return _ended, func(line: String): lines.append(line))
	return {"code": code, "out": "\n".join(lines)}


## Runs a program, gives `each_line` its output and returns its exit code, or -1 when `stopped` answered true.
## The pipes never block: a child of the program may keep them open after the program is gone.
static func follow(program: String, args: Array, stopped: Callable, each_line: Callable) -> int:
	var info := {} if stopped.call() else OS.execute_with_pipe(program, PackedStringArray(args), false)
	if info.is_empty():
		return -1
	var out: FileAccess = info.stdio
	var err: FileAccess = info.stderr
	var rest := PackedByteArray()
	while true:
		# Asked before the read, so the last output is not missed
		var running := OS.is_process_running(info.pid)
		if stopped.call():
			if running:
				OS.kill(info.pid)
			return -1
		var read := out.get_buffer(READ_BYTES)
		# Standard error must be read too, or a full pipe stops the program
		err.get_buffer(READ_BYTES)
		rest.append_array(read)
		var end_of_line := rest.find(10)
		while end_of_line >= 0:
			each_line.call(rest.slice(0, end_of_line).get_string_from_utf8())
			rest = rest.slice(end_of_line + 1)
			end_of_line = rest.find(10)
		if read.is_empty():
			if not running:
				break
			OS.delay_msec(POLL_MSEC)
	if not rest.is_empty():
		each_line.call(rest.get_string_from_utf8())
	return OS.get_process_exit_code(info.pid)


## Version and workspace checks. Nothing else may run until this succeeds.
func check() -> Dictionary:
	var answer := exec(["--version"])
	if answer.code != 0:
		return failure("no_cli", "Cannot run '%s'. Install the pyn CLI or set its path in the editor settings." % cli)
	var version: String = answer.out.strip_edges().trim_prefix("pyn ")
	if not at_least(version, MINIMUM):
		return failure("old_cli", "pyn %s is too old; this add-on needs %s or later." % [version, MINIMUM])
	# In a git repository the CLI would act on git; status --json is refused there
	return run(["status"])


func locks() -> Dictionary:
	return run(["locks"])


func files() -> Dictionary:
	return run(["files"])


func whoami() -> Dictionary:
	return run(["whoami"])


## What differs from the server among these files. Paths are relative to the project folder, where the CLI runs.
func status(paths: Array) -> Dictionary:
	return run(["status"], paths.map(func(path): return ":(literal)" + path))


## With `base` the server refuses (`stale_base`) when it has another revision, and the copy is never brought up to date.
## `base` is 0 for a file with no revision number, which is a shared one: the server refuses to lock it.
func lock(path: String, base: int) -> Dictionary:
	return run(["lock"] + (["--base", str(base)] if base > 0 else []), [path])


func unlock(path: String) -> Dictionary:
	return run(["unlock"], [path])


func run(args: Array, paths := []) -> Dictionary:
	# After "--" a file name that starts with "-" is not read as an option
	var answer := exec(args + ["--json"] + ([] if paths.is_empty() else ["--"] + paths))
	return parse(answer.code, answer.out)


static func failure(code: String, message: String, lock := {}) -> Dictionary:
	return {"ok": false, "code": code, "message": message, "lock": lock}


static func parse(exit_code: int, stdout: String) -> Dictionary:
	if exit_code == 129:
		return failure("not_pyn", "This project is not in a pyn workspace, or the pyn CLI is too old.")
	var json := JSON.new()
	if json.parse(stdout) != OK or not json.data is Dictionary:
		return failure("error", "pyn gave no readable answer (exit %d)." % exit_code)
	var data: Dictionary = json.data
	if int(data.get("version", 0)) > DOCUMENT_VERSION:
		return failure("old_addon", "This add-on is too old for the installed pyn CLI.")
	if data.has("error"):
		return failure(data.error.code, data.error.message, data.error.get("lock", {}))
	if exit_code != 0:
		return failure("error", "pyn failed (exit %d)." % exit_code)
	return {"ok": true, "data": data}


## to_key() -> revision on the server, from `pyn files --json`; 0 for a file with no revision number.
static func revisions(files_doc: Dictionary, prefix: String) -> Dictionary:
	var found := {}
	for entry in files_doc.get("files", []):
		found[to_key(entry.path, prefix)] = number(entry.get("revision"))
	return found


## A shared file has no revision: the CLI says null, or 0 in places.
static func number(revision) -> int:
	return 0 if revision == null else int(revision)


## The files of a `status --json` document whose copy is not the server's newest revision. `on_server` is revisions().
static func outdated(status_doc: Dictionary, on_server: Dictionary, prefix: String) -> Array:
	var found := []
	for entry in status_doc.get("files", []):
		var key := to_key(entry.path, prefix)
		var states: Array = entry.get("states", [])
		var revision := number(entry.get("revision"))
		# A copy pyn does not track is of an unknown version
		if "behind" in states or "untracked" in states or entry.get("staged", "") == "added" \
				or (revision > 0 and revision < on_server.get(key, 0)):
			found.append(key)
	return found


static func at_least(version: String, minimum: String) -> bool:
	var have := version.get_slice("-", 0).split(".")
	var need := minimum.split(".")
	for i in need.size():
		var part := int(have[i]) if i < have.size() else 0
		if part != int(need[i]):
			return part > int(need[i])
	return true


## Whether the project folder is inside a pyn workspace. Reads folders only, never runs anything.
static func in_workspace(project_dir: String) -> bool:
	var folder := project_dir.trim_suffix("/")
	while true:
		if DirAccess.dir_exists_absolute(folder.path_join(".pyn")):
			return true
		var parent := folder.get_base_dir()
		if parent == folder:
			return false
		folder = parent
	return false


## The project folder's path below the workspace root ("" at the root), ending in "/" otherwise.
static func project_prefix(project_dir: String) -> String:
	var folder := project_dir.trim_suffix("/")
	var below := ""
	while not DirAccess.dir_exists_absolute(folder.path_join(".pyn")):
		var parent := folder.get_base_dir()
		if parent == folder:
			return ""
		below = folder.get_file() + "/" + below
		folder = parent
	return below


## The key of a file: its res:// path, or its repository path when it is outside the project.
static func to_key(repo_path: String, prefix: String) -> String:
	return "res://" + repo_path.trim_prefix(prefix) if repo_path.begins_with(prefix) else repo_path


enum State { SHARED, FREE, YOURS, TAKEN }


## One file of `pyn files --json` as {state, owner, expires_at}, seen from `user`.
static func classify(entry: Dictionary, user: String) -> Dictionary:
	var lock = entry.get("lock")
	var info := {"state": State.SHARED, "owner": "", "expires_at": ""}
	if entry.get("mode", "") != "exclusive":
		return info
	if not lock is Dictionary:
		info.state = State.FREE
		return info
	# A public repository shows no owner to someone without a role
	info.owner = lock.get("owner", "")
	info.expires_at = lock.get("expires_at", "")
	# An agent's lock carries the account's name too; `yours` tells them apart where the CLI sends it
	var yours: bool = lock.get("yours", info.owner == user and not user.is_empty())
	info.state = State.YOURS if yours else State.TAKEN
	return info


## to_key() -> classify() for the files of `pyn files --json`.
static func lock_states(files_doc: Dictionary, user: String, prefix: String) -> Dictionary:
	var states := {}
	for entry in files_doc.get("files", []):
		states[to_key(entry.get("path", ""), prefix)] = classify(entry, user)
	return states


## What the menu offers for the selected res:// paths: files to lock, files to unlock, and others' locks.
static func menu_choices(paths: PackedStringArray, states: Dictionary) -> Dictionary:
	var choices := {"lock": [], "unlock": [], "taken": []}
	for path in paths:
		var info: Dictionary = states.get(path, {})
		match info.get("state", State.SHARED):
			State.FREE:
				choices.lock.append(path)
			State.YOURS:
				choices.unlock.append(path)
			State.TAKEN:
				choices.taken.append(path)
	return choices


## The path the CLI takes: relative to the project folder.
static func cli_path(res_path: String) -> String:
	return res_path.trim_prefix("res://")


## "2030-01-01T20:00:00Z" as "2030-01-01 20:00 UTC".
static func utc_text(timestamp: String) -> String:
	return timestamp.substr(0, 16).replace("T", " ") + " UTC"


## Who holds a file, from a classify() result.
static func holder_text(path: String, info: Dictionary) -> String:
	var who: String = info.owner if not info.owner.is_empty() else "someone"
	var until: String = " until " + utc_text(info.expires_at) if not info.expires_at.is_empty() else ""
	return "%s is locked by %s%s." % [cli_path(path), who, until]


## What to tell the user about a failed or unfinished lock or unlock of one file.
static func describe(path: String, result: Dictionary) -> String:
	var name := cli_path(path)
	if result.ok:
		return ""
	if result.code == "lock_held" and not result.lock.is_empty():
		return holder_text(path, {"owner": result.lock.get("owner", ""), "expires_at": result.lock.get("expires_at", "")})
	return result.message

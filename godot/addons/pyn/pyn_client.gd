@tool
extends RefCounted
## Runs the pyn CLI and reads its JSON. Calls block, so the editor runs them on a thread; end() stops them all.

const MINIMUM := "0.4.3"
const DOCUMENT_VERSION := 1

var cli: String
var _mutex := Mutex.new()
var _pids := {}
var _ended := false


func _init(cli_path := "pyn") -> void:
	cli = cli_path


## Godot 4.4 closes the editor's standard input whenever it frees a process pipe (fixed in 4.5), so there a call
## runs through OS.execute and is ended by name. Windows has no such bug.
static func pipes_safe() -> bool:
	var version := Engine.get_version_info()
	return OS.get_name() == "Windows" or version.major > 4 or version.minor >= 5


## Ends every running call and refuses new ones, so closing the editor never waits for the CLI.
func end() -> void:
	_mutex.lock()
	_ended = true
	if not pipes_safe():
		_kill_by_name()
	# OS.kill also collects the process, so nobody may ask about it afterwards
	for pid in _pids:
		OS.kill(pid)
	_pids.clear()
	_mutex.unlock()


## Runs the CLI to its end and returns {code, out}; code is -1 when it could not run or was ended.
func exec(args: Array) -> Dictionary:
	if not pipes_safe():
		var output := []
		var status := -1 if _ended else OS.execute(cli, PackedStringArray(args), output)
		return {"code": status, "out": "" if output.is_empty() else str(output[0]).strip_edges()}
	_mutex.lock()
	var info := {} if _ended else OS.execute_with_pipe(cli, PackedStringArray(args))
	if not info.is_empty():
		_pids[info.pid] = true
	_mutex.unlock()
	if info.is_empty():
		return {"code": -1, "out": ""}
	var pid: int = info.pid
	var pipe: FileAccess = info.stdio
	var lines := PackedStringArray()
	while true:
		var line := pipe.get_line()
		if not line.is_empty():
			lines.append(line)
		elif pipe.get_error() != OK:
			break
		else:
			OS.delay_msec(5)
	var code := -1
	while true:
		_mutex.lock()
		var alive: bool = _pids.has(pid) and OS.is_process_running(pid)
		if not alive and _pids.has(pid):
			code = _status(OS.get_process_exit_code(pid))
		if not alive:
			_pids.erase(pid)
		_mutex.unlock()
		if not alive:
			break
		OS.delay_msec(5)
	return {"code": code, "out": "\n".join(lines)}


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


## Paths are relative to the project folder, where the CLI runs. `resolve` is "--keep-mine" or "--take-theirs".
func lock(path: String, resolve := "") -> Dictionary:
	return run(["lock"] + ([] if resolve.is_empty() else [resolve]), path)


## OS.execute runs the program under a shell that is the editor's child, so the program is its grandchild.
func _kill_by_name() -> void:
	var shells := []
	OS.execute("pgrep", ["-P", str(OS.get_process_id())], shells)
	for shell in (str(shells[0]).split("\n") if not shells.is_empty() else PackedStringArray()):
		if not shell.is_empty():
			OS.execute("pkill", ["-KILL", "-P", shell, "-x", cli.get_file().left(15)])


## Godot 4.4 reports success as -1 and a failure as its status shifted by 8 bits.
static func _status(code: int) -> int:
	return 0 if code == -1 else (code >> 8 if code > 255 else code)


## Whether the server has a newer version of the file than the workspace's.
func behind(path: String) -> Dictionary:
	var answer := run(["status"], path)
	if not answer.ok:
		return answer
	return {"ok": true, "behind": is_behind(answer.data)}


func unlock(path: String) -> Dictionary:
	return run(["unlock"], path)


func run(args: Array, path := "") -> Dictionary:
	# After "--" a file name that starts with "-" is not read as an option
	var answer := exec(args + ["--json"] + ([] if path.is_empty() else ["--", path]))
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


## A `status --json` document in which some file is behind the server.
static func is_behind(status: Dictionary) -> bool:
	for entry in status.get("files", []):
		if "behind" in entry.get("states", []):
			return true
	return false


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


## A repository path as a res:// path, or "" for a file outside the project.
static func to_res_path(repo_path: String, prefix: String) -> String:
	if not repo_path.begins_with(prefix):
		return ""
	return "res://" + repo_path.trim_prefix(prefix)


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


## res:// path -> classify() for the files of `pyn files --json` inside the project.
static func lock_states(files_doc: Dictionary, user: String, prefix: String) -> Dictionary:
	var states := {}
	for entry in files_doc.get("files", []):
		var path := to_res_path(entry.get("path", ""), prefix)
		if not path.is_empty():
			states[path] = classify(entry, user)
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

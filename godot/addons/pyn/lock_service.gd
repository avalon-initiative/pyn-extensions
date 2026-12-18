@tool
extends RefCounted
## Lock state of the project's files and lock and unlock actions. Every CLI call runs on a thread.

const PynClient := preload("pyn_client.gd")

## Emitted on the main thread after lock or unlock calls finished.
signal finished

var client: PynClient
var notify: Callable
var states := {}
var _thread: Thread
var _checked := false


func _init(pyn_client: PynClient, notify_user: Callable) -> void:
	client = pyn_client
	notify = notify_user


func is_busy() -> bool:
	return _thread != null


func stop() -> void:
	if _thread:
		_thread.wait_to_finish()
		_thread = null


func lock_files(paths: Array) -> void:
	_start(paths, true)


func unlock_files(paths: Array) -> void:
	_start(paths, false)


## Reads the state of every file again.
func refresh() -> void:
	_start([], true)


func _start(paths: Array, locking: bool) -> void:
	if _thread:
		if not paths.is_empty():
			notify.call("pyn is still busy with the last request.")
		return
	_thread = Thread.new()
	_thread.start(_work.bind(paths, locking))


func _work(paths: Array, locking: bool) -> void:
	var outcome := {"messages": [], "changed": [], "read": {"ok": false}}
	if not _checked:
		var check := client.check()
		_checked = check.ok
		# Without a user action the dock already shows why
		if not check.ok and not paths.is_empty():
			outcome.messages.append(check.message)
	if _checked:
		for path in paths:
			var result := client.lock(PynClient.cli_path(path)) if locking else client.unlock(PynClient.cli_path(path))
			var text := PynClient.describe(path, result)
			if not text.is_empty():
				outcome.messages.append(text)
			if result.ok and not result.data.has("needs_resolve"):
				outcome.changed.append(path)
		outcome.read = read_states(client, ProjectSettings.globalize_path("res://"))
	_finish.call_deferred(outcome, not paths.is_empty())


## The states of every file seen from the signed-in user, or {ok: false}.
static func read_states(cli: PynClient, project_dir: String) -> Dictionary:
	var files := cli.files()
	var who := cli.whoami()
	if not files.ok:
		return files
	if not who.ok:
		return who
	var prefix := PynClient.project_prefix(project_dir)
	return {"ok": true, "states": PynClient.lock_states(files.data, who.data.get("user", ""), prefix)}


func _finish(outcome: Dictionary, acted: bool) -> void:
	stop()
	if outcome.read.ok:
		states = outcome.read.states
	for message in outcome.messages:
		notify.call(message)
	_reload(outcome.changed)
	if acted:
		finished.emit()


## Makes the editor look at the files again; never closes or reloads an open scene.
func _reload(changed: Array) -> void:
	if not Engine.is_editor_hint():
		return
	var filesystem := EditorInterface.get_resource_filesystem()
	for path in changed:
		filesystem.update_file(path)

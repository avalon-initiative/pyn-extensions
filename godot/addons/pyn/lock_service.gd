@tool
extends RefCounted
## The one store of lock state that the dock, the bar and the menu read. Every CLI call runs on a thread.

const PynClient := preload("pyn_client.gd")
const LockWatch := preload("lock_watch.gd")
const Rules := preload("rules.gd")

## Emitted on the main thread when states changed, with the res:// paths that did (empty when none did but the status did).
signal changed(paths: Array)
## Emitted when a read or an action starts or ends.
signal busy_changed

const RESTART_FIRST := 5.0
const RESTART_LAST := 60.0
const FOCUS_REFRESH_AFTER_MS := 30000

var client: PynClient
var notify: Callable
## res:// path -> PynClient.classify() result, for the files that have a state.
var states := {}
## Whether a read ever worked. A later failed read keeps the last state and sets `stale`.
var known := false
var stale := false
## Whether pyn keeps exclusive files read-only here (`status --json`).
var exclusive_read_only := true
## Why the state cannot be read, "" when it can.
var message := ""
## Called with a res:// path, returns its Rules.Level in the editor; set by the plugin.
var level_of := func(_path: String) -> int: return Rules.Level.CLOSED
var user := ""
var _thread: Thread
var _checked := false
var _acting := false
var _again := false
var _queued := []
var _stopped := true
var _watch: LockWatch
var _watch_wait := RESTART_FIRST
var _watch_code := ""
var _watch_started_ms := 0
var _read_ms := 0
var _project_dir := ""
var _prefix := ""


func _init(pyn_client: PynClient, notify_user: Callable) -> void:
	client = pyn_client
	notify = notify_user


## Reads the states and, in a pyn workspace, follows lock changes.
func start() -> void:
	_stopped = false
	_project_dir = ProjectSettings.globalize_path("res://")
	refresh()


func is_busy() -> bool:
	return _thread != null


func watch_pid() -> int:
	return _watch.pid if _watch else -1


## Ends the watch and every CLI call, then waits for the thread, which returns at once.
func stop() -> void:
	_stopped = true
	# A call that began as the end was asked for is ended again
	while _thread and _thread.is_alive():
		client.end()
		OS.delay_msec(20)
	client.end()
	if _watch:
		_watch.stop()
		_watch = null
	_join()


## `done` gets a report: changed, behind, resolve, older and reload, each a list of res:// paths.
## `resolve` is "--keep-mine" or "--take-theirs" for a file that answered needs_resolve.
func lock_files(paths: Array, done := Callable(), resolve := "") -> void:
	_start(paths, true, done, resolve)


func unlock_files(paths: Array, done := Callable()) -> void:
	_start(paths, false, done)


## Reads the state of every file again; a read asked for while one runs follows it.
func refresh() -> void:
	if _thread:
		_again = true
		return
	_start([], true)


## For a window that gets focus again: a read when the watch cannot be trusted or the state is old.
func refresh_on_focus() -> void:
	if _stopped:
		return
	var watching := _watch != null and _watch.is_running()
	if not watching or Time.get_ticks_msec() - _read_ms > FOCUS_REFRESH_AFTER_MS:
		refresh()


func _join() -> void:
	if _thread:
		_thread.wait_to_finish()
		_thread = null


func _start(paths: Array, locking: bool, done := Callable(), resolve := "") -> void:
	if _thread:
		if not paths.is_empty():
			_queued.append([paths, locking, done, resolve])
		return
	_acting = not paths.is_empty()
	var levels := {}
	for path in paths:
		levels[path] = level_of.call(path)
	_thread = Thread.new()
	_thread.start(_work.bind(paths, locking, done, resolve, levels))
	busy_changed.emit()


func _work(paths: Array, locking: bool, done: Callable, resolve: String, levels: Dictionary) -> void:
	var outcome := {"messages": [], "report": {"changed": [], "behind": [], "resolve": [], "older": [], "reload": []},
		"read": {"ok": false}, "user": user}
	if not PynClient.in_workspace(_project_dir):
		outcome.read = PynClient.failure("not_pyn", "This project is not in a pyn workspace.")
	else:
		if not _checked:
			var check := client.check()
			_checked = check.ok
			outcome.read = check
			if check.ok:
				outcome.exclusive_read_only = check.data.get("exclusive_read_only", true)
			elif not paths.is_empty():
				outcome.messages.append(check.message)
		if _checked:
			for path in paths:
				if _stopped:
					break
				_act(path, locking, resolve, levels.get(path, Rules.Level.CLOSED), outcome)
			outcome.read = read_states(client, _project_dir, user)
			if outcome.read.ok:
				outcome.user = outcome.read.user
	_finish.call_deferred(outcome, done)


## Locks or unlocks one file and files it in the report. A file with unsaved edits is not locked while the
## server is ahead of it, and a file whose content the lock changed is told apart from one it left alone.
func _act(path: String, locking: bool, resolve: String, level: int, outcome: Dictionary) -> void:
	var name := PynClient.cli_path(path)
	var report: Dictionary = outcome.report
	var behind := false
	if locking and level == Rules.Level.UNSAVED and resolve.is_empty():
		behind = client.behind(name).get("behind", false)
	var before := FileAccess.get_sha256(path) if level != Rules.Level.CLOSED else ""
	var result := {"ok": true, "data": {}}
	if not behind:
		result = client.lock(name, resolve) if locking else client.unlock(name)
		var text := PynClient.describe(path, result)
		if not text.is_empty():
			outcome.messages.append(text)
		if not result.ok:
			return
	var needs_resolve: bool = result.data.has("needs_resolve")
	var changed := before != "" and before != FileAccess.get_sha256(path)
	var kind := Rules.lock_outcome(level, behind, needs_resolve, changed) if locking else "locked"
	if kind != "behind" and kind != "resolve":
		report.changed.append(path)
	if kind != "locked":
		report[kind].append(path)


## The states of every file seen from the signed-in user (asked for unless `user` is known), or {ok: false}.
static func read_states(cli: PynClient, project_dir: String, user := "") -> Dictionary:
	var files := cli.files()
	if not files.ok:
		return files
	if user.is_empty():
		var who := cli.whoami()
		if not who.ok:
			return who
		user = who.data.get("user", "")
	var prefix := PynClient.project_prefix(project_dir)
	return {"ok": true, "user": user, "prefix": prefix, "states": PynClient.lock_states(files.data, user, prefix)}


func _finish(outcome: Dictionary, done: Callable) -> void:
	_join()
	if _stopped:
		return
	_acting = false
	_read_ms = Time.get_ticks_msec()
	var moved := []
	if outcome.read.ok:
		user = outcome.user
		_prefix = outcome.read.prefix
		moved = diff(states, outcome.read.states)
		states = outcome.read.states
		message = ""
	else:
		_checked = false
		message = outcome.read.message
	if outcome.has("exclusive_read_only"):
		exclusive_read_only = outcome.exclusive_read_only
	var was_stale := stale
	var was_known := known
	known = known or outcome.read.ok
	stale = not outcome.read.ok
	for text in outcome.messages:
		notify.call(text)
	_reload(outcome.report.changed)
	busy_changed.emit()
	if not moved.is_empty() or known != was_known or stale != was_stale or stale:
		changed.emit(moved)
	if done.is_valid():
		done.call(outcome.report)
	if not _queued.is_empty() and not _stopped:
		var next: Array = _queued.pop_front()
		_start(next[0], next[1], next[2], next[3])
	elif _again and not _stopped:
		_again = false
		refresh()
	if known and not _stopped:
		_follow()


## The paths whose state, holder or lease differ between two state maps.
static func diff(before: Dictionary, after: Dictionary) -> Array:
	var moved := []
	for path in after:
		if not before.has(path) or before[path] != after[path]:
			moved.append(path)
	for path in before:
		if not after.has(path):
			moved.append(path)
	return moved


## Makes the editor look at the files again; never closes or reloads an open scene.
func _reload(changed_paths: Array) -> void:
	if not Engine.is_editor_hint():
		return
	var filesystem := EditorInterface.get_resource_filesystem()
	for path in changed_paths:
		filesystem.update_file(path)


func _follow() -> void:
	if _watch or (_watch_code != "" and _watch_code != "error"):
		return
	_watch = LockWatch.new()
	_watch.line.connect(_on_watch_line)
	_watch.ended.connect(_on_watch_ended)
	_watch_started_ms = Time.get_ticks_msec()
	_watch_code = ""
	if not _watch.start(client.cli):
		_watch = null
		_retry_watch()


func _on_watch_line(text: String) -> void:
	var json := JSON.new()
	if json.parse(text) != OK or not json.data is Dictionary:
		return
	var doc: Dictionary = json.data
	if doc.has("error"):
		_watch_code = doc.error.get("code", "error")
		return
	var result := apply_event(states, doc, user, _prefix)
	if _acting or _thread:
		# The read that follows covers an action; any other read may have started before the change
		_again = _again or not _acting
		return
	if result.reread:
		refresh()
	elif result.path != "":
		changed.emit([result.path])


func _on_watch_ended() -> void:
	_watch = null
	if Time.get_ticks_msec() - _watch_started_ms > 10000:
		_watch_wait = RESTART_FIRST
	# A refusal by the server will not pass by waiting
	if _watch_code == "" or _watch_code == "error":
		_retry_watch()


func _retry_watch() -> void:
	if _stopped:
		return
	var wait := _watch_wait
	_watch_wait = minf(_watch_wait * 2.0, RESTART_LAST)
	var tree := Engine.get_main_loop() as SceneTree
	if tree:
		tree.create_timer(wait).timeout.connect(_restart_watch)


func _restart_watch() -> void:
	if not _stopped and known and not _watch:
		_follow()


## Applies one `locks --watch` document to `states`; returns {path, reread}. A holder that is you needs a read to tell yours from your agent's.
static func apply_event(states: Dictionary, event: Dictionary, user: String, prefix: String) -> Dictionary:
	var none := {"path": "", "reread": false}
	var path := PynClient.to_res_path(str(event.get("path", "")), prefix)
	if path.is_empty() or not states.has(path):
		return none
	var info: Dictionary = states[path].duplicate()
	var holder := str(event.get("holder", "")) if event.get("holder") != null else ""
	var expires := str(event.get("expires_at", "")) if event.get("expires_at") != null else ""
	match event.get("type", ""):
		"lock.acquired":
			if not holder.is_empty() and holder == user:
				if info.state != PynClient.State.YOURS:
					return {"path": "", "reread": true}
				info.expires_at = expires
			else:
				info.state = PynClient.State.TAKEN
				info.owner = holder
				info.expires_at = expires
		"lock.released", "lock.expired", "lock.forced":
			info = {"state": PynClient.State.FREE, "owner": "", "expires_at": ""}
		"lock.expiring":
			if info.state == PynClient.State.FREE or info.state == PynClient.State.SHARED:
				return none
			info.expires_at = expires
		_:
			return none
	if info == states[path]:
		return none
	states[path] = info
	return {"path": path, "reread": false}

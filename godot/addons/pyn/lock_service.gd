@tool
extends RefCounted
## The one store of lock state that the dock, the bar and the menu read, and the one place that locks and unlocks.
## Every CLI call runs on a thread.

const PynClient := preload("pyn_client.gd")
const LockWatch := preload("lock_watch.gd")
const Rules := preload("rules.gd")

## Emitted on the main thread when states changed, with the keys of the files that did (empty when none did but the status did).
signal changed(paths: Array)
## Emitted when a read or an action starts or ends.
signal busy_changed

const RESTART_FIRST := 5.0
## The watch reports changes from when it is connected; a read this much later catches what came before.
const CATCH_UP := 3.0
const RESTART_LAST := 60.0
const FOCUS_REFRESH_AFTER_MS := 30000

var client: PynClient
var notify: Callable
## PynClient.to_key() -> PynClient.classify(), for every file on the server.
var states := {}
## Whether a read ever worked. A later failed read keeps the last state and sets `stale`.
var known := false
var stale := false
## Why the state cannot be read, "" when it can.
var message := ""
var user := ""
var _thread: Thread
var _checked := false
## Whether the next read asks who is signed in: another account may be, after a read that failed.
var _ask_user := false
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


## Ends the watch and the running call, which return at once.
func stop() -> void:
	_stopped = true
	client.end()
	if _watch:
		_watch.stop()
		_watch = null
	_join()


## Locks res:// files, except those the server has a newer version of: the editor may show, and later save, the old one.
func lock_files(paths: Array) -> void:
	_start(paths, true)


func unlock_files(paths: Array) -> void:
	_start(paths, false)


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


func _start(paths: Array, locking: bool) -> void:
	if _thread:
		if not paths.is_empty():
			_queued.append([paths, locking])
		return
	_thread = Thread.new()
	_thread.start(_work.bind(paths, locking))
	busy_changed.emit()


func _work(paths: Array, locking: bool) -> void:
	var outcome := {"messages": [], "read": {"ok": false}, "user": user}
	if not PynClient.in_workspace(_project_dir):
		outcome.read = PynClient.failure("not_pyn", "This project is not in a pyn workspace.")
	else:
		if not _checked:
			outcome.read = client.check()
			_checked = outcome.read.ok
			if not _checked and not paths.is_empty():
				outcome.messages.append(outcome.read.message)
		if _checked:
			if not paths.is_empty():
				outcome.messages = _lock(paths) if locking else _unlock(paths)
			outcome.read = read_states(client, _project_dir, "" if _ask_user else user)
			if outcome.read.ok:
				outcome.user = outcome.read.user
	_finish.call_deferred(outcome)


## Returns what to tell the user. The revisions are read before the status, so the server refuses the lock of a file
## that was pushed after either.
func _lock(paths: Array) -> Array:
	var files := client.files()
	if not files.ok:
		return [files.message]
	var status := client.status(paths.map(PynClient.cli_path))
	if not status.ok:
		return [status.message]
	var prefix := PynClient.project_prefix(_project_dir)
	var revisions := PynClient.revisions(files.data, prefix)
	var newer := PynClient.outdated(status.data, revisions, prefix)
	var messages := []
	for path in paths:
		if path in newer:
			continue
		if not revisions.has(path):
			messages.append("%s is not on the server, so there is nothing to lock." % PynClient.cli_path(path))
			continue
		var result := client.lock(PynClient.cli_path(path), revisions[path])
		if result.get("code", "") == "stale_base" or result.get("data", {}).has("needs_resolve"):
			newer.append(path)
		elif not result.ok:
			messages.append(PynClient.describe(path, result))
	if not newer.is_empty():
		messages.append(Rules.newer_text(newer))
	return messages


func _unlock(paths: Array) -> Array:
	var messages := []
	for path in paths:
		var result := client.unlock(PynClient.cli_path(path))
		if not result.ok:
			messages.append(PynClient.describe(path, result))
	return messages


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


func _finish(outcome: Dictionary) -> void:
	_join()
	if _stopped:
		return
	_read_ms = Time.get_ticks_msec()
	var moved := []
	if outcome.read.ok:
		user = outcome.user
		_prefix = outcome.read.prefix
		moved = diff(states, outcome.read.states)
		states = outcome.read.states
		message = ""
		_ask_user = false
		# The server answers again, also after a new sign-in, so a watch it refused may be started again
		_watch_code = ""
	else:
		_checked = false
		_ask_user = true
		message = outcome.read.message
	var was_stale := stale
	var was_known := known
	known = known or outcome.read.ok
	stale = not outcome.read.ok
	for text in outcome.messages:
		notify.call(text)
	busy_changed.emit()
	if not moved.is_empty() or known != was_known or stale != was_stale or stale:
		changed.emit(moved)
	if not _queued.is_empty() and not _stopped:
		var next: Array = _queued.pop_front()
		_start(next[0], next[1])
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


func _follow() -> void:
	if _watch or (_watch_code != "" and _watch_code != "error"):
		return
	_watch = LockWatch.new()
	_watch.line.connect(_on_watch_line)
	_watch.ended.connect(_on_watch_ended)
	_watch_started_ms = Time.get_ticks_msec()
	_watch_code = ""
	_watch.start(client.cli)
	var tree := Engine.get_main_loop() as SceneTree
	if tree:
		tree.create_timer(CATCH_UP).timeout.connect(_catch_up.bind(_watch))


func _catch_up(watch: LockWatch) -> void:
	if not _stopped and watch == _watch:
		refresh()


func _on_watch_line(text: String) -> void:
	var json := JSON.new()
	if json.parse(text) != OK or not json.data is Dictionary:
		return
	var doc: Dictionary = json.data
	if doc.has("error"):
		_watch_code = doc.error.get("code", "error")
		return
	var result := apply_event(states, doc, user, _prefix)
	if _thread:
		# The read that runs may have asked before the change
		_again = true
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
	var path := PynClient.to_key(str(event.get("path", "")), prefix)
	if not states.has(path):
		# A file that was not there at the last read
		return {"path": "", "reread": event.get("type", "") == "lock.acquired"}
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

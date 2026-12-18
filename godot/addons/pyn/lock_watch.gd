@tool
extends RefCounted
## Follows `pyn locks --watch --json` on threads, so the editor never waits for it.

## One document per change, on the main thread.
signal line(text: String)
## The process ended or could not start (also after stop() was not called).
signal ended

var pid := -1
var _out: FileAccess
var _err: FileAccess
var _reader: Thread
var _drain: Thread
var _stopping := false


const PID_FILE := "res://.godot/pyn/watch.pid"


## Ends a watch a crashed editor left behind. Only on Unix, and only when the process is still a pyn watch.
static func end_stale() -> void:
	if OS.get_name() == "Windows" or not FileAccess.file_exists(PID_FILE):
		return
	var stale := int(FileAccess.get_file_as_string(PID_FILE))
	DirAccess.remove_absolute(PID_FILE)
	var output := []
	if stale > 1 and OS.execute("ps", ["-p", str(stale), "-o", "args="], output) == 0 and str(output[0]).contains("locks --watch --json"):
		OS.kill(stale)


func is_running() -> bool:
	return pid > 0 and _reader != null


func start(cli: String) -> bool:
	if _reader:
		return true
	_stopping = false
	var info := OS.execute_with_pipe(cli, PackedStringArray(["locks", "--watch", "--json"]))
	if info.is_empty():
		return false
	pid = info.pid
	DirAccess.make_dir_recursive_absolute(PID_FILE.get_base_dir())
	var file := FileAccess.open(PID_FILE, FileAccess.WRITE)
	if file:
		file.store_string(str(pid))
	_out = info.stdio
	_err = info.stderr
	_reader = Thread.new()
	_reader.start(_read)
	_drain = Thread.new()
	_drain.start(_discard)
	return true


## Ends the process and waits for both threads. Safe to call twice.
func stop() -> void:
	_stopping = true
	if pid > 0:
		OS.kill(pid)
	_join()
	DirAccess.remove_absolute(PID_FILE)


func _read() -> void:
	while not _stopping:
		var text := _out.get_line()
		if not text.is_empty():
			_emit.call_deferred(text)
		elif _out.get_error() != OK:
			break
		else:
			OS.delay_msec(20)
	_finished.call_deferred()


# Standard error must be read, or a full pipe stops the CLI
func _discard() -> void:
	while not _stopping:
		_err.get_line()
		if _err.get_error() != OK:
			break


func _emit(text: String) -> void:
	if not _stopping:
		line.emit(text)


func _finished() -> void:
	if _stopping or not _reader:
		return
	_join()
	ended.emit()


func _join() -> void:
	if _reader:
		_reader.wait_to_finish()
		_reader = null
	if _drain:
		_drain.wait_to_finish()
		_drain = null
	_out = null
	_err = null
	pid = -1

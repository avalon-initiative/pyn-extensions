@tool
extends RefCounted
## Follows `pyn locks --watch --json` on threads, so the editor never waits for it.

const PynClient := preload("pyn_client.gd")

## One document per change, on the main thread.
signal line(text: String)
## The process ended or could not start (also after stop() was not called).
signal ended

## Godot 4.4 closes the editor's standard input when it frees a stderr pipe, so there the pipe is kept for good.
static var _kept := []

var pid := -1
var _out: FileAccess
var _err: FileAccess
var _reader: Thread
var _drain: Thread
var _stopping := false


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
	if not PynClient.pipes_safe():
		_kept.append(_err)
	_out = null
	_err = null
	# Collects the exit status so no zombie stays behind
	for i in 40:
		if _stopping or pid <= 0 or not OS.is_process_running(pid):
			break
		OS.delay_msec(5)
	pid = -1

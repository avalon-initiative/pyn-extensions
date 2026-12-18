@tool
extends RefCounted
## Follows `pyn locks --watch --json` on a thread, so the editor never waits for it.

const PynClient := preload("pyn_client.gd")

## One document per change, on the main thread.
signal line(text: String)
## The process ended or could not start; not emitted after stop().
signal ended

var _reader: Thread
var _stopping := false


func is_running() -> bool:
	return _reader != null


func start(cli: String) -> void:
	_reader = Thread.new()
	_reader.start(_read.bind(cli))


## Ends the process. Safe to call twice.
func stop() -> void:
	_stopping = true
	_join()


func _read(cli: String) -> void:
	PynClient.follow(cli, ["locks", "--watch", "--json"], func(): return _stopping, func(text: String): _emit.call_deferred(text))
	_finished.call_deferred()


func _emit(text: String) -> void:
	if not _stopping:
		line.emit(text)


func _finished() -> void:
	if _stopping:
		return
	_join()
	ended.emit()


func _join() -> void:
	if _reader:
		_reader.wait_to_finish()
		_reader = null

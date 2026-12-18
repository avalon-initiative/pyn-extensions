@tool
extends RefCounted
## Lock, unlock and the choice after needs_resolve: the one path for the bar, the menu and the dock.

const Rules := preload("rules.gd")
const Windows := preload("windows.gd")
const LockService := preload("lock_service.gd")

var service: LockService
var _windows := Windows.new()
var _took := {}


func _init(lock_service: LockService) -> void:
	service = lock_service


func close() -> void:
	_windows.close()


func lock(paths: Array) -> void:
	service.lock_files(paths, _report)


## Asks first when a file has unsaved changes, which could not be pushed once the lock is gone.
func unlock(paths: Array) -> void:
	var unsaved := paths.filter(func(path): return service.level_of.call(path) == Rules.Level.UNSAVED)
	if unsaved.is_empty():
		service.unlock_files(paths)
		return
	_windows.ask("pyn: unlock", Rules.unlock_text(unsaved), ["Keep Lock", "Unlock"], 0, func(index):
		if index == 1:
			service.unlock_files(paths))


func _report(report: Dictionary) -> void:
	for path in report.behind:
		EditorInterface.get_editor_toaster().push_toast(Rules.behind_text(path), EditorToaster.SEVERITY_WARNING)
	for path in report.reload:
		_reload(path)
	for path in report.older:
		var took := _took.has(path)
		_windows.ask("pyn: older version open", Rules.older_text(path, took), ["Reload", "Keep Open"], 1, func(index):
			if index == 0:
				_reload(path))
	for path in report.resolve:
		_windows.ask("pyn: changed on the server", Rules.resolve_text(path), ["Keep Mine", "Take Theirs", "Later"], 2, func(index):
			if index == 1:
				_took[path] = true
			if index < 2:
				service.lock_files([path], _report, "--keep-mine" if index == 0 else "--take-theirs"))
	for path in report.changed:
		if not path in report.older:
			_took.erase(path)


func _reload(path: String) -> void:
	if path in EditorInterface.get_open_scenes():
		EditorInterface.reload_scene_from_path(path)
